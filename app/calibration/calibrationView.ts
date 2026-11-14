// /calibration 校准曲线(图表化 V29,2026-11-14)的读数。纯函数,有测试;画在
// ./CalibrationChart.tsx。
//
// 一个赔率带一个点:横轴是带里的隐含均值(市场自己的预期),纵轴是实际发生率,须线是按市场数
// 聚簇的 95% 区间,面积是观察数。和下面那张表是同一份 lib/calibration 的读数,一个字不改,
// 只是换成图。「显著」的判据和表里同一句话:隐含均值落在区间之外。

import type { CalibrationBand } from "../../lib/calibration";

/** 比率写成一位小数的百分比(表和图同一个写法)。 */
export const pct = (p: number): string => `${(p * 100).toFixed(1)}%`;

/**
 * 偏差的带号写法:正号 +,负号用真减号 U+2212(不是 ASCII 连字符)——整列右对齐时两种符号
 * 宽度不同会看出参差。
 */
export const gapText = (gap: number): string =>
  `${gap >= 0 ? "+" : "−"}${pct(Math.abs(gap))}`;

/** 隐含均值落在聚簇 95% 区间之外。表里的「显著」、图上的琥珀圈都按它。 */
export const isSignificant = (b: CalibrationBand): boolean =>
  b.implied < b.ciLo || b.implied > b.ciHi;

export interface CalPoint {
  band: CalibrationBand;
  significant: boolean;
  /** 显著的点旁边写带名;在对角线上方的写左边,下方的写右边(都离对角线远一点)。 */
  labelSide: "l" | "r";
}

/** 有观察的带,按赔率从低到高。 */
export function calibrationPoints(
  bands: readonly CalibrationBand[],
): CalPoint[] {
  return bands
    .filter((b) => b.n > 0)
    .sort((a, b) => a.lo - b.lo)
    .map((b) => ({
      band: b,
      significant: isSignificant(b),
      labelSide: b.observed >= b.implied ? "l" : "r",
    }));
}

/** 被低估(实际比价格说的更常发生)、被高估,还是在区间内。 */
export function calibrationVerdict(
  b: CalibrationBand,
): "under" | "over" | "within" {
  if (!isSignificant(b)) return "within";
  return b.gap > 0 ? "under" : "over";
}
