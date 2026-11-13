// 事件页结果走势(图表化 V9)的图模型。纯函数,有测试;数据在 /api/event/[slug]/trend
// (lib/eventTrend.ts),画在 ./EventTrend.tsx。

import type { Slot, TimePoint } from "../../charts/timePanesGeometry";
import type { EventTrend } from "../../../lib/eventTrend";

/** 一个结果的读数隔了这么久(快照漏了几个小时以上)就断开。 */
export const TREND_GAP_SEC = 3 * 3600;
/** 前几条线用系列色,其余灰。 */
export const TREND_COLORED = 4;

export interface TrendLineView {
  conditionId: string;
  label: string;
  /** 线和图例的颜色(令牌)。 */
  color: string;
  colored: boolean;
  /** 百分比;隔得太久断开(null)。 */
  points: (TimePoint | null)[];
  price: number | null;
  dayChange: number | null;
  source: "local" | "upstream" | "none";
}

export interface TrendModel {
  slots: Slot[];
  lines: TrendLineView[];
  /** 价格加总(百分比),断开的小时是 null;不适用或没画是 null。 */
  sum: (TimePoint | null)[] | null;
  /** 至少一条线有读数。 */
  any: boolean;
}

export const lineColor = (i: number): string =>
  i < TREND_COLORED ? `var(--ww-series-${i + 1})` : "var(--ww-series-other)";

/** 读数 → 线上的点(百分比):和前一个隔得比 gap 久的地方断开。 */
export function breakAtGaps(
  pts: readonly { t: number; p: number }[],
  gap: number,
): (TimePoint | null)[] {
  const out: (TimePoint | null)[] = [];
  let prev: number | null = null;
  for (const x of pts) {
    if (!Number.isFinite(x.p)) continue;
    if (prev != null && x.t - prev > gap) out.push(null);
    out.push({ t: x.t, v: Math.round(x.p * 1000) / 10 });
    prev = x.t;
  }
  return out;
}

export function trendModel(tr: EventTrend, nowSec: number): TrendModel {
  const slots: Slot[] = [];
  for (let t = tr.from; t < tr.to; t += tr.step) {
    slots.push({ t0: t, t1: t + tr.step, partial: t + tr.step > nowSec });
  }
  const lines = tr.lines.map((l, i) => ({
    conditionId: l.conditionId,
    label: l.label,
    color: lineColor(i),
    colored: i < TREND_COLORED,
    points: breakAtGaps(l.points, TREND_GAP_SEC),
    price: l.price,
    dayChange: l.dayChange,
    source: l.source,
  }));
  const sum =
    tr.sum && !tr.sum.dropped && tr.sum.points.length > 0
      ? breakAtGaps(tr.sum.points, tr.step)
      : null;
  return {
    slots,
    lines,
    sum,
    any: lines.some((l) => l.points.length > 0),
  };
}

/** 横轴写字的那几根:本地 0 点所在的那一小时;不到两个就按步长挑(返回 null)。 */
export function trendTicks(m: TrendModel): number[] | null {
  const out: number[] = [];
  m.slots.forEach((s, i) => {
    if (new Date(s.t0 * 1000).getHours() === 0) out.push(i);
  });
  return out.length >= 2 ? out : null;
}
