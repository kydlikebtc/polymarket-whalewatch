import { describe, it, expect } from "vitest";
import type {
  Detector,
  DetectorCtx,
  FollowCandidate,
  StrategyParams,
} from "./followCandidate";
import type { SmartTag } from "./smartWallets";
import {
  detectConfluenceCandidates,
  makeConfluenceDetector,
  type ConfluenceRef,
} from "./sourceConfluence";
import type { Trade } from "./types";

const NOW = 20_000;
const trade = (o: Partial<Trade>): Trade => ({
  proxyWallet: "w1",
  side: "BUY",
  asset: "tok",
  conditionId: "c1",
  size: 100,
  price: 0.6,
  timestamp: NOW - 600,
  title: "T",
  slug: "s",
  eventSlug: "e",
  outcome: "Yes",
  outcomeIndex: 0,
  transactionHash: "h",
  ...o,
});
const tag = (score: number): SmartTag => ({
  score,
  winRate: 0.6,
  netPnl: 1,
  isWhitelist: true,
});
const ctx = (o: Partial<DetectorCtx> = {}): DetectorCtx => ({
  smart: new Map([
    ["w1", tag(95)],
    ["w2", tag(80)],
  ]),
  nowSec: NOW,
  contested: [],
  earlyWinnerWallets: new Set(),
  prevTilt: new Map(),
  skillSmart: new Map(),
  walletAges: {},
  ...o,
});
const params = (o: Partial<StrategyParams> = {}): StrategyParams => ({
  id: 98,
  source: "confluence",
  sizeUsd: 500,
  exitRule: "settlement",
  maxEntryDeviationCents: 10,
  maxPrice: 0.95,
  freshSec: 900,
  minFamilies: 2,
  minDistinctWallets: 2,
  ...o,
});

describe("detectConfluenceCandidates(真实参考族,设计 §3.1)", () => {
  it("巨鲸 + 共识,两个不同钱包 → 成立;formationTs = 条件补齐时刻", () => {
    const trades = [
      // w1 单笔 $60k(巨鲸 ✓;评分 95 净买 $60k → 高分独狼也 ✓,但同一钱包)
      trade({
        proxyWallet: "w1",
        transactionHash: "h1",
        size: 100000,
        timestamp: NOW - 700,
      }),
      // w2 $6k → 与 w1 凑成 ≥2 钱包、每钱包 ≥$5k 的共识
      trade({
        proxyWallet: "w2",
        transactionHash: "h2",
        size: 10000,
        timestamp: NOW - 500,
      }),
    ];
    const out = detectConfluenceCandidates(trades, params(), ctx());
    expect(out).toHaveLength(1);
    expect(out[0].sourceKind).toBe("confluence");
    expect(out[0].walletCount).toBe(2);
    // 巨鲸与高分独狼都只含 w1(不同钱包数 1,不够);共识到位(w2 跨线)才补齐。
    // 若共识族的 formationTs 语义与此不同,以 sourceConsensus 的实际输出为准改这条断言。
    expect(out[0].formationTs).toBe(NOW - 500);
  });

  it("同一钱包触发巨鲸 + 高分独狼 → 只有 1 个不同钱包 → 不成立", () => {
    const trades = [trade({ proxyWallet: "w1", size: 100000 })];
    expect(detectConfluenceCandidates(trades, params(), ctx())).toEqual([]);
  });

  it("只有一个族命中 → 不成立", () => {
    const trades = [
      trade({ proxyWallet: "w1", transactionHash: "h1", size: 10000 }), // $6k:不够巨鲸/独狼
      trade({ proxyWallet: "w2", transactionHash: "h2", size: 10000 }),
    ];
    expect(detectConfluenceCandidates(trades, params(), ctx())).toEqual([]);
  });

  it("补齐时刻早于共振自身的新鲜度窗口 → 不补开", () => {
    const trades = [
      trade({
        proxyWallet: "w1",
        transactionHash: "h1",
        size: 100000,
        timestamp: NOW - 3000,
      }),
      trade({
        proxyWallet: "w2",
        transactionHash: "h2",
        size: 10000,
        timestamp: NOW - 2000,
      }),
    ];
    expect(detectConfluenceCandidates(trades, params(), ctx())).toEqual([]);
  });
});

