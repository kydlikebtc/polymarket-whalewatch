import { describe, expect, it } from "vitest";
import type {
  CohortStats,
  FreshLongshotReport,
} from "../../lib/freshLongshots";
import { cohortCells, longshotHeadline, weeklyText } from "./freshLongshotView";

const empty: CohortStats = {
  bets: 0,
  markets: 0,
  wallets: 0,
  usd: 0,
  jumpRead: 0,
  jumped: 0,
  jumpRate: null,
  jumpInterval: null,
  jumpMarkets: 0,
  resolved: 0,
  won: 0,
  winRate: null,
  winInterval: null,
  winMarkets: 0,
  avgEntryResolved: null,
  edge: null,
  enough: false,
};

const base: FreshLongshotReport = {
  since: 0,
  days: 90,
  rules: {
    maxPrice: 0.2,
    freshAgeDays: 7,
    shortMaxMarkets: 5,
    jumpMin: 0.15,
    minMarkets: 20,
  },
  cohorts: { fresh: empty, seasoned: empty, unknown: empty },
  freshShare: null,
  weekly: [
    { weekStart: 1_796_947_200, bets: 4 },
    { weekStart: 1_797_552_000, bets: 1 },
  ],
  examples: [],
};

describe("freshLongshotView", () => {
  it("一组一行的格子", () => {
    expect(cohortCells(empty)).toEqual({
      bets: { main: "0 笔", sub: "0 个市场 · 0 个钱包" },
      jump: { main: "—", sub: "" },
      win: { main: "—", sub: "" },
      entry: "—",
      edge: "—",
    });
    expect(
      cohortCells({
        ...empty,
        bets: 40,
        markets: 25,
        wallets: 31,
        jumpRead: 30,
        jumped: 6,
        jumpRate: 0.2,
        jumpInterval: { lo: 0.08, hi: 0.4 },
        resolved: 20,
        won: 5,
        winRate: 0.25,
        winInterval: { lo: 0.1, hi: 0.5 },
        avgEntryResolved: 0.112,
        edge: 0.138,
      }),
    ).toEqual({
      bets: { main: "40 笔", sub: "25 个市场 · 31 个钱包" },
      jump: { main: "20%", sub: "6 / 30（8%–40%）" },
      win: { main: "25%", sub: "5 / 20（10%–50%）" },
      entry: "11.2¢",
      edge: "+13.8 个百分点",
    });
  });

  it("卡顶那一句:没有、样本不足、够了", () => {
    expect(longshotHeadline(base)).toBe(
      "最近 90 天没有成交价 ≤ 20¢ 的大额、聪明钱买入。",
    );
    const some = {
      ...base,
      freshShare: 0.1,
      cohorts: {
        fresh: { ...empty, bets: 10, markets: 8 },
        seasoned: { ...empty, bets: 90, jumpRate: 0.05, edge: -0.02 },
        unknown: empty,
      },
    };
    expect(longshotHeadline(some)).toBe(
      "最近 90 天成交价 ≤ 20¢ 的大额、聪明钱买入 100 笔，其中新钱包或短历史 10 笔（10%）。新钱包或短历史押过的市场还不到 20 个，跳价率和押中率先只看个数，别下结论。",
    );
    const enough = {
      ...some,
      cohorts: {
        ...some.cohorts,
        fresh: {
          ...some.cohorts.fresh,
          enough: true,
          jumpRate: 0.18,
          winRate: 0.2,
          edge: 0.07,
        },
      },
    };
    expect(longshotHeadline(enough)).toBe(
      "最近 90 天成交价 ≤ 20¢ 的大额、聪明钱买入 100 笔，其中新钱包或短历史 10 笔（10%）。跳价率 18%（老钱包 5%）；押中率 20%，比成交均价给的胜率高 7.0 个百分点（老钱包 −2.0）。区间按市场聚簇，看区间再看点估计。",
    );
  });

  it("每周几笔", () => {
    expect(weeklyText(base)).toBe("12-11 4 · 12-18 1");
  });
});
