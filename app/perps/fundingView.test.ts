import { describe, expect, it } from "vitest";
import type { FundingGridRow } from "../../lib/perps/funding";
import { GRID_MAX_PCT, GRID_ZERO_PCT } from "../heatmap/heatmapView";
import {
  FUNDING_SCALE_FLOOR,
  fundingCell,
  fundingColLabels,
  fundingScale,
  parseFundingWindow,
  sliceFundingGrid,
  sortFundingRows,
} from "./fundingView";

const row = (
  slug: string,
  cells: (number | null)[],
  peak: number | null = null,
): FundingGridRow => ({
  slug,
  display: slug.toUpperCase(),
  category: "crypto",
  cells,
  peak,
});

describe("funding heat grid view", () => {
  it("draws a missing hour as hatched, never as zero", () => {
    expect(fundingCell(null, 0.001)).toEqual({ ink: 0, cover: "none" });
    expect(fundingCell(0, 0.001)).toEqual({
      ink: GRID_ZERO_PCT,
      cover: "full",
    });
  });

  it("colours by sign and shades by size against the scale", () => {
    const up = fundingCell(0.001, 0.001);
    const down = fundingCell(-0.0005, 0.001);
    expect(up).toMatchObject({ tone: "up", ink: GRID_MAX_PCT });
    expect(down.tone).toBe("down");
    expect(down.ink).toBeLessThan(up.ink);
    // 超过刻度的画最深，不会更深。
    expect(fundingCell(-0.01, 0.001).ink).toBe(GRID_MAX_PCT);
  });

  it("scales on the 95th percentile with a floor", () => {
    expect(fundingScale([])).toBe(FUNDING_SCALE_FLOOR);
    expect(fundingScale([row("a", [0.00001, null, 0])])).toBe(
      FUNDING_SCALE_FLOOR,
    );
    const cells = Array.from({ length: 100 }, (_, i) => (i + 1) / 10_000);
    cells[99] = 1; // 一个极端格子不决定刻度
    expect(fundingScale([row("a", cells)])).toBeCloseTo(0.0095, 6);
  });

  it("labels only local midnights away from the right edge", () => {
    const hours = Array.from({ length: 48 }, (_, i) => i * 3600);
    const labels = fundingColLabels(
      hours,
      (ts) => (ts / 3600) % 24,
      (ts) => `d${ts / 86400}`,
    );
    expect(labels.filter(Boolean)).toEqual(["d0", "d1"]);
    const late = fundingColLabels(
      Array.from({ length: 30 }, (_, i) => (i + 14) * 3600),
      (ts) => (ts / 3600) % 24,
      () => "x",
    );
    // 第 10 列是 0 点，离右边 20 列，写；没有别的 0 点。
    expect(late.filter(Boolean)).toHaveLength(1);
  });

  it("slices to the last hours and recomputes the peak", () => {
    const s = sliceFundingGrid(
      [1, 2, 3, 4],
      [row("a", [-0.009, null, 0.001, 0.002], -0.009)],
      2,
    );
    expect(s.hours).toEqual([3, 4]);
    expect(s.rows[0].cells).toEqual([0.001, 0.002]);
    expect(s.rows[0].peak).toBe(0.002);
  });

  it("sorts by the largest absolute peak, unread rows last", () => {
    const sorted = sortFundingRows([
      row("c", [null], null),
      row("a", [0.001], 0.001),
      row("b", [-0.003], -0.003),
    ]);
    expect(sorted.map((r) => r.slug)).toEqual(["b", "a", "c"]);
  });

  it("parses the window", () => {
    expect(parseFundingWindow("48h")).toBe(48);
    expect(parseFundingWindow(null)).toBe(168);
    expect(parseFundingWindow("junk")).toBe(168);
  });
});
