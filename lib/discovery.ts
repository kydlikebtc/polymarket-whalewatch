import type { DB } from "./db";
import type { Trade } from "./types";
import type { SmartTag } from "./smartWallets";
import { avgBuyPrice, exposureUsd, netShares } from "./netPosition";
import {
  detectConsensus,
  DEFAULT_CONSENSUS,
  type ConsensusGroup,
} from "./consensus";
import { DEFAULT_DISAGREEMENT, detectDisagreement } from "./disagreement";
import { excludeContestedFromConsensus } from "./marketSignals";
import { aggregate } from "./accumulate";
import { dedupKey, notionalUsd } from "./trades";
import { getWalletAges } from "./walletAge";
import { getOrderEngineConfig } from "./orders/config";
import { sessionize, type SessionizeOpts } from "./orders/sessionize";
import {
  fetchGammaPage,
  KEYSET_MAX_LIMIT,
  type GammaFetcher,
} from "./gammaClient";

// ---------------------------------------------------------------------------
// Firehose discovery: the consensus loop already pulls the full $2k-floor 6h
// trade window every 5 minutes — but only ever MATCHES it against the existing
// pool. This module runs the same window BACKWARDS to find wallets that
// deserve candidacy: evidence rows land in wallet_candidates, and the daily
// admission gate (lib/admission) decides who graduates into smart_wallets.
// Discovery itself NEVER writes smart_wallets — candidacy must not silently
// change what the consensus whitelist means.
// ---------------------------------------------------------------------------

export type DiscoveryChannel = "echo" | "splitter" | "insider" | "early_winner";

// One piece of evidence: wallet X showed channel-Z behavior in market Y.
// Persisted with PRIMARY KEY (address, channel, condition_id), so the rolling
// window re-observing the same behavior every cycle is a no-op — recurrence is
// COUNT(DISTINCT condition_id), never "times seen".
export interface CandidateEvidence {
  address: string; // lowercased
  channel: DiscoveryChannel;
  conditionId: string;
  ts: number; // when the behavior happened (trade time, unix sec)
  usd: number;
  price: number;
  note: string; // one human-readable line for the discovery dashboard
  // Full market context for the evidence detail view — the note only carries a
  // 40-char truncated title, which is not enough to identify (let alone open)
  // the market. Nullable because rows written before these columns existed
  // stay NULL until the rolling window re-observes the behavior.
  title: string | null;
  slug: string | null; // MARKET slug (gamma /markets?slug= key)
  eventSlug: string | null;
  outcome: string | null;
}

// Echo floor: below the consensus fetch floor's own $2k visibility there is
// nothing to see anyway; $2k keeps "followed the smart money with real size"
// distinguishable from dust.
export const ECHO_MIN_USD = 2_000;

// Splitter thresholds mirror the accumulation page's defaults: >=3 buys each
// under the $10k single-fill alert ceiling, netting >=$5k.
export const SPLITTER_OPTS = {
  minNetUsd: 5_000,
  minBuyCount: 3,
  splitCeiling: 10_000,
} as const;

// Near-certainty ceiling for echo/splitter evidence, same convention as the
// alert engine's default maxPrice=0.95: buys at 99¢+ carry no directional
// information. Observed live on day one — dozens of wallets split-buying the
// same market at 99.8¢ in identical clips (parking/farming, not conviction)
// flooded the candidate funnel with breadth-1 noise.
export const EVIDENCE_MAX_PRICE = 0.95;

// Insider signature (the glossary's "内幕猎杀组合", automated): a single
// decisive BUY at favorite odds from a fresh address.
export const INSIDER_MIN_USD = 5_000;
export const INSIDER_MIN_PRICE = 0.5;
export const INSIDER_MAX_PRICE = 0.9;
export const INSIDER_MAX_AGE_DAYS = 7;
// Age lookups are network-bound (permanently cached after the first probe);
// cap the per-cycle NEW lookups so a hot window can't stall the cycle.
const INSIDER_AGE_LOOKUPS_PER_CYCLE = 50;

const shortTitle = (t: string) => (t.length > 40 ? `${t.slice(0, 39)}…` : t);
const fmtUsd = (v: number) => `$${Math.round(v).toLocaleString("en-US")}`;
const fmtPrice = (p: number) => `${(p * 100).toFixed(1)}¢`;

/**
 * Non-pool wallets net-buying the SAME (market, outcome) a smart-money
 * consensus formed on, inside the same window. Mirrors detectConsensus's
 * accounting: dedup first, net = buys − sells, and a wallet net-buying >=2
 * outcomes of one market is a hedger with no directional opinion — dropped.
 */
