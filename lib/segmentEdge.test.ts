import { describe, expect, it } from "vitest";
import type { DetectorCtx, StrategyParams } from "./followCandidate";
import {
  deriveSegments,
  detectSegmentCandidates,
  gradeRule,
  matchesRule,
  pickRules,
  ruleLabel,
  SEGMENT_RULES,
  standsAlone,
  upperTail,
  type SegmentRule,
  type SegmentSample,
} from "./segmentEdge";
import type { Trade } from "./types";

const NOW = 1_800_000_000;
const DAY = 86_400;

const rule = (over: Partial<SegmentRule> = {}): SegmentRule => ({
  category: null,
  lo: null,
  hi: null,
  phase: null,
  minUsd: 5_000,
  ...over,
});

let seq = 0;
const sample = (over: Partial<SegmentSample> = {}): SegmentSample => {
  const k = `m${seq++}`;
  return {
    ts: NOW - DAY,
    price: 0.75,
    usd: 6_000,
    won: true,
    category: "Sports",
    phase: "pregame",
    key: `${k}|Yes`,
    event: k,
    ...over,
  };
};

/** n 笔，赢的占 rate（按下标均匀铺开，不用随机数），时刻铺在 [from, to)。 */
function many(
  n: number,
  rate: number,
  from: number,
  to: number,
  over: Partial<SegmentSample> = {},
): SegmentSample[] {
  return Array.from({ length: n }, (_, i) =>
    sample({
      ts: Math.floor(from + ((to - from) * i) / n),
      won: Math.floor((i + 1) * rate) > Math.floor(i * rate),
      ...over,
    }),
  );
}

const MID = NOW - 15 * DAY;
const FROM = NOW - 50 * DAY;
const sorted = (s: SegmentSample[]) => [...s].sort((a, b) => a.ts - b.ts);

describe("gradeRule", () => {
  it("同一市场同一边只算第一笔符合规则的，时间段左闭右开", () => {
    const s = [
      sample({ ts: 100, key: "a|Yes", event: "a", price: 0.65 }), // 价格段外
      sample({ ts: 200, key: "a|Yes", event: "a", price: 0.72 }),
      sample({ ts: 300, key: "a|Yes", event: "a", price: 0.78 }), // 已经算过
      sample({ ts: 400, key: "b|No", event: "b", price: 0.7, won: false }),
      sample({ ts: 500, key: "c|No", event: "c", price: 0.7 }), // 时间段外
    ];
    const g = gradeRule(s, rule({ lo: 0.7, hi: 0.8 }), 100, 500);
    expect([g.n, g.events, g.wins]).toEqual([2, 2, 1]);
    expect(g.implied).toBeCloseTo(1.42);
    expect(g.edge).toBeCloseTo((1 - 1.42) / 2);
  });

  it("同一个事件里一起赢的几笔，按事件合并后没那么可信", () => {
    const apart = many(100, 0.9, 0, 1000);
    const together = apart.map((x, i) => ({ ...x, event: `e${i % 5}` }));
    const a = gradeRule(apart, rule(), 0, 1000);
    const b = gradeRule(together, rule(), 0, 1000);
    expect(a.edge).toBeCloseTo(b.edge);
    expect(b.z).toBeLessThan(a.z);
    expect(b.p).toBeGreaterThan(a.p);
  });

  it("没有样本：机会 100%，不会过线", () => {
    expect(gradeRule([], rule(), 0, 1)).toMatchObject({ n: 0, p: 1, edge: 0 });
  });
});

it("upperTail 对得上常用的几个值", () => {
  expect(upperTail(0)).toBeCloseTo(0.5, 5);
  expect(upperTail(1.6449)).toBeCloseTo(0.05, 4);
  expect(upperTail(-1.6449)).toBeCloseTo(0.95, 4);
  expect(upperTail(3)).toBeCloseTo(0.00135, 5);
});

