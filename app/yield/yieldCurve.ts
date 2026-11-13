import type { TailRow } from "../../lib/yieldRules";

// 尾盘年化页顶上的收益曲线(图表化 V19,2026-11-13;Coinglass「资金费率 / 收益曲线」那一类图的
// 对应物)的模型:纯函数,有测试。点是下面那张尾盘表里的市场(跟着离截止多久、品类、自选走),
// 横轴离截止的天数,纵轴扣过手续费的年化,两根轴都是对数;面积是领先一边卖一往上 1¢ 以内挂的
// 钱。已经过了截止(没有年化)、年化不是正数的不画,数出来写在图下。

/** 最多画多少个点(按年化从高到低取)。 */
export const CURVE_CAP = 400;
/** 卖一附近至少挂着这么多钱的点里,年化最高的几个旁边直接写名字。 */
export const CURVE_LABELS = 4;
export const CURVE_LABEL_MIN_DEPTH = 1000;

const DAY = 86_400;

export interface CurvePoint {
  row: TailRow;
  /** 离截止的天数。 */
  days: number;
  /** 年化(0.1 = 10%)。 */
  apr: number;
  /** 卖一往上 1¢ 以内挂的钱;没读到盘口是 undefined(画最小的点)。 */
  depth: number | undefined;
  /** 要多看一眼:提议被质疑、在 UMA 投票,或者提议的是另一边(和表里琥珀色的标一样)。 */
  attention: boolean;
  /** 旁边直接写名字(只靠一点点挂单撑出来的高年化不写)。 */
  label: boolean;
}

export interface CurveModel {
  drawn: CurvePoint[];
  /** 画得出来、却因为 CURVE_CAP 没画的。 */
  over: number;
  /** 已经过了截止、在等结算的(没有年化)。 */
  past: number;
  /** 年化算不出(手续费读不懂)或者不是正数的。 */
  flat: number;
}

export function needsAttention(r: Pick<TailRow, "settle" | "side">): boolean {
  const s = r.settle;
  if (!s) return false;
  if (s.phase === "challenged" || s.phase === "disputed") return true;
  return s.verdict != null && s.verdict !== "split" && s.verdict !== r.side;
}

export function yieldCurve(
  rows: readonly TailRow[],
  cap: number = CURVE_CAP,
): CurveModel {
  let past = 0;
  let flat = 0;
  const ok: CurvePoint[] = [];
  for (const r of rows) {
    if (r.secs <= 0) {
      past += 1;
      continue;
    }
    if (r.apr == null || !(r.apr > 0)) {
      flat += 1;
      continue;
    }
    const depth = r.book?.depthUsd;
    ok.push({
      row: r,
      days: r.secs / DAY,
      apr: r.apr,
      depth: depth != null && depth > 0 ? depth : undefined,
      attention: needsAttention(r),
      label: false,
    });
  }
  ok.sort(
    (a, b) =>
      b.apr - a.apr || a.row.conditionId.localeCompare(b.row.conditionId),
  );
  const drawn = ok.slice(0, cap);
  let named = 0;
  for (const d of drawn) {
    if (named >= CURVE_LABELS) break;
    if (d.depth != null && d.depth >= CURVE_LABEL_MIN_DEPTH) {
      d.label = true;
      named += 1;
    }
  }
  return { drawn, over: ok.length - drawn.length, past, flat };
}

/** 横轴刻度的字:不到 1 天写小时,其余写天。 */
export function daysText(d: number): string {
  if (d < 1) return `${Math.round(d * 24)}h`;
  return `${d >= 10 ? Math.round(d) : Math.round(d * 10) / 10}d`;
}

/** 纵轴刻度的字:年化百分比,1% 以下留一位小数。 */
export function aprTick(v: number): string {
  const p = v * 100;
  if (p >= 1) return `${Math.round(p).toLocaleString("en-US")}%`;
  return `${Math.round(p * 10) / 10}%`;
}
