import type { FollowCandidate, StrategyParams } from "./followCandidate";
import type { DetectorCtx } from "./followCandidate";
import { passFdr } from "./abilityTest";
import { dedupKey, notionalUsd } from "./trades";
import type { Trade } from "./types";

// 分段重推（R8，2026-12-24）：聪明钱买入在哪一段（品类 × 价格段 × 赛前赛中 × 单笔金额）真的比买入价
// 说的更常赢。纯函数：数据进、数据出，读库和落库在 lib/segmentPass.ts。
//
// 办法：最近 50 天，前 35 天找，后 15 天验。
//  - 一条规则的样本：每个市场的每一边，只算第一笔符合规则的买入（跟单也只跟一次）。
//  - 多赢多少 = 结算 − 买入价。同一个事件里的几笔常常一起赢一起输，所以按事件合并算波动，
//    再和「价格就是概率」时该有的波动比，取大的那个。
//  - 前 35 天同时试几百条规则，总有几条碰巧好看，所以按错误率 10% 控制（passFdr），而且平均每注
//    至少多赢 1 美分，不然连追价的成本都不够。70–80¢ 这一段是重推之前就定下要验的（校准页里最先看到
//    的），不和别的规则一起排队，自己单独过 5%。
//  - 后 15 天要照样成立：方向相同、平均多赢仍不少于 1 美分、靠运气的机会不超过 10%。

export const SEGMENT_RULES = {
  trainDays: 35,
  validDays: 15,
  trainMinEvents: 60,
  validMinEvents: 20,
  fdr: 0.1,
  /** 事先定下要验的那条，单独过这一关。 */
  pinnedP: 0.05,
  validP: 0.1,
  minEdge: 0.01,
  /** 同时在用的规则最多这么多条。 */
  maxLive: 6,
  /** 单笔不到这么多的买入不看。 */
  floorUsd: 5_000,
} as const;

/** 价格段（0–1，左闭右开）；两头样本少，段宽一些。 */
export const SEGMENT_BANDS: readonly { lo: number; hi: number }[] = [
  { lo: 0.05, hi: 0.2 },
  { lo: 0.2, hi: 0.3 },
  { lo: 0.3, hi: 0.4 },
  { lo: 0.4, hi: 0.5 },
  { lo: 0.5, hi: 0.6 },
  { lo: 0.6, hi: 0.7 },
  { lo: 0.7, hi: 0.8 },
  { lo: 0.8, hi: 0.95 },
];

export const SEGMENT_SIZES: readonly number[] = [5_000, 20_000, 50_000];

export type SegmentPhase = "pregame" | "inplay";

export interface SegmentRule {
  /** null = 不限。 */
  category: string | null;
  lo: number | null;
  hi: number | null;
  phase: SegmentPhase | null;
  minUsd: number;
}

export interface SegmentSample {
  ts: number;
  price: number;
  usd: number;
  won: boolean;
  category: string | null;
  phase: SegmentPhase | null;
  /** 市场 + 哪一边。 */
  key: string;
  /** 同一个事件的几笔合在一起算波动。 */
  event: string;
}

export interface SegmentStat {
  n: number;
  events: number;
  wins: number;
  implied: number;
  /** 平均每注多赢多少（0–1；0.02 = 2 美分）。 */
  edge: number;
  z: number;
  /** 价格就是概率时，碰巧这么好或更好的机会（单侧）。 */
  p: number;
}

/** 事先定下要验的一段：70–80¢，全部品类。 */
export const PINNED_RULE: SegmentRule = {
  category: null,
  lo: 0.7,
  hi: 0.8,
  phase: null,
  minUsd: SEGMENT_RULES.floorUsd,
};

export const ruleKey = (r: SegmentRule): string =>
  [
    r.category ?? "*",
    r.lo == null ? "*" : `${Math.round(r.lo * 100)}-${Math.round(r.hi! * 100)}`,
    r.phase ?? "*",
    r.minUsd,
  ].join("|");

export interface SegmentPoint {
  category: string | null;
  price: number;
  phase: SegmentPhase | null;
  usd: number;
}

const priceSizeOk = (r: SegmentRule, price: number, usd: number): boolean =>
  usd >= r.minUsd &&
  (r.lo == null
    ? price >= 0.05 && price < 0.95
    : price >= r.lo && price < r.hi!);

export const matchesRule = (r: SegmentRule, s: SegmentPoint): boolean =>
  priceSizeOk(r, s.price, s.usd) &&
  (r.category == null || r.category === s.category) &&
  (r.phase == null || r.phase === s.phase);