export function detectEchoEvidence(
  trades: Trade[],
  smartTags: Map<string, SmartTag>,
  opts: {
    groups: Array<Pick<ConsensusGroup, "conditionId" | "outcome">>;
    echoMinUsd?: number;
  },
): CandidateEvidence[] {
  const { groups, echoMinUsd = ECHO_MIN_USD } = opts;
  if (groups.length === 0) return [];
  const targets = new Set(groups.map((g) => `${g.conditionId}:${g.outcome}`));
  const cids = new Set(groups.map((g) => g.conditionId));

  const seen = new Set<string>();
  type Acc = {
    buyUsd: number;
    sellUsd: number;
    buyShares: number;
    sellShares: number;
    lastTs: number;
    title: string;
    slug: string;
    eventSlug: string;
  };
  // conditionId:outcome:wallet -> accumulator (consensus markets only)
  const byKey = new Map<string, Acc>();
  for (const t of trades) {
    if (!cids.has(t.conditionId)) continue;
    const wallet = t.proxyWallet.toLowerCase();
    if (smartTags.has(wallet)) continue; // pool members aren't discoveries
    const dk = dedupKey(t);
    if (seen.has(dk)) continue;
    seen.add(dk);
    const key = `${t.conditionId}:${t.outcome}:${wallet}`;
    let acc = byKey.get(key);
    if (!acc) {
      acc = {
        buyUsd: 0,
        sellUsd: 0,
        buyShares: 0,
        sellShares: 0,
        lastTs: t.timestamp,
        title: t.title,
        slug: t.slug,
        eventSlug: t.eventSlug,
      };
      byKey.set(key, acc);
    }
    if (t.timestamp > acc.lastTs) acc.lastTs = t.timestamp;
    const usd = notionalUsd(t);
    if (t.side === "BUY") {
      acc.buyUsd += usd;
      acc.buyShares += t.size;
    } else {
      acc.sellUsd += usd;
      acc.sellShares += t.size;
    }
  }

  // Hedger exclusion, same shape as detectConsensus: count net-bought outcomes
  // per (market, wallet) across ALL outcomes seen in that market.
  const netBoughtOutcomes = new Map<string, number>(); // cid:wallet -> n
  for (const [key, acc] of byKey) {
    // 净股数口径(P0.6):等股买卖清零的结果不算净买。
    if (netShares(acc) <= 0) continue;
    const [cid, , wallet] = key.split(":");
    const wm = `${cid}:${wallet}`;
    netBoughtOutcomes.set(wm, (netBoughtOutcomes.get(wm) ?? 0) + 1);
  }

  const out: CandidateEvidence[] = [];
  for (const [key, acc] of byKey) {
    const [cid, outcome, wallet] = key.split(":");
    if (!targets.has(`${cid}:${outcome}`)) continue;
    // 成本敞口口径(P0.6):echo 是"跟随建仓"信号,要求真实留仓 —— 等股买卖
    // 不同价的 USD 假净买不构成证据。
    const netUsd = exposureUsd(acc);
    if (netUsd < echoMinUsd) continue;
    if ((netBoughtOutcomes.get(`${cid}:${wallet}`) ?? 0) >= 2) continue; // hedger
    const avgPrice = avgBuyPrice(acc);
    if (avgPrice > EVIDENCE_MAX_PRICE) continue; // near-certainty — info-free
    out.push({
      address: wallet,
      channel: "echo",
      conditionId: cid,
      ts: acc.lastTs,
      usd: netUsd,
      price: avgPrice,
      note: `与共识同向净买 ${fmtUsd(netUsd)} @ ${fmtPrice(avgPrice)} · ${shortTitle(acc.title)}`,
      title: acc.title,
      slug: acc.slug,
      eventSlug: acc.eventSlug,
      outcome,
    });
  }
  return out;
}

/**
 * Wallets running a clean split-buy accumulation (>=3 sub-ceiling fills
 * netting >=$5k, no hedge/market-making suspicion). Reuses the accumulation
 * page's aggregate() verbatim — same thresholds, same tags.
 *
 * Pool members are RECORDED too: split-buying is a BEHAVIOR tag, equally
 * informative on a whitelist whale as on an unknown wallet. Candidacy and
 * admission stay pool-exclusive downstream (the candidates view filters pool
 * members out; admitCandidates skips non-discovered pool sources) — the
 * evidence table serves both the discovery funnel and the behavior-label
 * system (方向③), and conflating "who may be recorded" with "who may be
 * admitted" was exactly how pool rows ended up permanently tag-less.
 */
export function detectSplitterEvidence(
  trades: Trade[],
  _smartTags: Map<string, SmartTag>,
  opts: typeof SPLITTER_OPTS = SPLITTER_OPTS,
): CandidateEvidence[] {
  const out: CandidateEvidence[] = [];
  for (const g of aggregate(trades, opts)) {
    const wallet = g.wallet.toLowerCase();
    if (g.hedgeSuspect || g.mmSuspect) continue; // no directional conviction
    if (g.avgBuyPrice > EVIDENCE_MAX_PRICE) continue; // near-certainty — info-free
    out.push({
      address: wallet,
      channel: "splitter",
      conditionId: g.conditionId,
      ts: g.lastTs,
      // 成本敞口口径,与 echo 证据同源(P0.6):资格按敞口过闸,金额也记敞口,
      // 发现页同一 USD 列两渠道不再混排两种口径。
      usd: g.exposureUsd,
      price: g.avgBuyPrice,
      note: `拆单 ${g.buyCount} 笔净买 ${fmtUsd(g.exposureUsd)} @ ${fmtPrice(g.avgBuyPrice)} · ${shortTitle(g.title)}`,
      title: g.title,
      slug: g.slug,
      eventSlug: g.eventSlug,
      outcome: g.outcome,
    });
  }
  return out;
}

