// 市场卡 01 复盘「K 线」视图的图模型(图表化 V8,纯函数,有测试)。数据在
// /api/market/[conditionId]/kline(lib/marketKline.ts),画在 ./KlineView.tsx。

import type { Slot, TimePoint } from "../../charts/timePanesGeometry";
import {
  barPartial,
  flowAtTier,
  flowLower,
  type KlineBar,
  type KlineUma,
  type MarketKline,
} from "../../../lib/marketKlineRules";
import type { ReplayMarker } from "../../../lib/marketReplay";
import type { HoldingPoint } from "../../../lib/replayOverlay";

/** 聪明钱持仓、每天一读的未平仓量都是一天一个读数:隔了一天多就是缺了一天,线断开。 */
export const DAILY_GAP_SEC = 26 * 3600;

/** 一根蜡烛至少这么宽(像素):窄屏放不下全部时只画最近的几根。 */
export const KLINE_MIN_BAR_PX = 4;
/** 至少画这么多根。 */
export const KLINE_MIN_BARS = 24;

/** 图宽 width 像素(去掉左边刻度栏)最多画几根。 */
export function maxBarsFor(width: number | null, padL = 58): number | null {
  if (width == null) return null;
  return Math.max(
    KLINE_MIN_BARS,
    Math.floor((width - padL - 12) / KLINE_MIN_BAR_PX),
  );
}

export interface KlineSlot extends Slot {
  bar: KlineBar;
  /** 最后一根还没走完。 */
  running: boolean;
}

export interface KlineModel {
  from: number;
  to: number;
  slots: KlineSlot[];
  /** 美分。 */
  candles: ({ o: number; h: number; l: number; c: number } | null)[];
  vol: (number | null)[];
  /** 选中那一档的净流入;没读到是 null。小时线、日线才有。 */
  net: (number | null)[] | null;
  /** 未平仓量;每天一读的缺一天断开(null)。 */
  oi: (TimePoint | null)[];
  /** 未平仓量用的是每天一读(不在前 500 的市场没有每小时的读数)。 */
  oiDaily: boolean;
  /** 横轴范围里的本站告警和拆单累计过档。 */
  marks: ReplayMarker[];
  /** 横轴范围里本站看到的 UMA 结算进度变化。 */
  uma: KlineUma[];
  /** 分歧轨迹:聪明钱押第一个结果的占比(%);不在分歧里的时段断开。没有一个点是 null。 */
  tilt: (TimePoint | null)[] | null;
  /** 聪明钱持仓的市值:第一个结果那一边、另一边;缺一天断开。两边都没有是 null。 */
  holdings: { curve: (TimePoint | null)[]; other: (TimePoint | null)[] } | null;
  /** 窄屏没画出来的根数。 */
  cropped: number;
  summary: KlineSummary;
}

export interface KlineSummary {
  /** 第一根的开、最后一根的收(0–1)。 */
  open: number | null;
  close: number | null;
  /** 成交合计;有一根不知道就是下限。 */
  vol: number | null;
  volLower: boolean;
  /** 选中那一档的流入、流出合计;一根都没读到是 null。 */
  flowIn: number | null;
  flowOut: number | null;
  /** 有本该读到却没读全的小时。 */
  flowLower: boolean;
}

const cents = (v: number): number => Math.round(v * 1000) / 10;

/**
 * 按时刻排好的读数 → 线上的点:值是 null 的、和前一个隔得比 gap 久的地方断开(插一个 null)。
 */
export function gapLine<T extends { ts: number }>(
  rows: readonly T[],
  value: (r: T) => number | null,
  gap: number,
): (TimePoint | null)[] {
  const out: (TimePoint | null)[] = [];
  let prev: number | null = null;
  for (const r of rows) {
    const v = value(r);
    if (v == null || !Number.isFinite(v)) {
      out.push(null);
      prev = null;
      continue;
    }
    if (prev != null && r.ts - prev > gap) out.push(null);
    out.push({ t: r.ts, v });
    prev = r.ts;
  }
  return out;
}

/**
 * 到 t1 为止(不含)最近的一个读数,隔得比 maxAge 久就不算:每天一读的线落在一根小时线里
 * 时,那一根读的是这一天之前最近那一读。
 */
export function readingBefore(
  points: readonly (TimePoint | null)[],
  t1: number,
  maxAge: number,
): TimePoint | null {
  let hit: TimePoint | null = null;
  for (const p of points) {
    if (p == null || !Number.isFinite(p.v)) continue;
    if (p.t >= t1) break;
    hit = p;
  }
  return hit != null && t1 - hit.t <= maxAge ? hit : null;
}

/**
 * 每天一读的线:窗口开始前最近的那一读(不比 maxAge 旧、和后面的读数没断开)挪到左边界 from,
 * 线从左边接进来;图上只画横轴范围里的点,不挪的话第一天要等到那天的读数才有线。
 */
