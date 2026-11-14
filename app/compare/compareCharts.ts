// /compare 顶上两张图(图表化 V16,2026-11-14)的读数。纯函数,有测试;画在 ./CompareCharts.tsx。
//
// 哑铃图:筛选之后两边都有价的结果对里,价差(绝对值)最大的前 N 对,一行一对,Polymarket 和
// Kalshi 各一个点,连线越长差得越多。差一样大的按事件成交从大到小。
// 价差分布:同一批两边都有价的结果对,按「Kalshi − Polymarket」每 1¢ 一格数个数,±10¢ 以外的
// 各并成一格。价差走势要新存一张表,这一版不做。

import type { CompareRow } from "../../lib/compareRules";

export const DUMBBELL_ROWS = 15;
/** 分布图两头:超过这么多的并成一格。 */
export const HIST_EDGE_CENTS = 10;

type Priced = CompareRow & {
  gap: number;
  pmPrice: number;
  kalshiPrice: number;
};

const priced = (r: CompareRow): r is Priced =>
  r.gap != null && r.pmPrice != null && r.kalshiPrice != null;

/** 价差最大的前 n 对(两边都有价的)。 */
export function widestPairs(
  rows: readonly CompareRow[],
  n = DUMBBELL_ROWS,
): Priced[] {
  return rows
    .filter(priced)
    .sort(
      (a, b) =>
        Math.abs(b.gap) - Math.abs(a.gap) ||
        b.eventVol24 - a.eventVol24 ||
        (b.pmVol24 ?? 0) - (a.pmVol24 ?? 0),
    )
    .slice(0, n);
}

export interface GapBin {
  /** 这一格的下沿、上沿(美分);两头那一格是 −∞ 或 +∞。 */
  lo: number;
  hi: number;
  n: number;
}

/**
 * 价差分布:[−∞, −10)、[−10, −9) … [9, 10)、[10, +∞),单位美分,Kalshi − Polymarket。正好落在
 * 格边上的算右边那一格(0 算 [0, 1))。
 */
export function gapHistogram(rows: readonly CompareRow[]): {
  bins: GapBin[];
  priced: number;
} {
  const E = HIST_EDGE_CENTS;
  const bins: GapBin[] = [{ lo: -Infinity, hi: -E, n: 0 }];
  for (let c = -E; c < E; c++) bins.push({ lo: c, hi: c + 1, n: 0 });
  bins.push({ lo: E, hi: Infinity, n: 0 });
  let n = 0;
  for (const r of rows) {
    if (r.gap == null || !Number.isFinite(r.gap)) continue;
    n++;
    // 先去掉浮点尾巴:0.03 × 100 是 2.9999999999999996。
    const cents = Math.round(r.gap * 100 * 1e6) / 1e6;
    const k =
      cents < -E ? 0 : cents >= E ? bins.length - 1 : Math.floor(cents) + E + 1;
    bins[k].n++;
  }
  return { bins, priced: n };
}