/**
 * Insider-shaped fills PENDING age verification: a big BUY at favorite odds
 * (0.5–0.9) from a non-pool wallet. Age is network-bound, so this pure pass
 * only shortlists; collectFirehoseEvidence checks the wallet age and keeps
 * fills from addresses younger than INSIDER_MAX_AGE_DAYS. One row per
 * (wallet, market): the largest fill is the signature.
 */
export function detectInsiderPending(
  trades: Trade[],
  smartTags: Map<string, SmartTag>,
  opts: { minUsd?: number; minPrice?: number; maxPrice?: number } = {},
): CandidateEvidence[] {
  const {
    minUsd = INSIDER_MIN_USD,
    minPrice = INSIDER_MIN_PRICE,
    maxPrice = INSIDER_MAX_PRICE,
  } = opts;
  const seen = new Set<string>();
  const best = new Map<string, CandidateEvidence>(); // wallet:cid -> largest fill
  for (const t of trades) {
    if (t.side !== "BUY") continue;
    if (t.price < minPrice || t.price > maxPrice) continue;
    const wallet = t.proxyWallet.toLowerCase();
    if (smartTags.has(wallet)) continue;
    const usd = notionalUsd(t);
    if (usd < minUsd) continue;
    const dk = dedupKey(t);
    if (seen.has(dk)) continue;
    seen.add(dk);
    const key = `${wallet}:${t.conditionId}`;
    const prev = best.get(key);
    if (prev && prev.usd >= usd) continue;
    best.set(key, {
      address: wallet,
      channel: "insider",
      conditionId: t.conditionId,
      ts: t.timestamp,
      usd,
      price: t.price,
      note: `单笔 ${fmtUsd(usd)} 买入 @ ${fmtPrice(t.price)} · ${shortTitle(t.title)}`,
      title: t.title,
      slug: t.slug,
      eventSlug: t.eventSlug,
      outcome: t.outcome,
    });
  }
  return [...best.values()];
}

/* ------------------------------------------ 按合单的并列读数(拆单聚合 P23) */

// 拆单、内幕两条通道各判两次:按单笔(现有判据,和上面两个检测器同一套)和按合单(同一个窗口
// 按合单的归并规则现切)。只做记录,写 discovery_order_compare,给 /manage「合单校准」的对照
// 卡片看:证据表 wallet_candidates 和入池判定都不动,按合单判过也不新增证据行。
//
//   拆单  按单笔:至少 3 笔买入、每笔低于 $10,000、净买(留存成本)至少 $5,000。
//         按合单:至少 3 张买入合单、每张合计低于 $10,000,净买的条件不变。对冲、做市嫌疑、
//         均价 95¢ 以上这几条两种判法共用。按合单判过的一定按单笔也判过(张数不多于笔数,
//         每张不小于其中任何一笔),所以拆单通道只会有「只有按单笔才过」。
//   内幕  按单笔:名单外钱包的一笔买入不少于 $5,000、价格在 50¢–90¢。
//         按合单:名单外钱包的一张买入合单合计不少于 $5,000、合单均价在 50¢–90¢。只比金额这
//         一条,两种判法都不查钱包年龄(年龄照旧由写证据那一步查,并列读数不多花一次上游调用)。

export type CompareChannel = "splitter" | "insider";

/** 一个(钱包、通道、市场)两种判法的读数。 */
export interface DiscoveryOrderCompare {
  address: string; // lowercased
  channel: CompareChannel;
  conditionId: string;
  byFill: boolean;
  byOrder: boolean;
  /** 窗口里这个钱包在这里的买入笔数(去重之后)。 */
  fills: number;
  /** 同一批买入按合单切出来的张数。 */
  orders: number;
  avgFillUsd: number;
  avgOrderUsd: number;
  /** 最后一笔买入的成交时间。 */
  ts: number;
  title: string | null;
  slug: string | null;
  outcome: string | null;
}

interface BuyFill {
  wallet: string;
  asset: string;
  side: "BUY";
  ts: number;
  usd: number;
  price: number;
  trade: Trade;
}

/** 一张合单的合计和均价。 */
const orderTotals = (fills: readonly { usd: number; trade: Trade }[]) => {
  let usd = 0;
  let size = 0;
  for (const f of fills) {
    usd += f.usd;
    size += f.trade.size;
  }
  return { usd, vwap: size > 0 ? usd / size : 0 };
};

