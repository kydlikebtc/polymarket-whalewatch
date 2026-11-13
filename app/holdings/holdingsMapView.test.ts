import { describe, expect, it } from "vitest";
import { HEAT_MAX_PCT, HEAT_MIN_PCT } from "../home/overviewView";
import { mapTone, pctText, pnlPct, tileLabel } from "./holdingsMapView";

describe("pnlPct", () => {
  it("is unrealized over cost, and no reading without a cost", () => {
    expect(pnlPct({ costUsd: 20_000, unrealizedUsd: 5000 })).toBe(0.25);
    expect(pnlPct({ costUsd: 0, unrealizedUsd: 5000 })).toBeNull();
  });
});

describe("mapTone", () => {
  it("colours gains green and losses red up to ±50%, flat within 1%", () => {
    expect(mapTone(null)).toEqual({ tone: "none", pct: 0 });
    expect(mapTone(0.005)).toEqual({ tone: "flat", pct: 0 });
    expect(mapTone(0.5)).toEqual({ tone: "up", pct: HEAT_MAX_PCT });
    expect(mapTone(-2)).toEqual({ tone: "down", pct: HEAT_MAX_PCT });
    const small = mapTone(0.02);
    expect(small.tone).toBe("up");
    expect(small.pct).toBeGreaterThanOrEqual(HEAT_MIN_PCT);
    expect(small.pct).toBeLessThan(mapTone(0.2).pct);
  });
});

describe("pctText", () => {
  it("writes a signed whole percent", () => {
    expect(pctText(0.123)).toBe("+12%");
    expect(pctText(-0.08)).toBe("−8%");
    expect(pctText(0.001)).toBe("0%");
    expect(pctText(null)).toBe("—");
  });
});

describe("tileLabel", () => {
  it("shortens a long title and keeps the side", () => {
    expect(tileLabel("Texans vs. Rams", "Texans")).toBe(
      "Texans vs. Rams · Texans",
    );
    expect(tileLabel("A".repeat(40), "Yes", 10)).toBe(
      `${"A".repeat(9)}… · Yes`,
    );
    expect(tileLabel("Short", "")).toBe("Short");
  });
});
