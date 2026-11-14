import { describe, expect, it } from "vitest";
import {
  categoryParts,
  holdingTiles,
  partColor,
  type HoldingLike,
} from "./walletCharts";

const h = (over: Partial<HoldingLike>): HoldingLike => ({
  title: "Will it rain?",
  conditionId: "0xc1",
  outcome: "Yes",
  currentValue: 100,
  cashPnl: 10,
  percentPnl: 10,
  ...over,
});
const text = { value: "Value", pnl: "P/L" };

describe("holdingTiles", () => {
  it("biggest value first, zero-value positions dropped, the rest counted as hidden", () => {
    const r = holdingTiles(
      [
        h({ conditionId: "0xa", currentValue: 50 }),
        h({ conditionId: "0xb", currentValue: 0 }),
        h({ conditionId: "0xc", currentValue: 900 }),
        h({ conditionId: "0xd", currentValue: 300 }),
      ],
      text,
      2,
    );
    expect(r.items.map((i) => i.href)).toEqual(["/market/0xc", "/market/0xd"]);
    expect(r.hidden).toBe(1);
  });

  it("colours by unrealized P/L % on the holdings-map scale", () => {
    const [up, down, flat] = holdingTiles(
      [
        h({ currentValue: 3, percentPnl: 60 }),
        h({ currentValue: 2, percentPnl: -25, cashPnl: -40 }),
        h({ currentValue: 1, percentPnl: 0.4 }),
      ],
      text,
    ).items;
    expect(up.tone).toBe("up");
    expect(down.tone).toBe("down");
    expect(down.sub).toBe("$2 · −25%");
    expect(down.title).toContain("P/L −$40 (−25%)");
    expect(flat.pct).toBe(0);
  });
});

describe("categoryParts", () => {
  it("top four get series colours, the rest fold into grey other", () => {
    const parts = categoryParts([
      { category: "Sports", share: 0.4 },
      { category: "Crypto", share: 0.05 },
      { category: "Politics", share: 0.3 },
      { category: "Economy", share: 0.1 },
      { category: "Tech", share: 0.08 },
      { category: "Culture", share: 0.07 },
      { category: "Weather", share: 0 },
    ]);
    expect(parts.map((p) => [p.category, p.color])).toEqual([
      ["Sports", 1],
      ["Politics", 2],
      ["Economy", 3],
      ["Tech", 4],
      [null, null],
    ]);
    expect(parts[4].share).toBeCloseTo(0.12);
    expect(parts[4].name).toBe("其他");
    expect(partColor(parts[0])).toBe("var(--ww-series-1)");
    expect(partColor(parts[4])).toBe("var(--ww-series-other)");
  });

  it("few categories: no other segment", () => {
    expect(
      categoryParts([{ category: "Sports", share: 1 }]).map((p) => p.color),
    ).toEqual([1]);
  });
});