/**
 * 拆单通道的两种判法。按单笔的那一半和 detectSplitterEvidence 逐条相同(同一个 aggregate、
 * 同一套过滤);按合单把同一组买入按 rule 切成合单再判张数和每张合计。只返回至少一种判过的。
 */
export function compareSplitterByOrder(
  trades: Trade[],
  rule: SessionizeOpts,
  opts: typeof SPLITTER_OPTS = SPLITTER_OPTS,
): DiscoveryOrderCompare[] {
  // 放宽笔数和单笔上限取全部候选组;净买、买卖一致性、对冲和做市嫌疑和原判法同一份计算。
  const groups = aggregate(trades, {
    ...opts,
    minBuyCount: 1,
    splitCeiling: Number.POSITIVE_INFINITY,
  });
  const out = new Map<string, DiscoveryOrderCompare>();
  for (const g of groups) {
    if (g.hedgeSuspect || g.mmSuspect) continue;
    if (g.avgBuyPrice > EVIDENCE_MAX_PRICE) continue;
    const byFill =
      g.buyCount >= opts.minBuyCount && g.maxSingleBuyUsd < opts.splitCeiling;
    const sessions = sessionize(
      g.buys.map((b) => ({
        wallet: g.wallet,
        asset: g.outcome,
        side: "BUY" as const,
        ts: b.ts,
        usd: b.usd,
      })),
      rule,
    );
    const maxOrderUsd = Math.max(
      0,
      ...sessions.map((s) => s.fills.reduce((a, f) => a + f.usd, 0)),
    );
    const byOrder =
      sessions.length >= opts.minBuyCount && maxOrderUsd < opts.splitCeiling;
    if (!byFill && !byOrder) continue;
    const address = g.wallet.toLowerCase();
    const key = `${address}:${g.conditionId}`;
    const prev = out.get(key);
    if (prev) {
      // 同一个钱包同一个市场两个结果都过:对冲那一条已经挡掉,这里只为不丢旗子。
      prev.byFill ||= byFill;
      prev.byOrder ||= byOrder;
      continue;
    }
    out.set(key, {
      address,
      channel: "splitter",
      conditionId: g.conditionId,
      byFill,
      byOrder,
      fills: g.buyCount,
      orders: sessions.length,
      avgFillUsd: g.buyCount > 0 ? g.buyUsd / g.buyCount : 0,
      avgOrderUsd: sessions.length > 0 ? g.buyUsd / sessions.length : 0,
      ts: g.lastTs,
      title: g.title,
      slug: g.slug,
      outcome: g.outcome,
    });
  }
  return [...out.values()];
}

/**
 * 内幕通道的两种判法。按单笔的那一半和 detectInsiderPending 的(钱包、市场)集合相同;按合单
 * 把名单外钱包的全部买入(不论价格)按 rule 切成合单,一张合计过线、均价在价带里就算过。
 * 只返回至少一种判过的。读数里的笔数、张数、均额是这个钱包在这个市场的全部买入。
 */
export function compareInsiderByOrder(
  trades: Trade[],
  smartTags: Map<string, SmartTag>,
  rule: SessionizeOpts,
  opts: { minUsd?: number; minPrice?: number; maxPrice?: number } = {},
): DiscoveryOrderCompare[] {
  const {
    minUsd = INSIDER_MIN_USD,
    minPrice = INSIDER_MIN_PRICE,
    maxPrice = INSIDER_MAX_PRICE,
  } = opts;
  const seen = new Set<string>();
  const fills: BuyFill[] = [];
  for (const t of trades) {
    if (t.side !== "BUY") continue;
    const wallet = t.proxyWallet.toLowerCase();
    if (smartTags.has(wallet)) continue;
    const dk = dedupKey(t);
    if (seen.has(dk)) continue;
    seen.add(dk);
    fills.push({
      wallet,
      asset: t.asset,
      side: "BUY",
      ts: t.timestamp,
      usd: notionalUsd(t),
      price: t.price,
      trade: t,
    });
  }
  interface Acc {
    fills: number;
    orders: number;
    usd: number;
    ts: number;
    byFill: boolean;
    byOrder: boolean;
    /** 过线的那一笔或那一张里金额最大的,读数的标题和结果取它。 */
    best: { usd: number; trade: Trade } | null;
  }
  const acc = new Map<string, Acc>();
  const accOf = (wallet: string, cid: string): Acc => {
    const key = `${wallet}:${cid}`;
    let a = acc.get(key);
    if (!a) {
      a = {
        fills: 0,
        orders: 0,
        usd: 0,
        ts: 0,
        byFill: false,
        byOrder: false,
        best: null,
      };
      acc.set(key, a);
    }
    return a;
  };
  const inBand = (p: number) => p >= minPrice && p <= maxPrice;
  for (const f of fills) {
    const a = accOf(f.wallet, f.trade.conditionId);
    a.fills += 1;
    a.usd += f.usd;
    if (f.ts > a.ts) a.ts = f.ts;
    if (f.usd >= minUsd && inBand(f.price)) {
      a.byFill = true;
      if (!a.best || f.usd > a.best.usd)
        a.best = { usd: f.usd, trade: f.trade };
    }
  }
  for (const s of sessionize(fills, rule)) {
    const head = s.fills[0];
    const a = accOf(head.wallet, head.trade.conditionId);
    a.orders += 1;
    const o = orderTotals(s.fills);
    if (o.usd >= minUsd && inBand(o.vwap)) {
      a.byOrder = true;
      if (!a.best || o.usd > a.best.usd)
        a.best = { usd: o.usd, trade: head.trade };
    }
  }
  const out: DiscoveryOrderCompare[] = [];
  for (const [key, a] of acc) {
    if (!a.byFill && !a.byOrder) continue;
    const t = a.best!.trade;
    out.push({
      address: key.slice(0, key.indexOf(":")),
      channel: "insider",
      conditionId: t.conditionId,
      byFill: a.byFill,
      byOrder: a.byOrder,
      fills: a.fills,
      orders: a.orders,
      avgFillUsd: a.fills > 0 ? a.usd / a.fills : 0,
      avgOrderUsd: a.orders > 0 ? a.usd / a.orders : 0,
      ts: a.ts,
      title: t.title ?? null,
      slug: t.slug ?? null,
      outcome: t.outcome ?? null,
    });
  }
  return out;
}

