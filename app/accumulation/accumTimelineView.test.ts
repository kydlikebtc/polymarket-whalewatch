import { describe, expect, it } from "vitest";
import {
  accumAxis,
  accumStatusColor,
  ACCUM_SIZE_REF_USD,
  dayTicks,
} from "./accumTimelineView";

describe("accumAxis", () => {
  it("ticks are the four tiers and the top reaches twice the highest", () => {
    const a = accumAxis(60_000);
    expect(a.ticks).toEqual([25_000, 50_000, 100_000, 250_000, 500_000]);
    expect(a.max).toBe(500_000);
    expect(a.min).toBeLessThan(25_000);
  });

  it("follows a bigger exposure and adds 1/2.5/5 ticks above the tiers", () => {
    const a = accumAxis(2_000_000);
    expect(a.max).toBe(3_000_000);
    expect(a.ticks).toEqual([
      25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 2_500_000,
    ]);
  });

  it("an empty batch still draws the tier lines", () => {
    expect(accumAxis(0).ticks.slice(0, 4)).toEqual([
      25_000, 50_000, 100_000, 250_000,
    ]);
  });
});

describe("accumStatusColor", () => {
  it("identity colours by pool status, grey for none", () => {
    expect(accumStatusColor("whitelist")).toBe("var(--ww-series-1)");
    expect(accumStatusColor("pool")).toBe("var(--ww-series-2)");
    expect(accumStatusColor("candidate")).toBe("var(--ww-series-3)");
    expect(accumStatusColor("none")).toBe("var(--ww-series-other)");
  });

  it("the biggest bubble is the top tier", () => {
    expect(ACCUM_SIZE_REF_USD).toBe(250_000);
  });
});

describe("dayTicks", () => {
  it("every UTC midnight inside the range", () => {
    const from = Date.parse("2026-11-07T09:30:00Z") / 1000;
    const to = Date.parse("2026-11-10T00:00:00Z") / 1000;
    expect(
      dayTicks(from, to).map((s) => new Date(s * 1000).toISOString()),
    ).toEqual([
      "2026-11-08T00:00:00.000Z",
      "2026-11-09T00:00:00.000Z",
      "2026-11-10T00:00:00.000Z",
    ]);
  });
});
