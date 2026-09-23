import { describe, it, expect } from "vitest";
import { detectCohorts, DEFAULT_COHORT } from "./cohortBirth";
import type { DetectorCtx, StrategyParams } from "./followCandidate";
import { detectCohortFollowCandidates } from "./sourceCohortFollow";
import type { Trade } from "./types";

const NOW = 100 * 86400;
const DAY = 86400;
const trade = (o: Partial<Trade>): Trade => ({
  proxyWallet: "n1",
  side: "BUY",
  asset: "tok",
  conditionId: "c1",
  size: 6000,
  price: 0.6,
  timestamp: NOW - 100,
  title: "T",
  slug: "s",
  eventSlug: "e",
  outcome: "Yes",
  outcomeIndex: 0,
  transactionHash: "h",
  ...o,
});
// 三个新钱包各净买 $3.6k 同向,合计 $10.8k;出生相差 ≤24h、年龄 ≤7 天。
const trades = [
  trade({ proxyWallet: "n1", transactionHash: "h1" }),
  trade({ proxyWallet: "n2", transactionHash: "h2" }),
  trade({ proxyWallet: "n3", transactionHash: "h3", timestamp: NOW - 50 }),
];
const ages = { n1: NOW - 2 * DAY, n2: NOW - 2.5 * DAY, n3: NOW - 3 * DAY };
const ctx = (o: Partial<DetectorCtx> = {}): DetectorCtx => ({
  smart: new Map(),
  nowSec: NOW,
  contested: [],
  earlyWinnerWallets: new Set(),
  prevTilt: new Map(),
  skillSmart: new Map(),
  walletAges: ages,
  ...o,
});
const params = (o: Partial<StrategyParams> = {}): StrategyParams => ({
  id: 99,
  source: "cohort_follow",
  sizeUsd: 500,
  exitRule: "settlement",
  maxEntryDeviationCents: 10,
  maxPrice: 0.95,
  freshSec: 900,
  ...DEFAULT_COHORT,
  ...o,
});

describe("detectCohortFollowCandidates(设计 §3.2)", () => {
  it("与同批出生告警同一个纯函数、逐条一致", () => {
    const groups = detectCohorts(trades, ages, DEFAULT_COHORT, NOW);
    expect(groups).toHaveLength(1);
    const [c] = detectCohortFollowCandidates(trades, params(), ctx());
    const g = groups[0];
    expect(c).toMatchObject({
      conditionId: g.conditionId,
      outcome: g.outcome,
      outcomeIndex: g.outcomeIndex,
      asset: g.asset,
      formationTs: g.lastTs,
      referencePrice: g.avgBuyPrice,
      sourceKind: "cohort_follow",
      walletCount: g.walletCount,
      totalNetUsd: g.totalNetUsd,
    });
    expect(c.wallets?.every((w) => w.score === null)).toBe(true);
  });

  it("年龄未缓存的钱包不计入 → 不够 3 个 → 无候选", () => {
    const { n3: _drop, ...partial } = ages;
    expect(
      detectCohortFollowCandidates(
        trades,
        params(),
        ctx({ walletAges: partial }),
      ),
    ).toEqual([]);
  });

  it("组的最后一笔早于新鲜度窗口 → 跳过", () => {
    expect(
      detectCohortFollowCandidates(trades, params({ freshSec: 10 }), ctx()),
    ).toEqual([]);
  });

  it("门槛来自参数(minTotalUsd 抬高到 $20k → 无候选)", () => {
    expect(
      detectCohortFollowCandidates(
        trades,
        params({ minTotalUsd: 20000 }),
        ctx(),
      ),
    ).toEqual([]);
  });
});
