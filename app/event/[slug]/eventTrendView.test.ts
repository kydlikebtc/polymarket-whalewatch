import { describe, expect, it } from "vitest";
import type { EventTrend } from "../../../lib/eventTrend";
import {
  breakAtGaps,
  lineColor,
  trendModel,
  TREND_GAP_SEC,
} from "./eventTrendView";

const H = 3600;

function trend(over: Partial<EventTrend> = {}): EventTrend {
  return {
    slug: "ev",
    negRisk: true,
    closed: false,
    from: 0,
    to: 4 * H,
    step: H,
    lines: [],
    folded: 0,
    sum: null,
    upstream: { asked: 0, failed: 0 },
    rules: { hours: 4, lines: 10, upstream: 8 },
    ...over,
  };
}

const line = (n: number, points: { t: number; p: number }[]) => ({
  conditionId: `0x${n}`,
  label: `L${n}`,
  price: 0.5,
  dayChange: null,
  source: "local" as const,
  points,
});

describe("eventTrendView", () => {
  it("breakAtGaps:换成百分比,隔得太久断开", () => {
    expect(
      breakAtGaps(
        [
          { t: 0, p: 0.123 },
          { t: H, p: 0.5 },
          { t: H + TREND_GAP_SEC + 1, p: 0.6 },
        ],
        TREND_GAP_SEC,
      ),
    ).toEqual([
      { t: 0, v: 12.3 },
      { t: H, v: 50 },
      null,
      { t: 4 * H + 1, v: 60 },
    ]);
  });

  it("前四条用系列色,其余灰;现在这一小时画浅;加总断开的小时是 null", () => {
    const lines = Array.from({ length: 6 }, (_, i) =>
      line(i, i === 5 ? [] : [{ t: 0, p: 0.1 }]),
    );
    const m = trendModel(
      trend({
        lines,
        sum: {
          points: [
            { t: 0, p: 1.01 },
            { t: H, p: 1 },
            { t: 3 * H, p: 0.99 },
          ],
          legs: 6,
          covered: 6,
          uncoveredPrice: 0,
          dropped: false,
        },
      }),
      3 * H + 600,
    );
    expect(m.lines.map((l) => l.color)).toEqual([
      "var(--ww-series-1)",
      "var(--ww-series-2)",
      "var(--ww-series-3)",
      "var(--ww-series-4)",
      "var(--ww-series-other)",
      "var(--ww-series-other)",
    ]);
    expect(lineColor(3)).toBe("var(--ww-series-4)");
    expect(m.slots.map((s) => s.partial)).toEqual([false, false, false, true]);
    expect(m.sum).toEqual([
      { t: 0, v: 101 },
      { t: H, v: 100 },
      null,
      { t: 3 * H, v: 99 },
    ]);
    expect(m.any).toBe(true);
  });

  it("加总没画、一条线都没有读数", () => {
    const m = trendModel(
      trend({
        lines: [line(1, [])],
        sum: {
          points: [],
          legs: 3,
          covered: 1,
          uncoveredPrice: 0.2,
          dropped: true,
        },
      }),
      0,
    );
    expect(m.sum).toBeNull();
    expect(m.any).toBe(false);
  });
});