describe("deriveSegments", () => {
  // 没有优势的底噪：政治和赛前体育各一批，价格都是 55¢。
  const noise = () =>
    [{ category: "Politics", phase: null }, {}].flatMap((o) => [
      ...many(300, 0.55, FROM, MID, { price: 0.55, ...o }),
      ...many(120, 0.55, MID, NOW, { price: 0.55, ...o }),
    ]);

  it("两段都成立的才通过", () => {
    const v = deriveSegments(
      sorted([
        ...noise(),
        ...many(200, 0.9, FROM, MID),
        ...many(80, 0.9, MID, NOW),
      ]),
      NOW,
    );
    expect(v.passed).toBeGreaterThan(0);
    const keys = v.rows.filter((r) => r.pass).map((r) => r.key);
    expect(keys).toContain("*|70-80|*|5000");
    expect(v.rows.every((r) => !r.pass || r.trainPass)).toBe(true);
    // 加上「体育」「赛前」圈的还是同一批，内容重复的规则只试一次。
    expect(keys).not.toContain("Sports|70-80|pregame|5000");
  });

  it("70–80¢ 是事先定下要验的：不和几百条一起排队，单独过 5%；别的段同样的成绩过不了", () => {
    // 多赢约 6 个百分点：单独看 p ≈ 2%，放进几十条里一起看就不够了。
    const crowd = ["A", "B", "C", "D", "E"].flatMap((category) =>
      [0.25, 0.35, 0.45, 0.55].flatMap((price) => [
        ...many(150, price, FROM, MID, { price, category, phase: null }),
        ...many(60, price, MID, NOW, { price, category, phase: null }),
      ]),
    );
    const at = (price: number) =>
      deriveSegments(
        sorted([
          ...crowd,
          ...many(220, price + 0.06, FROM, MID, { price, category: "S" }),
          ...many(100, price + 0.08, MID, NOW, { price, category: "S" }),
        ]),
        NOW,
        200,
      ).rows.filter((r) => r.pass);
    expect(at(0.75).map((r) => r.key)).toEqual(["*|70-80|*|5000"]);
    expect(at(0.65)).toEqual([]);
  });

  it("前 35 天好看、后 15 天不行的不通过", () => {
    const v = deriveSegments(
      sorted([
        ...noise(),
        ...many(200, 0.9, FROM, MID),
        ...many(80, 0.72, MID, NOW),
      ]),
      NOW,
    );
    expect(v.trainPassed).toBeGreaterThan(0);
    expect(v.passed).toBe(0);
  });

  it("后 15 天事件不够也不通过；前 35 天事件不够的根本不试", () => {
    const few = deriveSegments(
      sorted([...many(200, 0.9, FROM, MID), ...many(19, 1, MID, NOW)]),
      NOW,
    );
    expect(few.trainPassed).toBeGreaterThan(0);
    expect(few.passed).toBe(0);
    expect(deriveSegments(sorted(many(59, 1, FROM, MID)), NOW).tried).toBe(0);
  });

  it("价格就是概率的数据一条也过不了", () => {
    const flat = [0.25, 0.35, 0.45, 0.55, 0.65, 0.75].flatMap((p) => [
      ...many(150, p, FROM, MID, { price: p }),
      ...many(60, p, MID, NOW, { price: p }),
    ]);
    expect(deriveSegments(sorted(flat), NOW).trainPassed).toBe(0);
  });
});

describe("pickRules", () => {
  const picked = (samples: SegmentSample[], live: SegmentRule[] = []) => {
    const v = deriveSegments(samples, NOW, 200);
    return pickRules(
      v.rows.filter((r) => r.pass),
      live,
      samples,
    ).map((r) => r.key);
  };
  const flat = (o: Partial<SegmentSample>) => [
    ...many(200, 0.55, FROM, MID, { price: 0.55, ...o }),
    ...many(80, 0.55, MID, NOW, { price: 0.55, ...o }),
  ];
  const good = (o: Partial<SegmentSample>) => [
    ...many(200, 0.95, FROM, MID, o),
    ...many(80, 0.95, MID, NOW, o),
  ];

  it("「全部价格」只是沾了 70–80¢ 的光，不选；窄的已经被在用的规则盖住也不选", () => {
    const s = sorted([
      ...good({}),
      ...flat({}),
      ...flat({ category: "Politics", phase: null }),
    ]);
    const all = deriveSegments(s, NOW, 200).rows.filter((r) => r.pass);
    expect(all.map((r) => r.key)).toContain("*|*|*|5000");
    expect(picked(s)).toEqual(["*|70-80|*|5000"]);
    expect(picked(s, [rule({ lo: 0.7, hi: 0.8 })])).toEqual([]);
  });

  it("两段互不相干、各自站得住的都选；总数有上限，在用的也算", () => {
    const s = sorted(
      [
        ...good({ category: "A", phase: null, price: 0.55 }),
        ...good({ category: "B", phase: null, price: 0.35 }),
        ...flat({ category: "C", phase: null }),
        ...flat({ category: "C", phase: null, price: 0.35, won: undefined }),
      ].map((x) => ({ ...x, won: x.won ?? false })),
    );
    const keys = picked(s);
    expect(keys.length).toBeGreaterThanOrEqual(2);
    const full = Array.from({ length: SEGMENT_RULES.maxLive }, (_, i) =>
      rule({ category: `Z${i}` }),
    );
    expect(picked(s, full)).toEqual([]);
  });

  it("去掉已选的部分后，没有剩下样本的不算站得住", () => {
    const s = sorted(good({}));
    expect(standsAlone(s, rule(), [])).toBe(true);
    expect(standsAlone(s, rule(), [rule({ lo: 0.7, hi: 0.8 })])).toBe(false);
  });
});

