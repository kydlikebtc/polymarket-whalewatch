import type { HeatCover } from "../../lib/heatmapRules";
import type { FundingGridRow } from "../../lib/perps/funding";
import { gridInk } from "../heatmap/heatmapView";

// 资金费率看板（/perps/funding，Y7 / T28）的纯计算：热力格的颜色刻度、每一格、表头写字的列、行的顺序。
// 页面（./funding/page.tsx）只摆。

/** 刻度下限：费率绝对值 0.01%（每期）。全表都很小的时候，不让一点点起伏就画成最深。 */
export const FUNDING_SCALE_FLOOR = 0.0001;
/** 刻度取全表有读数格子绝对值的第几百分位：一两个极端的格子不把别的都压成浅色。 */
export const FUNDING_SCALE_QUANTILE = 0.95;
/** 离最右边不到这么多列的零点不写日期（字会伸出表）。 */
export const FUNDING_LABEL_MIN_COLS = 12;
/** 热力格的两种时间窗（列数 = 小时数）。 */
export const FUNDING_WINDOWS = [168, 48] as const;
export type FundingWindow = (typeof FUNDING_WINDOWS)[number];

export function parseFundingWindow(v: string | null): FundingWindow {
  return v === "48h" ? 48 : 168;
}

/**
 * 颜色刻度（费率，小数）：全表有读数的格子取绝对值，第 95 百分位；不到 0.01% 按 0.01%。
 * 超过刻度的格子画最深。一个读数都没有是下限。
 */
export function fundingScale(rows: readonly FundingGridRow[]): number {
  const abs: number[] = [];
  for (const r of rows)
    for (const c of r.cells) if (c != null && c !== 0) abs.push(Math.abs(c));
  if (!abs.length) return FUNDING_SCALE_FLOOR;
  abs.sort((a, b) => a - b);
  const i = Math.min(
    abs.length - 1,
    Math.floor(FUNDING_SCALE_QUANTILE * (abs.length - 1)),
  );
  return Math.max(FUNDING_SCALE_FLOOR, abs[i]);
}

export interface FundingCell {
  ink: number;
  cover: HeatCover;
  tone?: "up" | "down";
}

/** 一格：没有读数是斜纹（不是 0）；0 是最浅的灰；正的涨色、负的跌色，深浅按绝对值对刻度。 */
export function fundingCell(v: number | null, scale: number): FundingCell {
  if (v == null || !Number.isFinite(v)) return { ink: 0, cover: "none" };
  if (v === 0) return { ink: gridInk(0, scale), cover: "full" };
  return {
    ink: gridInk(Math.abs(v), scale),
    cover: "full",
    tone: v > 0 ? "up" : "down",
  };
}

/** 表头：只在本地 0 点那一列写日期，离右边太近的不写。 */
export function fundingColLabels(
  hours: readonly number[],
  localHour: (ts: number) => number,
  dateText: (ts: number) => string,
): (string | null)[] {
  const n = hours.length;
  return hours.map((ts, i) =>
    n - i >= FUNDING_LABEL_MIN_COLS && localHour(ts) === 0
      ? dateText(ts)
      : null,
  );
}

/** 只留最后 n 列（48 小时窗），行跟着裁；峰值按裁过的格子重算。 */
export function sliceFundingGrid(
  hours: readonly number[],
  rows: readonly FundingGridRow[],
  n: number,
): { hours: number[]; rows: FundingGridRow[] } {
  const from = Math.max(0, hours.length - n);
  return {
    hours: hours.slice(from),
    rows: rows.map((r) => {
      const cells = r.cells.slice(from);
      return { ...r, cells, peak: peakOf(cells) };
    }),
  };
}

export function peakOf(cells: readonly (number | null)[]): number | null {
  let peak: number | null = null;
  for (const c of cells)
    if (c != null && (peak == null || Math.abs(c) > Math.abs(peak))) peak = c;
  return peak;
}

/** 行的顺序：峰值绝对值大的在上；整行没读数的放最后，按名字。 */
export function sortFundingRows(
  rows: readonly FundingGridRow[],
): FundingGridRow[] {
  return [...rows].sort((a, b) => {
    if (a.peak == null || b.peak == null) {
      if (a.peak == null && b.peak == null)
        return a.display.localeCompare(b.display);
      return a.peak == null ? 1 : -1;
    }
    return (
      Math.abs(b.peak) - Math.abs(a.peak) || a.display.localeCompare(b.display)
    );
  });
}

/** 一行读到几格。 */
export function readCells(cells: readonly (number | null)[]): number {
  return cells.filter((c) => c != null).length;
}
