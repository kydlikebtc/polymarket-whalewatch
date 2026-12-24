import { describe, expect, it } from "vitest";
import { fillBars, outcomeTone, storyClock } from "./storyView";

describe("story page helpers", () => {
  it("scales bars to the largest buy and keeps the smallest visible", () => {
    const bars = fillBars([
      [1, 50, 0.5],
      [2, 100, 0.5],
      [3, 0.1, 0.5],
    ]);
    expect(bars.map((b) => b.pct)).toEqual([50, 100, 3]);
    expect(fillBars([])).toEqual([]);
  });

  it("colours only a decided result", () => {
    expect(outcomeTone({ state: "won", price: 1 })).toBe("up");
    expect(outcomeTone({ state: "lost", price: 0 })).toBe("down");
    expect(outcomeTone({ state: "open", price: 0.9 })).toBe("");
    expect(storyClock(1_797_967_080)).toBe("19:18:00");
  });
});
