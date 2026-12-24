import { describe, expect, it } from "vitest";
import type { OpportunitiesBoard, OppMarket } from "../../lib/opportunities";
import {
  filterOpp,
  oppCategoryOptions,
  parsePreset,
  presetCounts,
  presetEntries,
} from "./opportunitiesView";

const m = (n: number, category: string | null): OppMarket => ({
  conditionId: `0x${n}`,
  title: `M${n}`,
  slug: null,
  eventSlug: null,
  eventTitle: null,
  category,
  subcategory: null,
  outcome0: "Yes",
  outcome1: "No",
  price: 0.5,
});

const board = {
  nowSec: 0,
  asOf: 1,
  flowEnd: 1,
  smartAt: 1,
  outside: { markets: 0, oldestAt: null },
  riskPublic: false,
  riskDropped: 0,
  smartBuying: [
    { ...m(1, "Politics"), netUsd: 5_000 },
    { ...m(2, "Sports"), netUsd: 60_000 },
  ],
  smartVsOutside: [{ ...m(3, null), smartNetUsd: 20_000 }],
  tailYield: [{ ...m(1, "Politics") }],
  follow: [{ ...m(4, "Sports") }],
} as unknown as OpportunitiesBoard;

describe("机会榜页面", () => {
  it("地址栏:认得的预设才认,默认不写", () => {
    expect(parsePreset("?p=tail-yield")).toBe("tailYield");
    expect(parsePreset("?p=nope")).toBe("smartBuying");
    expect(parsePreset("")).toBe("smartBuying");
    expect(presetEntries("smartBuying")).toEqual([]);
    expect(presetEntries("follow")).toEqual([["p", "follow"]]);
  });

  it("品类、最小金额、自选;最小金额只管给了金额的", () => {
    const all = { cat: null, min: 2_000, watch: null };
    expect(
      filterOpp(
        board.smartBuying,
        { ...all, min: 10_000 },
        (r) => r.netUsd,
      ).map((r) => r.conditionId),
    ).toEqual(["0x2"]);
    expect(
      filterOpp(board.tailYield, { ...all, min: 50_000 }, () => null),
    ).toHaveLength(1);
    expect(
      filterOpp(
        board.smartBuying,
        { ...all, cat: "Politics" },
        (r) => r.netUsd,
      ),
    ).toHaveLength(1);
    expect(
      filterOpp(
        board.smartVsOutside,
        { ...all, cat: "other" },
        (r) => r.smartNetUsd,
      ),
    ).toHaveLength(1);
    expect(
      filterOpp(
        board.smartBuying,
        { ...all, watch: new Set(["0x1"]) },
        (r) => r.netUsd,
      ),
    ).toHaveLength(1);
  });

  it("同一场只留最靠前的一行,带上另外还有几个;先筛自选再归并", () => {
    const rows = [
      { ...m(1, "Sports"), eventSlug: "nba-a-b-2026-12-24" },
      { ...m(2, "Sports"), eventSlug: "nba-a-b-2026-12-24-more-markets" },
      { ...m(3, "Sports"), eventSlug: "nba-c-d-2026-12-24" },
      m(4, "Sports"),
      m(5, "Sports"),
    ];
    const all = { cat: null, min: 2_000, watch: null };
    expect(
      filterOpp(rows, all, () => null).map((r) => [r.conditionId, r.more]),
    ).toEqual([
      ["0x1", 1],
      ["0x3", 0],
      ["0x4", 0],
      ["0x5", 0],
    ]);
    expect(
      filterOpp(rows, { ...all, watch: new Set(["0x2"]) }, () => null).map(
        (r) => [r.conditionId, r.more],
      ),
    ).toEqual([["0x2", 0]]);
  });

  it("品类下拉按市场去重计数;预设按钮上的数跟着筛选", () => {
    expect(oppCategoryOptions(board)).toEqual([
      { key: "Sports", markets: 2 },
      { key: "other", markets: 1 },
      { key: "Politics", markets: 1 },
    ]);
    expect(
      presetCounts(board, { cat: "Sports", min: 2_000, watch: null }),
    ).toEqual({
      smartBuying: 1,
      smartVsOutside: 0,
      tailYield: 0,
      follow: 1,
    });
  });
});