describe("makeConfluenceDetector(注入参考族)", () => {
  const cand = (o: Partial<FollowCandidate>): FollowCandidate => ({
    conditionId: "c1",
    outcome: "Yes",
    outcomeIndex: 0,
    asset: "tok",
    title: "T",
    slug: "s",
    eventSlug: "e",
    formationTs: NOW - 100,
    referencePrice: 0.6,
    sourceKind: "heavy",
    walletCount: 1,
    totalNetUsd: 1000,
    wallets: [{ wallet: "a", netUsd: 1000, score: 80 }],
    ...o,
  });
  const ref = (
    kind: ConfluenceRef["kind"],
    detect: Detector,
  ): ConfluenceRef => ({ kind, detect, params: {} });
  const fixed =
    (c: FollowCandidate): Detector =>
    () => [c];

  it("子检测抛错只算该族未命中,其余照常计票", () => {
    const boom: Detector = () => {
      throw new Error("boom");
    };
    const det = makeConfluenceDetector([
      ref("lopsided", boom),
      ref("heavy", fixed(cand({ formationTs: NOW - 300 }))),
      ref(
        "consensus",
        fixed(
          cand({
            sourceKind: "consensus",
            formationTs: NOW - 200,
            wallets: [{ wallet: "b", netUsd: 900, score: 70 }],
          }),
        ),
      ),
    ]);
    const out = det([], params(), ctx());
    expect(out).toHaveLength(1);
    expect(out[0].formationTs).toBe(NOW - 200);
    expect(out[0].wallets?.map((w) => w.wallet).sort()).toEqual(["a", "b"]);
  });

  it("钱包并集按地址去重、netUsd 取各族最大值", () => {
    const det = makeConfluenceDetector([
      ref(
        "heavy",
        fixed(cand({ wallets: [{ wallet: "A", netUsd: 100, score: 80 }] })),
      ),
      ref(
        "consensus",
        fixed(
          cand({
            wallets: [
              { wallet: "a", netUsd: 300, score: 80 },
              { wallet: "b", netUsd: 50, score: 60 },
            ],
          }),
        ),
      ),
    ]);
    const [c] = det([], params(), ctx());
    expect(c.walletCount).toBe(2);
    expect(c.totalNetUsd).toBe(350);
  });

  // 钉住 fix round 1 的裁决语义:resolved 的 formationTs 恒为 ctx.nowSec(见
  // lib/sourceResolved.ts),补齐时刻却仍然诚实 —— 它只在自己新增的钱包让
  // 并集首次凑够 minDistinctWallets 时才会成为 completing(本轮真实发生的
  // 补齐),不会把一个早就已经用其它族凑够两项条件的旧共振偷偷续成新鲜。
  it("由分歧解除在本轮补齐 → 成立,formationTs = 本轮", () => {
    const det = makeConfluenceDetector([
      ref(
        "heavy",
        fixed(
          cand({
            formationTs: NOW - 7200,
            wallets: [{ wallet: "a", netUsd: 1000, score: 80 }],
          }),
        ),
      ),
      // 与 heavy 同一个钱包 "a":2 个族命中,但并集仍只有 1 个不同钱包,不够。
      ref(
        "lone_wolf",
        fixed(
          cand({
            sourceKind: "lone_wolf",
            formationTs: NOW - 7200,
            wallets: [{ wallet: "a", netUsd: 1000, score: 80 }],
          }),
        ),
      ),
      // resolved 本轮(formationTs = NOW)带来新钱包 "b" → 并集首次凑够 2 个
      // 不同钱包,是它把共振真正补齐的。
      ref(
        "resolved",
        fixed(
          cand({
            sourceKind: "resolved",
            formationTs: NOW,
            wallets: [{ wallet: "b", netUsd: 500, score: 60 }],
          }),
        ),
      ),
    ]);
    const out = det([], params(), ctx());
    expect(out).toHaveLength(1);
    expect(out[0].formationTs).toBe(NOW);
    expect(out[0].walletCount).toBe(2);
  });

  it("更早已补齐的共振不被后来的分歧解除改写 → 过期不开", () => {
    const det = makeConfluenceDetector([
      ref(
        "heavy",
        fixed(
          cand({
            formationTs: NOW - 7200,
            wallets: [{ wallet: "a", netUsd: 1000, score: 80 }],
          }),
        ),
      ),
      // consensus 在 NOW-7000 就已经带来第二个不同钱包 "b" → 共振在这一刻
      // (i=1)就已经锁定 completing,距 NOW 达 7000s,远超 freshSec=900。
      ref(
        "consensus",
        fixed(
          cand({
            sourceKind: "consensus",
            formationTs: NOW - 7000,
            wallets: [
              { wallet: "a", netUsd: 1000, score: 80 },
              { wallet: "b", netUsd: 500, score: 60 },
            ],
          }),
        ),
      ),
      // resolved 本轮(formationTs = NOW)带来第三个钱包 "c";它到达得比
      // completing 晚,并集继续合并但不会把已经锁定的成立时刻推迟到 NOW。
      ref(
        "resolved",
        fixed(
          cand({
            sourceKind: "resolved",
            formationTs: NOW,
            wallets: [{ wallet: "c", netUsd: 700, score: 50 }],
          }),
        ),
      ),
    ]);
    expect(det([], params(), ctx())).toEqual([]);
  });
});
