// 市场卡 01 复盘「K 线」视图的图模型(图表化 V8,纯函数,有测试)。数据在
// /api/market/[conditionId]/kline(lib/marketKline.ts),画在 ./KlineView.tsx。

import type { Slot, TimePoint } from "../../charts/timePanesGeometry";
import {
  barPartial,
  flowAtTier,
  flowLower,
  type KlineBar,
  type MarketKline,
} from "../../../lib/marketKlineRules";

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
  oi: TimePoint[];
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
  const oi = k.oi.filter((p) => p.t >= from && p.t < to);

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