describe("matchesRule 和规则名", () => {
  const point = { category: "Sports", price: 0.7, phase: null, usd: 5_000 };
  it("上界不含；不知道赛前赛中、不知道品类的只对得上不限的规则", () => {
    expect(matchesRule(rule({ lo: 0.7, hi: 0.8 }), point)).toBe(true);
    expect(matchesRule(rule({ lo: 0.6, hi: 0.7 }), point)).toBe(false);
    expect(matchesRule(rule({ phase: "inplay" }), point)).toBe(false);
    expect(
      matchesRule(rule({ category: "Sports" }), { ...point, category: null }),
    ).toBe(false);
    expect(matchesRule(rule({ minUsd: 20_000 }), point)).toBe(false);
    // 不限价格也不收近乎定局的两头。
    expect(matchesRule(rule(), { ...point, price: 0.97 })).toBe(false);
  });
  it("规则名说人话", () => {
    expect(
      ruleLabel(
        rule({ category: "Sports", lo: 0.7, hi: 0.8, phase: "pregame" }),
      ),
    ).toBe("Sports · 70–80¢ · 赛前 · 单笔 $5,000 以上");
  });
});

describe("detectSegmentCandidates", () => {
  const trade = (over: Partial<Trade> = {}): Trade =>
    ({
      proxyWallet: "0xAA",
      side: "BUY",
      asset: "tok",
      conditionId: "0xc",
      size: 10_000,
      price: 0.75,
      timestamp: NOW - 60,
      title: "T",
      slug: "s",
      eventSlug: "e",
      outcome: "Yes",
      outcomeIndex: 0,
      transactionHash: `0x${seq++}`,
      ...over,
    }) as Trade;
  const params = { id: 1, freshSec: 900 } as StrategyParams;
  const ctx = (rules: SegmentRule[], mm = false): DetectorCtx =>
    ({
      nowSec: NOW,
      smart: new Map([["0xaa", { isMarketMaker: mm, score: 70 }]]),
      segmentRules: rules,
    }) as unknown as DetectorCtx;
  const band = rule({ lo: 0.7, hi: 0.8 });

  it("没有在用的规则就没有候选", () => {
    expect(detectSegmentCandidates([trade()], params, ctx([]))).toEqual([]);
  });

  it("每个市场每一边取最早一笔符合的；做市商、卖出、太旧、价格段外、金额不够的不算", () => {
    const got = detectSegmentCandidates(
      [
        trade({ timestamp: NOW - 100, price: 0.78 }),
        trade({ timestamp: NOW - 300, price: 0.72 }),
        trade({ timestamp: NOW - 400, price: 0.65 }),
        trade({ timestamp: NOW - 500, price: 0.75, size: 1_000 }),
        trade({ timestamp: NOW - 1_000 }),
        trade({ conditionId: "0xd", side: "SELL" }),
        trade({ conditionId: "0xe", proxyWallet: "0xbb" }),
      ],
      params,
      ctx([band]),
    );
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({
      conditionId: "0xc",
      sourceKind: "segment",
      referencePrice: 0.72,
      formationTs: NOW - 300,
    });
    expect(
      detectSegmentCandidates([trade()], params, ctx([band], true)),
    ).toEqual([]);
  });
});
