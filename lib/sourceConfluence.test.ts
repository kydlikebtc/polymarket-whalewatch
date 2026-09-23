import { afterEach, describe, it, expect, vi } from "vitest";
import type {
  Detector,
  DetectorCtx,
  FollowCandidate,
  MarketTiltSnapshot,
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
// 上轮分歧快照(c1:主导 Yes、少数 No)。分歧解除族在共振里的到场时刻就是它的 ts。
const tilt = (ts: number): Map<string, MarketTiltSnapshot> =>
  new Map([
    [
      "c1",
      {
        conditionId: "c1",
        leadOutcome: "Yes",
        minorOutcome: "No",
        minorNetUsd: 5000,
        tiltPct: 0.8,
        ts,
      },
    ],
  ]);
// console.log 捕获:新鲜度闸门 / 构成日志 / 不计票留痕都只落日志,断言要读它。
const captureLogs = () => {
  const spy = vi.spyOn(console, "log").mockImplementation(() => {});
  return () => spy.mock.calls.map((a) => String(a[0]));
};
afterEach(() => {
  vi.restoreAllMocks();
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

  it("成立时每个共振留一行构成日志:各族到场时刻、补齐族、补齐时刻(设计 §9.4)", () => {
    const logs = captureLogs();
    const trades = [
      trade({
        proxyWallet: "w1",
        transactionHash: "h1",
        size: 100000,
        timestamp: NOW - 700,
      }),
      trade({
        proxyWallet: "w2",
        transactionHash: "h2",
        size: 10000,
        timestamp: NOW - 500,
      }),
    ];
    expect(detectConfluenceCandidates(trades, params(), ctx())).toHaveLength(1);
    const line = logs().find((l) => l.includes("共振成立"));
    expect(line).toBeDefined();
    // 巨鲸与高分独狼都在 NOW-700 到场(同一钱包 w1),共识在 NOW-500 补齐。
    expect(line).toContain("c1/Yes");
    expect(line).toContain(`heavy@${NOW - 700}`);
    expect(line).toContain(`lone_wolf@${NOW - 700}`);
    expect(line).toContain(`consensus@${NOW - 500}`);
    expect(line).toContain(`补齐族 consensus@${NOW - 500}`);
  });
});

describe("各族到场时刻取下界(2026-09-24 复审修正,设计 §3.1 实施修正)", () => {
  // 全部用真实参考族跑:巨鲸的 earliestArrival、分歧解除读 ctx.prevTilt、
  // 同批读组员首笔买入,这三处改写都是共振内部的接线,注入假 detector 测不到。
  const staleSkipped = (lines: string[]) =>
    lines.some((l) => l.includes("新鲜度闸门:跳过 1 个"));

  it("复审复现①:巨鲸族按最早一笔达标成交到场 —— T−2.5h 已成立的共振,不因 T−5min 的加码被续成新鲜", () => {
    const logs = captureLogs();
    // 两个钱包都 80 分:不触发高分独狼(参考门槛 ≥90),只剩巨鲸 + 共识两族。
    const smart = new Map([
      ["w1", tag(80)],
      ["w2", tag(80)],
    ]);
    const trades = [
      // w1 T−3h 单笔 $60k:巨鲸族这一刻就已成立。
      trade({
        proxyWallet: "w1",
        transactionHash: "h1",
        size: 100000,
        timestamp: NOW - 10800,
      }),
      // w2 T−2.5h $6k:与 w1 凑成共识 → 共振(巨鲸 + 共识、2 个钱包)在 T−2.5h 成立。
      trade({
        proxyWallet: "w2",
        transactionHash: "h2",
        size: 10000,
        timestamp: NOW - 9000,
      }),
      // w1 T−5min 再加 $80k:金额最大,巨鲸 detector 缺省折叠取的是这一笔。
      trade({
        proxyWallet: "w1",
        transactionHash: "h3",
        size: 133334,
        timestamp: NOW - 300,
      }),
    ];
    expect(
      detectConfluenceCandidates(trades, params(), ctx({ smart })),
    ).toEqual([]);
    expect(staleSkipped(logs())).toBe(true);
  });

  // 分歧解除 detector 看到的真实形态:a、b 买 Yes 凑成共识;少数边 No 的 c
  // 在窗口内零买入、只有卖出 = 认输。
  const resolvedSmart = new Map([
    ["a", tag(80)],
    ["b", tag(80)],
    ["c", tag(80)],
  ]);
  const resolvedTrades = [
    trade({
      proxyWallet: "a",
      transactionHash: "ha",
      size: 10000,
      timestamp: NOW - 7100,
    }),
    trade({
      proxyWallet: "b",
      transactionHash: "hb",
      size: 10000,
      timestamp: NOW - 7000,
    }),
    trade({
      proxyWallet: "c",
      transactionHash: "hc",
      side: "SELL",
      outcome: "No",
      outcomeIndex: 1,
      asset: "tok-no",
      size: 10000,
      price: 0.3,
      timestamp: NOW - 600,
    }),
  ];

  it("复审复现②:分歧解除按上轮分歧快照到场 —— 早已凑够两个钱包的共识,不会因「本轮看到解除」被续成新鲜", () => {
    const logs = captureLogs();
    expect(
      detectConfluenceCandidates(
        resolvedTrades,
        params(),
        ctx({ smart: resolvedSmart, prevTilt: tilt(NOW - 7200) }),
      ),
    ).toEqual([]);
    expect(staleSkipped(logs())).toBe(true);
  });

  it("分歧解除带来的是缺的那个族(不带新钱包)、且上轮快照就在刚才 → 照常成立,formationTs = 快照时刻", () => {
    const out = detectConfluenceCandidates(
      resolvedTrades,
      params(),
      ctx({ smart: resolvedSmart, prevTilt: tilt(NOW - 300) }),
    );
    expect(out).toHaveLength(1);
    expect(out[0].formationTs).toBe(NOW - 300);
    expect(out[0].outcome).toBe("Yes");
    expect(out[0].walletCount).toBe(2);
  });

  // 同批新钱包:3 个 2 天前前后脚出生的新钱包(年龄缓存键是小写,与
  // runFollowCycle 预取口径一致);成交里的地址故意大小写混写。
  const born = NOW - 2 * 86400;
  const walletAges = {
    "0xaa01": born,
    "0xbb02": born + 3600,
    "0xcc03": born + 7200,
  };
  const cohortTrades = (thirdFirstBuyTs: number, extra: Trade[] = []) => [
    trade({
      proxyWallet: "0xAA01",
      transactionHash: "x1",
      size: 6000,
      timestamp: NOW - 10000,
    }),
    trade({
      proxyWallet: "0xBb02",
      transactionHash: "y1",
      size: 6000,
      timestamp: NOW - 9900,
    }),
    trade({
      proxyWallet: "0xCC03",
      transactionHash: "z1",
      size: 6000,
      timestamp: thirdFirstBuyTs,
    }),
    // 巨鲸族:w1 T−9500 单笔 $60k(第二个族、第 4 个不同钱包)。
    trade({
      proxyWallet: "w1",
      transactionHash: "w",
      size: 100000,
      timestamp: NOW - 9500,
    }),
    ...extra,
  ];
  const cohortCtx = () =>
    ctx({ smart: new Map([["w1", tag(80)]]), walletAges });

  it("同批族按第 m 个组员的首笔买入到场 —— 组员首笔都在 2.7h 前、最后一笔是刚才的小额卖出 → 过期不开", () => {
    const logs = captureLogs();
    const trades = cohortTrades(NOW - 9800, [
      // 组员最后一笔:刚才的小额卖出(同批 detector 的 lastTs 会滑到这里)。
      trade({
        proxyWallet: "0xAA01",
        transactionHash: "x2",
        side: "SELL",
        size: 100,
        timestamp: NOW - 60,
      }),
    ]);
    expect(detectConfluenceCandidates(trades, params(), cohortCtx())).toEqual(
      [],
    );
    expect(staleSkipped(logs())).toBe(true);
  });

  it("第 3 个组员刚刚才首次买入 → 共振此刻才补齐,照常成立(组员地址大小写混写也认得)", () => {
    const out = detectConfluenceCandidates(
      cohortTrades(NOW - 300),
      params(),
      cohortCtx(),
    );
    expect(out).toHaveLength(1);
    expect(out[0].formationTs).toBe(NOW - 300);
    // w1 + 三个组员
    expect(out[0].walletCount).toBe(4);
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

  // 钉住 2026-09-24 复审修正后的语义(推翻 fix round 1 的「resolved 只在带来
  // 缺的钱包时才补齐」—— 它带来缺的族时同样会补齐,见下一条):resolved 的
  // detector formationTs 恒为 ctx.nowSec(lib/sourceResolved.ts),在 6h 窗口里
  // 每轮都会"重新到场"。共振里它的到场时刻一律改用上轮分歧快照的 ts
  // (ctx.prevTilt)—— 认输不可能早于那次快照被观察到,是下界;detector 给的
  // formationTs 不再被读。按 kind 改写,所以注入的假 detector 同样受约束。
  it("分歧解除带来缺的钱包而补齐 → 成立,formationTs = 上轮快照时刻(不是本轮)", () => {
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
      // resolved 带来新钱包 "b" → 并集首次凑够 2 个不同钱包,是它把共振补齐
      // 的。detector 给的 formationTs 是 NOW,到场时刻却按上轮快照(NOW-300)。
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
    const out = det([], params(), ctx({ prevTilt: tilt(NOW - 300) }));
    expect(out).toHaveLength(1);
    expect(out[0].formationTs).toBe(NOW - 300);
    expect(out[0].walletCount).toBe(2);
  });

  // 复审复现②(注入版):consensus 早在 NOW-7000 就凑够两个钱包、只差第二个
  // 族;resolved 不带任何新钱包,只带来缺的那个族。旧实现按 resolved 的
  // formationTs=NOW 把它当补齐 → 一个两小时前的组合被当成新鲜共振开仓。
  const consensusAB = ref(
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
  );
  const resolvedAB = ref(
    "resolved",
    fixed(
      cand({
        sourceKind: "resolved",
        formationTs: NOW,
        wallets: [
          { wallet: "a", netUsd: 1000, score: 80 },
          { wallet: "b", netUsd: 500, score: 60 },
        ],
      }),
    ),
  );

  it("分歧解除只带来缺的族:上轮快照在 2 小时前 → 共振到场下界也在 2 小时前 → 过期不开", () => {
    const det = makeConfluenceDetector([consensusAB, resolvedAB]);
    expect(det([], params(), ctx({ prevTilt: tilt(NOW - 7200) }))).toEqual([]);
  });

  it("分歧解除只带来缺的族:上轮快照就在刚才 → 由它补齐,成立", () => {
    const det = makeConfluenceDetector([consensusAB, resolvedAB]);
    const out = det([], params(), ctx({ prevTilt: tilt(NOW - 300) }));
    expect(out).toHaveLength(1);
    expect(out[0].formationTs).toBe(NOW - 300);
    expect(out[0].walletCount).toBe(2);
  });

  it("缺上轮分歧快照 → 该 resolved 候选不计票(fail-closed),并留痕", () => {
    const logs = captureLogs();
    const det = makeConfluenceDetector([
      ref(
        "heavy",
        fixed(
          cand({
            formationTs: NOW - 100,
            wallets: [{ wallet: "a", netUsd: 1000, score: 80 }],
          }),
        ),
      ),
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
    // ctx() 默认 prevTilt 为空表:到场下界无从确定,不能拿 NOW 顶替。
    expect(det([], params(), ctx())).toEqual([]);
    expect(
      logs().some((l) => l.includes("不计票") && l.includes("resolved 1 个")),
    ).toBe(true);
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
      // resolved(上轮快照 NOW-600 → 到场 NOW-600)带来第三个钱包 "c";它
      // 到达得比 completing 晚,并集继续合并但不会把已经锁定的成立时刻推迟。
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
    expect(det([], params(), ctx({ prevTilt: tilt(NOW - 600) }))).toEqual([]);
  });
});