/** 并列读数留多少天(按最后一笔买入的时间算,和证据表的 30 天窗口同一个口径)。 */
export const ORDER_COMPARE_KEEP_DAYS = 30;

/**
 * 写并列读数。主键(钱包、通道、市场):两种判法的旗子只升不降(哪一轮判过就记过,和证据行
 * 「哪一轮看到就有」同一个意思);笔数、张数和均额跟严格更新的观察走(窗口往后滑、老成交滑
 * 出去时读数不倒退)。顺手清掉 30 天以前的行。返回写了几行。
 */
export function recordOrderCompare(
  db: DB,
  rows: DiscoveryOrderCompare[],
  nowSec: number,
): number {
  const ins = db.prepare(
    `INSERT INTO discovery_order_compare
       (address, channel, condition_id, by_fill, by_order, fills, orders,
        avg_fill_usd, avg_order_usd, evidence_ts, title, slug, outcome,
        first_seen, last_seen)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(address, channel, condition_id) DO UPDATE SET
       by_fill = MAX(discovery_order_compare.by_fill, excluded.by_fill),
       by_order = MAX(discovery_order_compare.by_order, excluded.by_order),
       fills = CASE WHEN excluded.evidence_ts > discovery_order_compare.evidence_ts
                    THEN excluded.fills ELSE discovery_order_compare.fills END,
       orders = CASE WHEN excluded.evidence_ts > discovery_order_compare.evidence_ts
                     THEN excluded.orders ELSE discovery_order_compare.orders END,
       avg_fill_usd = CASE WHEN excluded.evidence_ts > discovery_order_compare.evidence_ts
                           THEN excluded.avg_fill_usd ELSE discovery_order_compare.avg_fill_usd END,
       avg_order_usd = CASE WHEN excluded.evidence_ts > discovery_order_compare.evidence_ts
                            THEN excluded.avg_order_usd ELSE discovery_order_compare.avg_order_usd END,
       evidence_ts = MAX(discovery_order_compare.evidence_ts, excluded.evidence_ts),
       title = COALESCE(excluded.title, discovery_order_compare.title),
       slug = COALESCE(excluded.slug, discovery_order_compare.slug),
       outcome = COALESCE(excluded.outcome, discovery_order_compare.outcome),
       last_seen = excluded.last_seen`,
  );
  let written = 0;
  db.transaction(() => {
    for (const r of rows) {
      written += ins.run(
        r.address,
        r.channel,
        r.conditionId,
        r.byFill ? 1 : 0,
        r.byOrder ? 1 : 0,
        r.fills,
        r.orders,
        r.avgFillUsd,
        r.avgOrderUsd,
        r.ts,
        r.title,
        r.slug,
        r.outcome,
        nowSec,
        nowSec,
      ).changes;
    }
    db.prepare("DELETE FROM discovery_order_compare WHERE evidence_ts < ?").run(
      nowSec - ORDER_COMPARE_KEEP_DAYS * 86_400,
    );
  })();
  return written;
}

/** 对照卡片列几行「只有按单笔才过」。 */
export const ORDER_COMPARE_TOP = 20;

/** /manage「合单校准」的发现通道对照卡片。 */
export interface OrderCompareReport {
  nowSec: number;
  windowDays: number;
  /** 现在的合单规则(读数按写的那一轮的规则切,规则改过的话老行是按老规则切的)。 */
  rule: SessionizeOpts;
  /** 表里最早一行写进来的时刻;空表是 null。不满 windowDays 天时卡片照实说。 */
  since: number | null;
  /** 每条通道三个数:按单笔判过、按合单判过、两种都过的(钱包、市场)个数。 */
  channels: {
    channel: CompareChannel;
    byFill: number;
    byOrder: number;
    both: number;
  }[];
  /** 只有按单笔才过的,笔数比张数多得最多的在前。 */
  fillOnly: {
    address: string;
    channel: CompareChannel;
    conditionId: string;
    title: string | null;
    slug: string | null;
    outcome: string | null;
    fills: number;
    orders: number;
    avgFillUsd: number;
    avgOrderUsd: number;
    ts: number;
  }[];
}