/** 标准正态分布的右尾概率。 */
export function upperTail(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI);
  const q =
    d *
    t *
    (0.31938153 +
      t *
        (-0.356563782 +
          t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? q : 1 - q;
}

/** 一条规则在一段时间里的成绩；samples 必须按时间从早到晚。 */
export function gradeRule(
  samples: readonly SegmentSample[],
  rule: SegmentRule,
  from: number,
  to: number,
): SegmentStat {
  const seen = new Set<string>();
  const byEvent = new Map<string, number>();
  let n = 0;
  let wins = 0;
  let implied = 0;
  let fair = 0;
  for (const s of samples) {
    if (s.ts < from || s.ts >= to || seen.has(s.key)) continue;
    if (!matchesRule(rule, s)) continue;
    seen.add(s.key);
    n++;
    if (s.won) wins++;
    implied += s.price;
    fair += s.price * (1 - s.price);
    byEvent.set(
      s.event,
      (byEvent.get(s.event) ?? 0) + (s.won ? 1 : 0) - s.price,
    );
  }
  let clustered = 0;
  for (const d of byEvent.values()) clustered += d * d;
  const sd = Math.sqrt(Math.max(fair, clustered));
  const z = sd > 0 ? (wins - implied) / sd : 0;
  return {
    n,
    events: byEvent.size,
    wins,
    implied,
    edge: n > 0 ? (wins - implied) / n : 0,
    z,
    p: n > 0 ? upperTail(z) : 1,
  };
}

/** 要试的规则：品类（含不限）× 价格段（含不限）× 赛前赛中（含不限）× 单笔金额。 */
export function segmentGrid(categories: readonly string[]): SegmentRule[] {
  const out: SegmentRule[] = [];
  for (const category of [null, ...categories])
    for (const band of [null, ...SEGMENT_BANDS])
      for (const phase of [null, "pregame", "inplay"] as const)
        for (const minUsd of SEGMENT_SIZES)
          out.push({
            category,
            lo: band?.lo ?? null,
            hi: band?.hi ?? null,
            phase,
            minUsd,
          });
  return out;
}

export interface SegmentRow {
  key: string;
  rule: SegmentRule;
  train: SegmentStat;
  valid: SegmentStat;
  trainPass: boolean;
  pass: boolean;
}

export interface SegmentVerdict {
  /** 试了几条（样本够的，内容重复的只算一条）。 */
  tried: number;
  trainPassed: number;
  passed: number;
  /** 前 35 天最好的一批，按 z 从高到低。 */
  rows: SegmentRow[];
}

const covers = (a: SegmentRule, b: SegmentRule): boolean =>
  (a.category == null || a.category === b.category) &&
  (a.lo == null || a.lo === b.lo) &&
  (a.phase == null || a.phase === b.phase) &&
  a.minUsd <= b.minUsd;

/** 前 35 天找、后 15 天验。 */
export function deriveSegments(
  samples: readonly SegmentSample[],
  nowSec: number,
  keepRows = 20,
): SegmentVerdict {
  const day = 86_400;
  const mid = nowSec - SEGMENT_RULES.validDays * day;
  const from = mid - SEGMENT_RULES.trainDays * day;
  const cats = [
    ...new Set(samples.map((s) => s.category).filter((c) => c != null)),
  ].sort() as string[];
  const seen = new Set<string>();
  const tried: { rule: SegmentRule; train: SegmentStat }[] = [];
  // 事先定下的那条排第一：别的规则圈出同一批样本时，留下的是它。
  for (const rule of [PINNED_RULE, ...segmentGrid(cats)]) {
    const train = gradeRule(samples, rule, from, mid);
    if (train.events < SEGMENT_RULES.trainMinEvents) continue;
    // 限得更细、却圈出同一批样本的（比如「体育 + 赛前」和「赛前」），只留先出现的宽规则。
    const sig = `${train.n}|${train.events}|${train.wins}|${train.implied.toFixed(6)}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    tried.push({ rule, train });
  }
  const fdr = passFdr(
    tried.map((t) => t.train.p),
    SEGMENT_RULES.fdr,
  );
  const pinned = ruleKey(PINNED_RULE);
  const rows: SegmentRow[] = tried
    .map(({ rule, train }, i) => {
      const valid = gradeRule(samples, rule, mid, nowSec);
      const key = ruleKey(rule);
      const found =
        fdr.has(i) || (key === pinned && train.p <= SEGMENT_RULES.pinnedP);
      const trainPass = found && train.edge >= SEGMENT_RULES.minEdge;
      return {
        key,
        rule,
        train,
        valid,
        trainPass,
        pass:
          trainPass &&
          valid.events >= SEGMENT_RULES.validMinEvents &&
          valid.edge >= SEGMENT_RULES.minEdge &&
          valid.p <= SEGMENT_RULES.validP,
      };
    })
    .sort((a, b) => b.train.z - a.train.z);
  return {
    tried: tried.length,
    trainPassed: rows.filter((r) => r.trainPass).length,
    passed: rows.filter((r) => r.pass).length,
    rows: [
      ...rows.filter((r) => r.pass),
      ...rows.filter((r) => !r.pass).slice(0, keepRows),
    ],
  };
}

/**
 * 一条规则去掉已经选上的那些之后，剩下的样本自己站不站得住。更宽的规则常常只是沾了里面那一段的光
 * （「全部价格」过线，其实全靠 70–80¢），剩下的不行就不选。samples 按时间从早到晚。
 */
export function standsAlone(
  samples: readonly SegmentSample[],
  rule: SegmentRule,
  used: readonly SegmentRule[],
): boolean {
  if (used.length === 0) return true;
  const taken = new Set(
    samples
      .filter((s) => used.some((u) => matchesRule(u, s)))
      .map((s) => s.key),
  );
  const rest = samples.filter((s) => !taken.has(s.key));
  const g = gradeRule(rest, rule, -Infinity, Infinity);
  return (
    g.events >= SEGMENT_RULES.validMinEvents &&
    g.edge >= SEGMENT_RULES.minEdge &&
    g.p <= SEGMENT_RULES.validP
  );
}

/**
 * 从通过的规则里挑要启用的：已经被在用的规则盖住的不重复加，去掉已选的部分之后站不住的不加，总数有
 * 上限。
 */
export function pickRules(
  passed: readonly SegmentRow[],
  live: readonly SegmentRule[],
  samples: readonly SegmentSample[],
): SegmentRow[] {
  const out: SegmentRow[] = [];
  const used = [...live];
  const score = (r: SegmentRow) => r.train.z + r.valid.z;
  for (const r of [...passed].sort((a, b) => score(b) - score(a))) {
    if (used.length >= SEGMENT_RULES.maxLive) break;
    if (used.some((u) => covers(u, r.rule))) continue;
    if (!standsAlone(samples, r.rule, used)) continue;
    out.push(r);
    used.push(r.rule);
  }
  return out;
}

/**
 * 「分段优选」档的检测器：在用的规则里，价格段和金额先对上的第一笔聪明钱买入。品类和赛前赛中要等
 * 市场资料，由开仓循环再判一次（matchesRule）。没有在用的规则就没有候选。
 */
export function detectSegmentCandidates(
  trades: Trade[],
  params: StrategyParams,
  ctx: DetectorCtx,
): FollowCandidate[] {
  const rules = ctx.segmentRules ?? [];
  if (rules.length === 0) return [];
  const seen = new Set<string>();
  const first = new Map<string, FollowCandidate>();
  for (const t of trades) {
    if (t.side !== "BUY") continue;
    const wallet = t.proxyWallet.toLowerCase();
    const tag = ctx.smart.get(wallet);
    if (!tag || tag.isMarketMaker) continue;
    const dk = dedupKey(t);
    if (seen.has(dk)) continue;
    seen.add(dk);
    if (ctx.nowSec - t.timestamp > params.freshSec) continue;
    const usd = notionalUsd(t);
    if (!rules.some((r) => priceSizeOk(r, t.price, usd))) continue;
    const key = `${t.conditionId}|${t.outcome}`;
    const prev = first.get(key);
    if (prev && prev.formationTs <= t.timestamp) continue;
    first.set(key, {
      conditionId: t.conditionId,
      outcome: t.outcome,
      outcomeIndex: t.outcomeIndex,
      asset: t.asset,
      title: t.title,
      slug: t.slug,
      eventSlug: t.eventSlug,
      formationTs: t.timestamp,
      referencePrice: t.price,
      sourceKind: "segment",
      walletCount: 1,
      totalNetUsd: usd,
      wallets: [{ wallet, netUsd: usd, score: tag.score }],
    });
  }
  return [...first.values()];
}

/** 给人看的规则名，比如「Sports · 赛前 · 70–80¢ · 单笔 $2 万以上」。 */
export function ruleLabel(r: SegmentRule): string {
  const parts = [
    r.category ?? "全部品类",
    r.lo == null
      ? "全部价格"
      : `${Math.round(r.lo * 100)}–${Math.round(r.hi! * 100)}¢`,
  ];
  if (r.phase) parts.push(r.phase === "pregame" ? "赛前" : "赛中");
  parts.push(`单笔 $${r.minUsd.toLocaleString("en-US")} 以上`);
  return parts.join(" · ");
}
