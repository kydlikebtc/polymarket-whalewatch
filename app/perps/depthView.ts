import type { PerpsDepthPoint } from "../../lib/perps/depth";
import type { Slot, TimePoint } from "../charts/timePanesGeometry";

// 品种页「盘口深度（近 7 天）」（Z8）的图怎么分段、摘要怎么算（纯函数，有测试）。读数是上游 info/book-depth 的
// 每小时平均（lib/perps/depth.ts）：每 30 秒拍一次盘口，一小时 120 张取平均。
//
// - 段：从 7 天前那个整点到这一小时，每小时一段（169 段）。正在走的这一小时有读数就画浅（partial：还没拍满）。
// - 灰底（missing）：上游第一条记录以后、已经走完、却没有两边都有挂单的小时（上游这一小时没给，或者给了但 mid
//   和各档都是 null）。上游第一条记录以前的小时不垫灰底：那时候上游还没有这个品种的盘口记录，不是缺读数。
// - 摘要按选的那一档：最近一个走完、两边都有读数的小时的买盘、卖盘和价差；走完的小时满 24 个时再和这些小时
//   「买 + 卖」合计的中位数比。

export const DEPTH_CHART_BANDS = ["5", "20", "100"] as const;
export type DepthChartBand = (typeof DEPTH_CHART_BANDS)[number];
export const DEPTH_DEFAULT_BAND: DepthChartBand = "20";
/** 一小时满的快照数（和 lib/perps/depth.ts 的 DEPTH_SAMPLES_PER_HOUR 相同；客户端不引那个文件）。 */
export const DEPTH_FULL_SAMPLES = 120;
/** 走完的小时满这么多个才和中位数比。 */
export const DEPTH_MEDIAN_MIN_HOURS = 24;

export function parseDepthBand(v: unknown): DepthChartBand {
  return typeof v === "string" &&
    (DEPTH_CHART_BANDS as readonly string[]).includes(v)
    ? (v as DepthChartBand)
    : DEPTH_DEFAULT_BAND;
}

/** 这一小时有没有两边（至少一边）的挂单读数。 */
export const hasBook = (p: PerpsDepthPoint | null | undefined): boolean =>
  p != null && (p.bid != null || p.ask != null);

export interface DepthHour {
  t0: number;
  t1: number;
  /** 上游这一小时的那一行；没给是 null。 */
  point: PerpsDepthPoint | null;
  /** 正在走的这一小时。 */
  open: boolean;
  /** 上游第一条记录以前（那时候上游还没有这个品种的盘口记录）。 */
  before: boolean;
}

export interface DepthModel {
  from: number;
  to: number;
  hours: DepthHour[];
  slots: Slot[];
  /** 上游第一条记录的那一小时；一条都没有是 null。 */
  firstAt: number | null;
  /** 有挂单读数的小时数。 */
  read: number;
}

export function depthModel(view: {
  from: number;
  to: number;
  updatedAt: number;
  points: readonly PerpsDepthPoint[];
}): DepthModel {
  const byT = new Map<number, PerpsDepthPoint>();
  let firstAt: number | null = null;
  for (const p of view.points) {
    if (p.t < view.from || p.t >= view.to) continue;
    byT.set(p.t, p);
    if (firstAt == null || p.t < firstAt) firstAt = p.t;
  }
  const hours: DepthHour[] = [];
  for (let t0 = view.from; t0 < view.to; t0 += 3600) {
    hours.push({
      t0,
      t1: t0 + 3600,
      point: byT.get(t0) ?? null,
      open: t0 + 3600 > view.updatedAt,
      before: firstAt == null || t0 < firstAt,
    });
  }
  const slots: Slot[] = hours.map((h) => ({
    t0: h.t0,
    t1: h.t1,
    partial: h.open && hasBook(h.point),
    missing: !h.open && !h.before && !hasBook(h.point),
  }));
  return {
    from: view.from,
    to: view.to,
    hours,
    slots,
    firstAt,
    read: hours.filter((h) => hasBook(h.point)).length,
  };
}

/** 选的那一档：每段往上（买盘）、往下（卖盘）的柱。 */
export function depthBars(
  model: DepthModel,
  band: DepthChartBand,
): { up: (number | null)[]; down: (number | null)[] } {
  return {
    up: model.hours.map((h) => h.point?.bid?.[band] ?? null),
    down: model.hours.map((h) => h.point?.ask?.[band] ?? null),
  };
}

/** 价差线：每小时一个点，放在这一小时的正中（它是这一小时的平均）；没有读数的小时断开。 */
export function spreadLine(model: DepthModel): (TimePoint | null)[] {
  return model.hours.map((h) =>
    h.point?.spreadBps != null
      ? { t: h.t0 + 1800, v: h.point.spreadBps }
      : null,
  );
}

function median(xs: readonly number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export interface DepthSummary {
  /** 最近一个走完、两边都有这一档读数的小时（开始的时刻）。 */
  at: number;
  bid: number;
  ask: number;
  spreadBps: number | null;
  mid: number | null;
  /** 走完、两边都有读数的小时数。 */
  hours: number;
  /** 这些小时「买 + 卖」合计的中位数；不满 DEPTH_MEDIAN_MIN_HOURS 个小时是 null。 */
  medianTotal: number | null;
  /** 最近那一小时的合计比中位数高多少（0.05 = +5%）；没有中位数是 null。 */
  vsMedian: number | null;
}

export function depthSummary(
  model: DepthModel,
  band: DepthChartBand,
): DepthSummary | null {
  const done = model.hours.filter(
    (h) =>
      !h.open && h.point?.bid?.[band] != null && h.point?.ask?.[band] != null,
  );
  if (done.length === 0) return null;
  const last = done[done.length - 1].point!;
  const bid = last.bid![band]!;
  const ask = last.ask![band]!;
  const medianTotal =
    done.length >= DEPTH_MEDIAN_MIN_HOURS
      ? median(done.map((h) => h.point!.bid![band]! + h.point!.ask![band]!))
      : null;
  return {
    at: last.t,
    bid,
    ask,
    spreadBps: last.spreadBps,
    mid: last.mid,
    hours: done.length,
    medianTotal,
    vsMedian:
      medianTotal != null && medianTotal > 0
        ? (bid + ask) / medianTotal - 1
        : null,
  };
}

/** 价差纵轴的刻度：和 bpsText 一样的位数，去掉末尾的 0（0、0.5、1）。 */
export function bpsAxis(v: number): string {
  const a = Math.abs(v);
  return String(Number(v.toFixed(a < 1 ? 2 : a < 10 ? 1 : 0)));
}

/** 价差（bp）怎么写：不到 1 写两位小数，不到 10 写一位，再大写整数。 */
export function bpsText(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  return a < 1 ? v.toFixed(2) : a < 10 ? v.toFixed(1) : String(Math.round(v));
}