/** 读对照卡片:近 30 天(按最后一笔买入的时间)。只读。 */
export function readOrderCompareReport(
  db: DB,
  nowSec: number,
): OrderCompareReport {
  const from = nowSec - ORDER_COMPARE_KEEP_DAYS * 86_400;
  const counts = db
    .prepare(
      `SELECT channel,
              SUM(by_fill) AS byFill,
              SUM(by_order) AS byOrder,
              SUM(CASE WHEN by_fill = 1 AND by_order = 1 THEN 1 ELSE 0 END) AS both
         FROM discovery_order_compare
        WHERE evidence_ts >= ?
        GROUP BY channel`,
    )
    .all(from) as {
    channel: string;
    byFill: number;
    byOrder: number;
    both: number;
  }[];
  const channels = (["splitter", "insider"] as const).map((channel) => {
    const c = counts.find((r) => r.channel === channel);
    return {
      channel,
      byFill: c?.byFill ?? 0,
      byOrder: c?.byOrder ?? 0,
      both: c?.both ?? 0,
    };
  });
  const fillOnly = (
    db
      .prepare(
        `SELECT address, channel, condition_id AS conditionId, title, slug, outcome,
                fills, orders, avg_fill_usd AS avgFillUsd, avg_order_usd AS avgOrderUsd,
                evidence_ts AS ts
           FROM discovery_order_compare
          WHERE evidence_ts >= ? AND by_fill = 1 AND by_order = 0
          ORDER BY fills - orders DESC, evidence_ts DESC, address, channel, condition_id
          LIMIT ?`,
      )
      .all(from, ORDER_COMPARE_TOP) as OrderCompareReport["fillOnly"]
  ).map((r) => ({ ...r, channel: r.channel as CompareChannel }));
  const since = (
    db
      .prepare("SELECT MIN(first_seen) AS t FROM discovery_order_compare")
      .get() as { t: number | null }
  ).t;
  const cfg = getOrderEngineConfig(db);
  return {
    nowSec,
    windowDays: ORDER_COMPARE_KEEP_DAYS,
    rule: { gapSec: cfg.gapSec, maxSpanSec: cfg.maxSpanSec },
    since,
    channels,
    fillOnly,
  };
}

/**
 * Persist evidence rows. The PK dedups per (wallet, channel, market), but a
 * strictly NEWER observation of the same behavior refreshes the row
 * (evidence_ts/usd/note) — the 30-day recurrence window keys on evidence_ts,
 * so a wallet still actively doing the thing must not read as stale just
 * because it was first seen a month ago. created_at stays frozen at first
 * discovery. Returns rows actually written (new or refreshed).
 */
export function recordEvidence(
  db: DB,
  evidence: CandidateEvidence[],
  nowSec: number,
): number {
  if (evidence.length === 0) return 0;
  // Two update paths: a strictly NEWER observation refreshes everything, and a
  // same-age re-observation may still BACKFILL market context onto a legacy
  // row (title IS NULL — written before those columns existed). Market context
  // is immutable per market, so taking it from any observation is safe;
  // MAX() keeps evidence_ts from regressing when a sliding window recomputes
  // the same behavior with an older lastTs on the backfill path.
  const ins = db.prepare(
    `INSERT INTO wallet_candidates
     (address, channel, condition_id, evidence_ts, usd, price, note,
      title, slug, event_slug, outcome, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(address, channel, condition_id) DO UPDATE SET
       evidence_ts = MAX(excluded.evidence_ts, wallet_candidates.evidence_ts),
       usd = excluded.usd,
       price = excluded.price,
       note = excluded.note,
       title = COALESCE(excluded.title, wallet_candidates.title),
       slug = COALESCE(excluded.slug, wallet_candidates.slug),
       event_slug = COALESCE(excluded.event_slug, wallet_candidates.event_slug),
       outcome = COALESCE(excluded.outcome, wallet_candidates.outcome)
     WHERE excluded.evidence_ts > wallet_candidates.evidence_ts
        OR (wallet_candidates.title IS NULL AND excluded.title IS NOT NULL)`,
  );
  let written = 0;
  const tx = db.transaction(() => {
    for (const e of evidence) {
      written += ins.run(
        e.address,
        e.channel,
        e.conditionId,
        e.ts,
        e.usd,
        e.price,
        e.note,
        e.title,
        e.slug,
        e.eventSlug,
        e.outcome,
        nowSec,
      ).changes;
    }
  });
  tx();
  return written;
}

