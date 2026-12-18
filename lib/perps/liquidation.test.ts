import { describe, expect, it } from "vitest";
import {
  buildLiqMap,
  estimateLiquidation,
  LIQ_BINS_EACH_SIDE,
  liquidationPrice,
  maxLeverageFor,
  parseRiskTiers,
  type LiqPosition,
} from "./liquidation";

// 永续估算清算价和清算地图（Y9 / T31）。

describe("maxLeverageFor", () => {
  const tiers = parseRiskTiers(
    JSON.stringify([
      { lowerBound: 1_000_000, maxLeverage: 10 },
      { lowerBound: 0, maxLeverage: 50 },
      { lowerBound: 5_000_000, maxLeverage: 5 },
    ]),
  );
  it("takes the highest tier whose lower bound the notional reaches", () => {
    expect(maxLeverageFor(200_000, tiers, 40)).toEqual({
      maxLeverage: 50,
      source: "tier",
    });
    expect(maxLeverageFor(1_000_000, tiers, 40).maxLeverage).toBe(10);
    expect(maxLeverageFor(9_000_000, tiers, 40).maxLeverage).toBe(5);
  });
  it("falls back to the instrument's maximum, then to 20×", () => {
    expect(maxLeverageFor(200_000, [], 40)).toEqual({
      maxLeverage: 40,
      source: "instrument",
    });
    expect(maxLeverageFor(200_000, [], null)).toEqual({
      maxLeverage: 20,
      source: "default",
    });
    // 分档最低一档都够不着（下沿不是 0）时也退回品种的最高杠杆。
    expect(
      maxLeverageFor(10, [{ lowerBound: 100, maxLeverage: 25 }], null)
        .maxLeverage,
    ).toBe(20);
    expect(parseRiskTiers("not json")).toEqual([]);
    expect(parseRiskTiers(null)).toEqual([]);
  });
});

describe("liquidationPrice", () => {
  it("long: entry × (1 − 1/lev + 0.5/maxLev)", () => {
    // 10 倍，最高 20 倍 → 维持保证金率 2.5%。
    expect(liquidationPrice("long", 100, 10, 20)).toBeCloseTo(92.5, 10);
  });
  it("short: entry × (1 + 1/lev − 0.5/maxLev)", () => {
    expect(liquidationPrice("short", 100, 10, 20)).toBeCloseTo(107.5, 10);
  });
  it("uses 20× when the maximum leverage cannot be read", () => {
    const inst = { maxLeverage: null, riskTiers: [] };
    expect(
      estimateLiquidation(
        { side: "long", entryPrice: 100, notional: 1e6, leverage: 5 },
        inst,
      ),
    ).toBeCloseTo(100 * (1 - 0.2 + 0.025), 10);
  });
  it("is null without leverage or entry, and never zero or negative", () => {
    expect(liquidationPrice("long", 100, null, 20)).toBeNull();
    expect(liquidationPrice("long", null, 10, 20)).toBeNull();
    expect(liquidationPrice("long", 100, 0.5, 20)).toBeNull();
  });
});

describe("buildLiqMap", () => {
  const inst = { maxLeverage: 20, riskTiers: [] };
  const pos = (
    account: string,
    side: "long" | "short",
    leverage: number | null,
    notional: number,
    entryPrice: number | null = 100,
  ): LiqPosition => ({
    account,
    side,
    size: 1,
    entryPrice,
    notional,
    leverage,
  });
  it("bins by 0.5% around the mark, splits long and short, and counts what it leaves out", () => {
    const m = buildLiqMap(
      [
        pos("0xa", "long", 10, 1_000_000), // 92.5 → −7.5%
        pos("0xb", "short", 10, 500_000), // 107.5 → +7.5%
        pos("0xc", "long", 25, 300_000), // 96 + 2.5 = 98.5 → −1.5%
        pos("0xd", "long", null, 9_000_000),
        pos("0xe", "short", 2, 50_000), // 147.5 → outside
        pos("0xf", "long", 10, 10, null),
      ],
      inst,
      100,
    )!;
    expect(m.bins).toHaveLength(LIQ_BINS_EACH_SIDE * 2);
    expect(m.bins[0].lo).toBeCloseTo(-0.15, 10);
    const binOf = (d: number) =>
      m.bins.find((b) => b.lo <= d + 1e-9 && d + 1e-9 < b.hi)!;
    expect(binOf(-0.075).longUsd).toBe(1_000_000);
    expect(binOf(0.075).shortUsd).toBe(500_000);
    expect(binOf(-0.015).longUsd).toBe(300_000);
    expect(m).toMatchObject({
      counted: 3,
      countedUsd: 1_800_000,
      noLeverage: 1,
      noEntry: 1,
      outside: 1,
      outsideUsd: 50_000,
      maxLevSource: "instrument",
    });
    expect(m.near.map((r) => r.account)).toEqual(["0xc"]);
    expect(m.near[0].distance).toBeCloseTo(-0.015, 10);
  });
  it("lists at most 20 near positions, largest first, and needs a mark", () => {
    const many = Array.from({ length: 25 }, (_, i) =>
      pos(`0x${i}`, "long", 30, 1000 + i),
    );
    const m = buildLiqMap(many, inst, 100)!;
    expect(m.near).toHaveLength(20);
    expect(m.near[0].account).toBe("0x24");
    expect(buildLiqMap(many, inst, null)).toBeNull();
  });
});
