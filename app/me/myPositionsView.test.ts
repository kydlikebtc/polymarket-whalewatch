import { describe, expect, it } from "vitest";
import type { PositionCheck } from "../../lib/myPositions";
import {
  costCell,
  endsCell,
  flowCell,
  holdCell,
  mySideCell,
  riskCell,
  smartCell,
  walletError,
} from "./myPositionsView";

// 个人页「我的持仓」每一格的文字(T15)。

const base: PositionCheck = {
  conditionId: "0xc",
  title: "Market",
  slug: "m",
  eventSlug: "e",
  outcome: "Yes",
  outcomeIndex: 0,
  size: 1234.4,
  avgPrice: 0.42,
  curPrice: 0.5,
  valueUsd: 617,
  cashPnl: 98,
  endDate: null,
  endsInSec: null,
  smart: null,
  whaleFlow: null,
  settleRisk: null,
};
const smart = (
  sides: [number, number],
  mySide: Partial<
    NonNullable<NonNullable<PositionCheck["smart"]>["mySide"]>
  > | null,
  stale = false,
): PositionCheck["smart"] => ({
  snapshotAt: 1,
  stale,
  sides: [
    { outcomeIndex: 0, outcome: "Yes", wallets: 2, valueUsd: sides[0] },
    { outcomeIndex: 1, outcome: "No", wallets: 1, valueUsd: sides[1] },
  ],
  valueShare0: null,
  walletShare0: null,
  hedged: 0,
  mySide: mySide
    ? {
        outcomeIndex: 0,
        snapshotAt: 1,
        stale: false,
        nowSize: 10,
        nowValueUsd: 5,
        prevSize: 20,
        prevValueUsd: 10,
        changePct: -0.5,
        ...mySide,
      }
    : null,
});

describe("my positions cells", () => {
  it("states readings and dashes missing ones", () => {
    expect(holdCell(base, "zh")).toBe("Yes 1,234 份 · 均价 42.0¢ · 现价 50.0¢");
    expect(holdCell(base, "en")).toBe("Yes 1,234 sh · avg 42.0¢ · now 50.0¢");
    for (const f of [smartCell, mySideCell, flowCell, riskCell, endsCell])
      expect(f(base, "zh")).toBe("—");
    expect(costCell(base, "zh")).toBe("没读（只读前 5 个）");
    expect(costCell({ ...base, holderCost: null }, "en")).toBe("—");
  });

  it("smart money sides, largest first, and the 24h change on your side", () => {
    expect(
      smartCell({ ...base, smart: smart([1_000, 25_000], null) }, "zh"),
    ).toBe("No $25K · Yes $1K");
    expect(smartCell({ ...base, smart: smart([0, 0], null) }, "en")).toBe(
      "None in the pool",
    );
    expect(
      smartCell({ ...base, smart: smart([5_000, 0], null, true) }, "zh"),
    ).toBe("Yes $5K（快照旧过 3 小时）");
    expect(mySideCell({ ...base, smart: smart([1, 1], {}) }, "zh")).toBe(
      "−50%（24 小时）",
    );
    expect(
      mySideCell({ ...base, smart: smart([1, 1], { changePct: 0.25 }) }, "en"),
    ).toBe("+25% (24h)");
    expect(
      mySideCell(
        { ...base, smart: smart([1, 1], { changePct: null, nowSize: 5 }) },
        "zh",
      ),
    ).toBe("24 小时内新进");
    expect(
      mySideCell(
        { ...base, smart: smart([1, 1], { changePct: null, nowSize: 0 }) },
        "en",
      ),
    ).toBe("None on your side");
  });

  it("flow toward your side, holder cost, risk and time left", () => {
    const flow = {
      minUsd: 10_000,
      hours: 168,
      toward0Usd: 0,
      toward1Usd: 0,
      netUsd: 0,
      fills: 3,
      myNetUsd: -42_000,
    };
    expect(flowCell({ ...base, whaleFlow: flow }, "zh")).toBe("−$42K · 3 笔");
    expect(
      flowCell(
        { ...base, whaleFlow: { ...flow, fills: 0, myNetUsd: 0 } },
        "en",
      ),
    ).toBe("No large fills");
    expect(
      costCell(
        {
          ...base,
          holderCost: { holders: 9, dearerShare: 0.746, capped: true },
        },
        "zh",
      ),
    ).toBe("前 100 名里 75% 的份额均价比你高");
    expect(
      costCell(
        {
          ...base,
          holderCost: { holders: 9, dearerShare: 0.2, capped: false },
        },
        "en",
      ),
    ).toBe("20% of shares cost more than yours");
    expect(
      riskCell({ ...base, settleRisk: { tier: "high", score: 5 } }, "zh"),
    ).toBe("高 · 5");
    expect(
      riskCell({ ...base, settleRisk: { tier: "mid", score: 2 } }, "en"),
    ).toBe("Medium · 2");
    expect(endsCell({ ...base, endsInSec: 90_000 }, "zh")).toBe("1 天 1 小时");
    expect(endsCell({ ...base, endsInSec: 3_900 }, "en")).toBe("1h 5m");
    expect(endsCell({ ...base, endsInSec: -5 }, "zh")).toBe(
      "已过结束时间，等结算",
    );
    expect(walletError("rate_limited", "en")).toContain("refresh in a minute");
    expect(walletError(null, "zh")).toBeNull();
  });
});