/* ------------------------------------------------------ legacy backfill */

// Mirrors lib/admission.ADMIT_EVIDENCE_WINDOW_SEC — duplicated instead of
// imported because admission → earlyWinner → discovery already chains, and
// discovery → admission would close an import cycle.
const BACKFILL_WINDOW_SEC = 30 * 86_400;
// Same chunking convention as lib/gamma: short URLs, independent failures.
const BACKFILL_CHUNK = 20;
// Per-pass ceiling on gamma requests; the remainder heals on later cycles.
const BACKFILL_MAX_IDS = 100;

// The slice of a gamma /markets row the backfill needs. Field shapes verified
// live (2026-07-10): `question` is the market title, `slug` the market slug,
// `events[0].slug` the event slug. The keyset route serves the same rows.
export interface MarketContext {
  title: string;
  slug: string | null;
  eventSlug: string | null;
}

/** Injectable for tests; production uses lib/gammaClient's default fetcher. */
type ContextFetcher = GammaFetcher;

async function sweepMarketContexts(
  ids: string[],
  closed: boolean,
  out: Record<string, MarketContext>,
  fetcher: ContextFetcher | undefined,
): Promise<void> {
  for (let i = 0; i < ids.length; i += BACKFILL_CHUNK) {
    const chunk = ids.slice(i, i + BACKFILL_CHUNK);
    try {
      // /markets/keyset first, the deprecated /markets only if keyset fails
      // (lib/gammaClient.ts). A chunk both routes fail is skipped.
      const { rows } = await fetchGammaPage(
        "markets",
        {
          condition_ids: chunk,
          closed: closed ? true : null,
          limit: KEYSET_MAX_LIMIT,
        },
        { label: "evidenceBackfill", fetcher },
      );
      for (const row of rows) {
        const cid = typeof row.conditionId === "string" ? row.conditionId : "";
        const question = typeof row.question === "string" ? row.question : "";
        if (!cid || !question) continue;
        const events = Array.isArray(row.events)
          ? (row.events as Record<string, unknown>[])
          : [];
        out[cid] = {
          title: question,
          slug: typeof row.slug === "string" ? row.slug : null,
          eventSlug:
            typeof events[0]?.slug === "string" ? events[0].slug : null,
        };
      }
    } catch (e) {
      console.warn(
        `[discovery] backfill chunk failed, skipping ${chunk.length} ids: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
}

/**
 * Heal evidence rows written before the market-context columns existed
 * (title IS NULL): one chunked gamma sweep per pass fills title/slug/
 * event_slug for every distinct legacy market still inside the evidence
 * window. Needed because the upsert-time backfill can't reach most legacy
 * rows — early_winner markets are scanned exactly ONCE (cursor table), and
 * the firehose channels only re-observe wallets that repeat the behavior.
 * `outcome` stays NULL (it is per-evidence, not per-market; the UI renders
 * without it). Once every row carries context the SELECT comes back empty
 * and the pass is a free no-op. Markets gamma no longer serves stay NULL and
 * age out of the window naturally.
 *
 * Two sweeps like lib/gamma.getMarketMeta: the plain /markets query EXCLUDES
 * closed markets (verified live), so whatever the first sweep misses gets a
 * second closed=true sweep — most legacy markets are settled by now.
 */
export async function backfillEvidenceMarketContext(
  db: DB,
  opts: {
    nowSec?: number;
    windowSec?: number;
    maxIds?: number;
    fetcher?: ContextFetcher;
  } = {},
): Promise<number> {
  const {
    nowSec = Math.floor(Date.now() / 1000),
    windowSec = BACKFILL_WINDOW_SEC,
    maxIds = BACKFILL_MAX_IDS,
    fetcher,
  } = opts;
  const rows = db
    .prepare(
      `SELECT DISTINCT condition_id FROM wallet_candidates
        WHERE title IS NULL AND evidence_ts >= ?`,
    )
    .all(nowSec - windowSec) as { condition_id: string }[];
  if (rows.length === 0) return 0;
  const ids = rows.map((r) => r.condition_id).slice(0, maxIds);

  const contexts: Record<string, MarketContext> = {};
  await sweepMarketContexts(ids, false, contexts, fetcher);
  const missing = ids.filter((c) => !contexts[c]);
  if (missing.length > 0) {
    await sweepMarketContexts(missing, true, contexts, fetcher);
  }

  const upd = db.prepare(
    `UPDATE wallet_candidates SET title = ?, slug = ?, event_slug = ?
      WHERE condition_id = ? AND title IS NULL`,
  );
  let healed = 0;
  const tx = db.transaction(() => {
    for (const [cid, c] of Object.entries(contexts)) {
      healed += upd.run(c.title, c.slug, c.eventSlug, cid).changes;
    }
  });
  tx();
  if (healed > 0) {
    console.log(
      `[discovery] backfilled market context onto ${healed} legacy evidence row(s) across ${Object.keys(contexts).length} market(s)`,
    );
  }
  return healed;
}

export interface FirehoseResult {
  evidence: number; // rows detected this cycle (pre-dedup)
  inserted: number; // rows actually new
}

/**
 * One firehose discovery pass over an already-fetched trade window (piggybacks
 * on the consensus loop's fetch — zero extra trade requests). Runs the three
 * detectors, resolves ages for the insider shortlist (permanently cached per
 * wallet; capped per cycle), and persists the evidence. Failures must never
 * disturb the consensus cycle — callers fire-and-forget with their own catch.
 */
export async function collectFirehoseEvidence(
  db: DB,
  trades: Trade[],
  smartTags: Map<string, SmartTag>,
  opts: {
    nowSec?: number;
    groups?: Array<Pick<ConsensusGroup, "conditionId" | "outcome">>;
    agesFetcher?: typeof getWalletAges;
    maxAgeLookups?: number;
    insiderMaxAgeDays?: number;
    /** 并列读数切合单用的规则;缺省读合单引擎的配置(间隔、最长跨度)。 */
    orderRule?: SessionizeOpts;
  } = {},
): Promise<FirehoseResult> {
  const {
    nowSec = Math.floor(Date.now() / 1000),
    // Re-detecting here (pure, in-memory) keeps discovery decoupled from the
    // alert path's state machine; callers that already hold groups can inject.
    // Disagreement mutex, same classification as the push path / follow
    // engine: a contested market's one-sided "consensus" is fake, so wallets
    // echoing it are not "following consensus" and must not become evidence.
    groups = excludeContestedFromConsensus(
      detectConsensus(trades, smartTags, DEFAULT_CONSENSUS),
      detectDisagreement(trades, smartTags, DEFAULT_DISAGREEMENT),
    ),
    agesFetcher = getWalletAges,
    maxAgeLookups = INSIDER_AGE_LOOKUPS_PER_CYCLE,
    insiderMaxAgeDays = INSIDER_MAX_AGE_DAYS,
  } = opts;

  const echo = detectEchoEvidence(trades, smartTags, { groups });
  const splitter = detectSplitterEvidence(trades, smartTags);
  const pending = detectInsiderPending(trades, smartTags).sort(
    (a, b) => b.ts - a.ts, // newest first — they get the capped age lookups
  );

  let insider: CandidateEvidence[] = [];
  if (pending.length > 0) {
    const distinct = [...new Set(pending.map((p) => p.address))];
    // The cap bounds NETWORK cost, so it must only spend on cache misses:
    // wallets whose age is already in wallet_age are free lookups and always
    // included — otherwise a hot window's cached wallets would consume the
    // budget and starve the (older-fill) uncached ones indefinitely.
    const placeholders = distinct.map(() => "?").join(",");
    const cached = new Set(
      (
        db
          .prepare(
            `SELECT wallet FROM wallet_age WHERE wallet IN (${placeholders})`,
          )
          .all(...distinct) as { wallet: string }[]
      ).map((r) => r.wallet),
    );
    const uncached = distinct.filter((w) => !cached.has(w));
    const wallets = [
      ...distinct.filter((w) => cached.has(w)),
      ...uncached.slice(0, maxAgeLookups),
    ];
    const walletSet = new Set(wallets);
    // Failed lookups are ABSENT from the map (not null) — those fills are
    // skipped this cycle and re-evaluated next cycle (the PK makes retries
    // free). null means "verified: no prior activity" — the freshest possible
    // wallet, which for a just-filled trade means it was born this window.
    const ages = await agesFetcher(db, wallets);
    insider = pending.filter((p) => {
      if (!walletSet.has(p.address)) return false; // over the lookup cap
      if (!(p.address in ages)) return false; // lookup failed — retry later
      const firstTs = ages[p.address];
      const ageDays =
        typeof firstTs === "number" ? (nowSec - firstTs) / 86_400 : 0;
      return ageDays <= insiderMaxAgeDays;
    });
  }

  const all = [...echo, ...splitter, ...insider];
  const inserted = recordEvidence(db, all, nowSec);
  // 按合单的并列读数(拆单聚合 P23):同一个窗口,只记录,不进证据表。放在证据写完之后、自己
  // 兜底:这一步出错不影响证据,也不影响这一轮的返回值。
  try {
    const rule =
      opts.orderRule ??
      (({ gapSec, maxSpanSec }) => ({ gapSec, maxSpanSec }))(
        getOrderEngineConfig(db),
      );
    recordOrderCompare(
      db,
      [
        ...compareSplitterByOrder(trades, rule),
        ...compareInsiderByOrder(trades, smartTags, rule),
      ],
      nowSec,
    );
  } catch (e) {
    console.error("[discovery] order compare failed", e);
  }
  if (all.length > 0) {
    console.log(
      `[discovery] firehose evidence: echo ${echo.length} · splitter ${splitter.length} · insider ${insider.length} — ${inserted} new/refreshed row(s)`,
    );
  }
  return { evidence: all.length, inserted };
}
