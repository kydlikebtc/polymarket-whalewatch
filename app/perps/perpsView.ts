import {
  PERPS_CATEGORIES,
  type PerpsCategory,
} from "../../lib/perps/categories";
import type {
  PerpsBoardRow,
  PerpsHourPoint,
  PerpsRange,
} from "../../lib/perps/board";
import type { Slot, TimePoint } from "../charts/timePanesGeometry";
import { DASH } from "../format";

// 永续页（Y6，T27）的写法和图的模型：纯函数，客户端可用，有测试。
//
// 写法：
// - 价格按量级留小数：≥1,000 不留（$98,765），≥1 留两位，<1 留四位有效数字。
// - 资金费率是「每期」的（通常每小时一期），写成百分比留四位小数（+0.0100%）；年化写一位小数
//   （+87.6%），≥10% 写整数。正的是多头付给空头。
// - 读不到一律「—」。

const MINUS = "−";

export function perpsPriceText(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return DASH;
  const a = Math.abs(v);
  if (a >= 1000)
    return `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  if (a >= 1)
    return `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (a === 0) return "$0";
  return `$${Number(v.toPrecision(4))}`;
}

const signOf = (v: number, body: string) =>
  Number(body) === 0 ? "" : v < 0 ? MINUS : "+";

/**
 * 每期费率（0.0001）→「+0.0100%」。不到 0.001% 的留两位有效数字（「+0.00012%」），免得一个有年化的费率
 * 写成 0.0000%；正好是 0 写「0.0000%」。
 */
export function fundingRateText(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return DASH;
  const a = Math.abs(v * 100);
  if (a === 0) return "0.0000%";
  const body = a >= 0.001 ? a.toFixed(4) : String(Number(a.toPrecision(2)));
  return `${v < 0 ? MINUS : "+"}${body}%`;
}

/** 标记价对指数价的偏离（0.00034）→「+0.03%」：两位小数，不到 0.005% 写「0.00%」。 */
export function markGapText(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return DASH;
  const body = Math.abs(v * 100).toFixed(2);
  return `${signOf(v, body)}${body}%`;
}

/** 年化（0.876）→「+87.6%」；≥10% 写整数，≥10,000% 封顶。 */
export function fundingAnnualText(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return DASH;
  const a = Math.abs(v * 100);
  if (a >= 10_000) return `${v < 0 ? MINUS : "+"}≥10,000%`;
  const body = a >= 10 ? Math.round(a).toLocaleString("en-US") : a.toFixed(1);
  return `${signOf(v, body.replace(/,/g, ""))}${body}%`;
}

/** 结算间隔（秒）→ 中文的「每小时」「每 8 小时」，页面再过 t()。 */
export function fundingIntervalKey(sec: number): {
  key: string;
  n?: number;
} {
  if (sec === 3600) return { key: "每小时" };
  if (sec % 3600 === 0) return { key: "每 {n} 小时", n: sec / 3600 };
  return { key: "每 {n} 分钟", n: Math.round(sec / 60) };
}

// ---------------------------------------------------------------- 品类

export type PerpsCatFilter = PerpsCategory | "all";

export function parsePerpsCat(v: string | null | undefined): PerpsCatFilter {
  return (PERPS_CATEGORIES as readonly string[]).includes(v ?? "")
    ? (v as PerpsCategory)
    : "all";
}

/** 品类标签：只列有品种的品类，按固定顺序；「全部」在最前。 */
export function perpsCatCounts(
  rows: readonly PerpsBoardRow[],
): { cat: PerpsCatFilter; n: number }[] {
  const n = new Map<PerpsCategory, number>();
  for (const r of rows) n.set(r.category, (n.get(r.category) ?? 0) + 1);
  return [
    { cat: "all" as const, n: rows.length },
    ...PERPS_CATEGORIES.filter((c) => n.has(c)).map((c) => ({
      cat: c,
      n: n.get(c)!,
    })),
  ];
}