export function enterLeft(
  pts: readonly (TimePoint | null)[],
  from: number,
  maxAge: number,
): (TimePoint | null)[] {
  const out = pts.slice();
  let j = -1;
  for (let i = 0; i < out.length; i++) {
    const p = out[i];
    if (p != null && p.t >= from) break;
    j = p == null ? -1 : i;
  }
  if (j >= 0) {
    const p = out[j]!;
    if (from - p.t <= maxAge) out[j] = { t: from, v: p.v };
  }
  return out;
}

const inRange = (pts: (TimePoint | null)[], from: number, to: number) =>
  pts.some((p) => p != null && p.t >= from && p.t <= to);

export function klineModel(
  k: MarketKline,
  tier: number,
  maxBars: number | null,
): KlineModel {
  const all = k.bars;
  const keep =
    maxBars != null && all.length > maxBars ? all.slice(-maxBars) : all;
  const cropped = all.length - keep.length;
  const last = all.length - 1;
  const slots: KlineSlot[] = keep.map((bar, j) => {
    const running = k.running && cropped + j === last;
    return {
      t0: bar.ts,
      t1: bar.ts + k.step,
      partial: barPartial(bar, k.interval, running),
      missing: bar.n === 0 && bar.flow == null,
      bar,
      running,
    };
  });
  const from = slots.length ? slots[0].t0 : k.from;
  const to = slots.length ? slots[slots.length - 1].t1 : k.to;
  const candles = keep.map((b) =>
    b.o != null && b.h != null && b.l != null && b.c != null
      ? { o: cents(b.o), h: cents(b.h), l: cents(b.l), c: cents(b.c) }
      : null,
  );
  const vol = keep.map((b) => b.vol);
  const net =
    k.interval === "5m"
      ? null
      : keep.map((b) => (b.flow ? flowAtTier(b.flow, tier).net : null));
  const ov = k.overlay;
  const hourlyOi = k.oi.filter((p) => p.t >= from && p.t < to);
  // 不在前 500 的市场没有每小时的读数:用每天 UTC 0 点后那一读(带窗口前的一个,线从左边接进来)。
  const dailyOi =
    hourlyOi.length === 0 && ov
      ? enterLeft(
          gapLine(ov.oi, (r) => r.valueUsd, DAILY_GAP_SEC),
          from,
          DAILY_GAP_SEC,
        )
      : [];
  const oiDaily = hourlyOi.length === 0 && inRange(dailyOi, from, to);
  const oi: (TimePoint | null)[] = oiDaily ? dailyOi : hourlyOi;
  const marks = (k.marks ?? []).filter((x) => x.ts >= from && x.ts < to);
  const uma = (k.uma ?? []).filter((x) => x.ts >= from && x.ts < to);
  const tiltPts = ov
    ? gapLine(ov.tilt, (r) => r.share * 100, ov.rules.tiltGapSec)
    : [];
  const tilt = inRange(tiltPts, from, to) ? tiltPts : null;
  const daily = (value: (h: HoldingPoint) => number | null) =>
    ov
      ? enterLeft(
          gapLine(ov.holdings, value, DAILY_GAP_SEC),
          from,
          DAILY_GAP_SEC,
        )
      : [];
  const curve = daily((r) => r.curve?.valueUsd ?? null);
  const other = daily((r) => r.other?.valueUsd ?? null);
  const holdings =
    inRange(curve, from, to) || inRange(other, from, to)
      ? { curve, other }
      : null;

  let open: number | null = null;
  let close: number | null = null;
  for (const b of keep) {
    if (open == null && b.o != null) open = b.o;
    if (b.c != null) close = b.c;
  }
  let volSum: number | null = null;
  let volLower = false;
  for (const b of keep) {
    if (b.vol == null) volLower = true;
    else volSum = (volSum ?? 0) + b.vol;
  }
  let flowIn: number | null = null;
  let flowOut: number | null = null;
  let lower = false;
  if (k.interval !== "5m") {
    for (const b of keep) {
      if (!b.flow) {
        // 本站开始记、市场进字典之后还没读到的那几根:合计是下限。
        if (k.flowSince != null && b.ts + k.step > k.flowSince) lower = true;
        continue;
      }
      const f = flowAtTier(b.flow, tier);
      flowIn = (flowIn ?? 0) + f.in;
      flowOut = (flowOut ?? 0) + f.out;
      if (flowLower(b.flow)) lower = true;
    }
  }
  return {
    from,
    to,
    slots,
    candles,
    vol,
    net,
    oi,
    oiDaily,
    marks,
    uma,
    tilt,
    holdings,
    cropped,
    summary: {
      open,
      close,
      vol: volSum,
      volLower: volSum != null && volLower,
      flowIn,
      flowOut,
      flowLower: flowIn != null && lower,
    },
  };
}

/** 横轴写字的那几根:5 分钟线写整点,小时线写本地 0 点;日线按步长挑(返回 null)。 */
export function klineTicks(m: KlineModel, interval: MarketKline["interval"]) {
  if (interval === "1d") return null;
  const out: number[] = [];
  m.slots.forEach((s, i) => {
    const d = new Date(s.t0 * 1000);
    if (interval === "5m" ? d.getMinutes() === 0 : d.getHours() === 0)
      out.push(i);
  });
  return out.length >= 2 ? out : null;
}