export function filterPerpsRows(
  rows: readonly PerpsBoardRow[],
  cat: PerpsCatFilter,
): PerpsBoardRow[] {
  return cat === "all" ? [...rows] : rows.filter((r) => r.category === cat);
}

/** 大户多头占大户名义价值的比例；两边都没有是 null。 */
export function whaleLongShare(r: PerpsBoardRow): number | null {
  if (r.whaleLongUsd == null || r.whaleShortUsd == null) return null;
  const t = r.whaleLongUsd + r.whaleShortUsd;
  return t > 0 ? r.whaleLongUsd / t : null;
}

// ---------------------------------------------------------------- 品种页的图

/** 「全部」跨度超过这么多天时按天画（每天取最后一个整点小时的读数）。 */
export const PERPS_DAILY_AFTER_DAYS = 45;

export interface PerpsChartPeriod {
  t0: number;
  t1: number;
  markClose: number | null;
  oiUsd: number | null;
  fundingRate: number | null;
}

export interface PerpsChartModel {
  unit: "hour" | "day";
  from: number;
  to: number;
  periods: PerpsChartPeriod[];
  slots: Slot[];
  price: (TimePoint | null)[];
  oi: (TimePoint | null)[];
  /** 每段的资金费率（百分比，0.01 = 0.01%）；null 是这一段没读数。 */
  funding: (number | null)[];
  /** 有读数的段数。 */
  read: number;
}

const HOUR = 3600;
const DAY = 86_400;

/**
 * 小时表的点 → 图的段。7 天、30 天按小时；「全部」跨度超过 45 天按 UTC 日。起点是范围的起点和本站
 * 开始记录的那一小时里晚的那个（没记录过的那几天不画成一大片缺口），终点是现在所在的那一小时（日）。
 */
export function perpsChartModel(
  points: readonly PerpsHourPoint[],
  range: PerpsRange,
  nowSec: number,
  recordedSince: number | null,
): PerpsChartModel | null {
  if (recordedSince == null || points.length === 0) return null;
  const nowHour = Math.floor(nowSec / HOUR) * HOUR;
  const rangeStart =
    range === "all" ? 0 : nowHour - (range === "7d" ? 7 : 30) * DAY + HOUR;
  const startHour = Math.max(rangeStart, recordedSince);
  const daily =
    range === "all" && nowHour - startHour > PERPS_DAILY_AFTER_DAYS * DAY;
  const step = daily ? DAY : HOUR;
  const start = Math.floor(startHour / step) * step;
  const end = Math.floor(nowHour / step) * step;
  const bucket = new Map<number, PerpsHourPoint>();
  for (const p of points) {
    const k = Math.floor(p.hour / step) * step;
    const cur = bucket.get(k);
    if (!cur || p.hour > cur.hour) bucket.set(k, p);
  }
  const periods: PerpsChartPeriod[] = [];
  for (let t = start; t <= end; t += step) {
    const p = bucket.get(t);
    periods.push({
      t0: t,
      t1: t + step,
      markClose: p?.markClose ?? null,
      oiUsd: p?.oiUsd ?? null,
      fundingRate: p?.fundingRate ?? null,
    });
  }
  const line = (v: (p: PerpsChartPeriod) => number | null) =>
    periods.map((p) => {
      const x = v(p);
      return x == null ? null : { t: p.t1 - 1, v: x };
    });
  return {
    unit: daily ? "day" : "hour",
    from: start,
    to: end + step,
    periods,
    slots: periods.map((p) => ({
      t0: p.t0,
      t1: p.t1,
      missing: p.markClose == null && p.oiUsd == null && p.fundingRate == null,
    })),
    price: line((p) => p.markClose),
    oi: line((p) => p.oiUsd),
    funding: periods.map((p) =>
      p.fundingRate == null ? null : p.fundingRate * 100,
    ),
    read: periods.filter(
      (p) => p.markClose != null || p.oiUsd != null || p.fundingRate != null,
    ).length,
  };
}
