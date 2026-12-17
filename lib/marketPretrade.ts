import { COMPARE_QUOTE_FRESH_SEC } from "./compareRules";
import type { DB } from "./db";
import { FLOW_BUCKET, FLOW_MID_USD } from "./flowBuckets";
import type { HoldersResult } from "./holdersService";
import { kalshiMid } from "./kalshi";
import { pmSideMid } from "./kalshiPairing";
import type { ParsedBook } from "./marketBook";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
import { HOUR_SEC, hourOf } from "./seriesRollup";
import {
  aggregateHoldings,
  fromDb,
  ROW_MAX_AGE_SEC,
  SELECT_COLS,
  STALE_AFTER_SEC,
  type DbRow,
} from "./smartPositions";
import { tailEntry, tailLead } from "./yieldRules";

// 市场筹码条(Y22 / T11,2026-12-17):市场卡最上面一屏,下单前要看的几个读数放在一起。
//
// 读数和来源,全是站里已经有的东西,不新增上游路由:
//   - 聪明钱两边:smart_positions 最新快照(往前 3 小时内的行,和持仓榜同一份,
//     lib/smartPositions.ts 的 aggregateHoldings,一个钱包只算一边,对冲两边都不算)。
//     快照有、这个市场没人持有 → 两边都是 0 个钱包(页面写「池内没人持有」);
//     从没拍过快照 → null。
//   - 鲸鱼 24 小时净买入:series_flow_1h 里单笔 ≥ $10,000 的两档(2、3),近 24 个读全了的
//     整点小时(series_flow_hour.through 盖住整小时的才算),只从这个市场进字典那一小时算起。
//     买第一个结果和卖第二个结果都算「押第一个结果」,反过来算「押第二个结果」。
//     不在字典里、或者一个读全了的小时都没有 → null。
//   - 前十大持有人占未平仓量:持仓透视那一份(lib/holdersService.ts,2 分钟共享缓存)的
//     topShareOfOi。
//   - 每边多少持仓在水下:同一份名单,市场卡 03 段成本分布的同一个算法(underwater 的
//     share = 有成本价的份额里均价高于现价的占比)。已结算的市场不算。
//   - 上下 2 分钱内的盘口深度:第一个结果的 CLOB 盘口(lib/marketBook.ts,15 秒缓存),
//     以买一卖一的中点为准,买单取价不低于中点 − 2¢ 的、卖单取价不高于中点 + 2¢ 的,
//     按价 × 份额加成美元。只有一边有挂单时以那一边的最优价为准。
//   - 到期年化:/yield 尾盘表同一个函数(lib/yieldRules.ts 的 tailEntry,含吃单手续费、
//     单利):只有领先一边到 90¢ 的市场才算;读行情快照 market_latest。
//   - 和 Kalshi 的价差:cross_pair 里有配对、30 分钟内读过报价的才有。**只在站内**,
//     对外接口不带(和 /compare 的约定一致)。
//   - 结算风险分(T12)上线并公开之后才加进来,现在没有这一格。
//
// 持有人名单和盘口要打上游。市场卡的纪律是「点了才读」:站内接口默认只给本地读数,带
// live=1 才读这两样;对外接口一次全给。两样各自读不到只影响各自那一格(unavailable 里写
// 原因),不会让整个响应失败。
//
// 只是展示:不发信号、不进战绩、不改任何公开数字。

/** 一次「全读」(持有人名单 2 + 盘口 1)的上游开销;站内和对外共用全站上限 market-pretrade。 */
export const PRETRADE_LIMITS = { perIp: 30, global: 120, cost: 3 };
/** 盘口深度看中点上下多少(价格单位)。 */
export const PRETRADE_DEPTH_RANGE = 0.02;
/** 鲸鱼净买入数单笔不小于这个数的成交(series_flow_1h 的 2、3 档)。 */
export const PRETRADE_WHALE_MIN_USD = FLOW_MID_USD;
/** 鲸鱼净买入回看多少个整点小时。 */
export const PRETRADE_FLOW_HOURS = 24;

export type PretradeReading =
  | "smartMoney"
  | "whaleFlow24h"
  | "topHolders"
  | "underwater"
  | "depth"
  | "yieldToEnd";

/**
 * 一格为什么是空的。开放集:
 *   no_snapshot     聪明钱持仓从没拍过快照
 *   not_tracked     这个市场不在资金流字典里(没进过成交前 1,000)
 *   no_whole_hours  近 24 小时一个读全了的整点小时都没有
 *   not_read        站内默认不读上游,点一下才读
 *   upstream_failed 这次没从上游读到
 *   no_open_interest 未平仓量读不到,或和名单对不上
 *   settled         已结算
 *   not_in_snapshot 不在行情快照里(成交额排不进前 1,000,或者最近两轮没见到)
 *   no_end_time     没写结束时间
 *   not_tail        两边都不到 90¢,不算尾盘年化
 *   past_end        已经过了写明的结束时间,在等结算
 *   no_entry        领先一边没有卖一、或者买进价已到 $1
 */
export interface PretradeMissing {
  reading: PretradeReading;
  reason: string;
}

export interface PretradeSmartSide {
  outcomeIndex: 0 | 1;
  outcome: string | null;
  wallets: number;
  valueUsd: number;
}

export interface PretradeSmartMoney {
  /** 这份读数用的那张快照的时刻。 */
  snapshotAt: number;
  /** 快照比 3 小时还旧。 */
  stale: boolean;
  /** 两边各一行(第一个结果在前),没人押的一边是 0。 */
  sides: PretradeSmartSide[];
  /** 第一个结果占两边市值的比例;两边都是 0 时 null。 */
  valueShare0: number | null;
  /** 第一个结果占两边人数的比例;两边都没人时 null。 */
  walletShare0: number | null;
  /** 两边都有仓、算成对冲、哪边都不算的钱包数。 */
  hedged: number;
}

export interface PretradeWhaleFlow {
  /** 单笔下限(美元)。 */
  minUsd: number;
  /** 算进来的整点小时数(最多 24)。 */
  hours: number;
  /** 押第一个结果的金额(买第一个 + 卖第二个)、押第二个结果的金额。 */
  toward0Usd: number;
  toward1Usd: number;
  /** toward0Usd − toward1Usd。 */
  netUsd: number;
  fills: number;
}

export interface PretradeTopHolders {
  topN: number;
  /** 前 topN 名(两边合并、按钱包计现值)占未平仓量。 */
  shareOfOi: number;
  openInterestUsd: number;
}

export interface PretradeUnderwater {
  outcomeIndex: number | null;
  outcome: string | null;
  /** 有成本价的份额里均价高于现价的占比;一个有成本价的都没有、或者没有现价是 null。 */
  share: number | null;
  /** 水下的人数。 */
  holders: number;
  /** 名单是不是只到前 N 名(上游给满了)。 */
  capped: boolean;
}

export interface PretradeDepth {
  outcomeIndex: number;
  outcome: string | null;
  range: number;
  /** 量深度用的中点;两边都没挂单是 null(那时两个金额都是 0)。 */
  mid: number | null;
  bestBid: number | null;
  bestAsk: number | null;
  bidUsd: number;
  askUsd: number;
  fetchedAt: number;
}

export interface PretradeYield {
  outcomeIndex: 0 | 1;
  outcome: string | null;
  /** 买进价(领先一边的卖一)。 */
  entry: number;
  /** 一股的吃单手续费;开了收费、费率读不懂是 null。 */
  feePerShare: number | null;
  /** 拿到结算的收益率(扣过手续费)。 */
  ret: number | null;
  /** 单利年化。 */
  apr: number | null;
  endTs: number;
}

export interface PretradeKalshi {
  outcomeIndex: 0 | 1;
  label: string;
  ticker: string;
  pmPrice: number | null;
  kalshiPrice: number | null;
  /** Kalshi − Polymarket(0–1 的价格差);一边没价是 null。 */
  gap: number | null;
  quotedAt: number;
}

export interface MarketPretrade {
  conditionId: string;
  closed: boolean;
  outcomes: string[];
  smartMoney: PretradeSmartMoney | null;
  whaleFlow24h: PretradeWhaleFlow | null;
  topHolders: PretradeTopHolders | null;
  underwater: PretradeUnderwater[] | null;
  depth: PretradeDepth | null;
  yieldToEnd: PretradeYield | null;
  unavailable: PretradeMissing[];
}

/** 站内 /api/market/[cid]/pretrade 的响应:对外那一份加上 Kalshi 价差和这次读没读上游。 */
/** 结算风险分(T12):只在公开开关 settle_risk_public 开着时出现在站内筹码条。 */
export interface PretradeSettleRisk {
  tier: "low" | "mid" | "high";
  score: number;
  /** 得分的因素(0 分的不列),factor 是 clarify / dispute / category / time / exit。 */
  factors: { factor: string; points: number }[];
  computedAt: number;
}

export interface SitePretradeResponse extends MarketPretrade {
  kalshi: PretradeKalshi[];
  /** 开关关着时没有这个字段。 */
  settleRisk?: PretradeSettleRisk;
  live: boolean;
  readAt: number;
}

// ---------------------------------------------------------------- 本地读数

const round4 = (v: number): number => Math.round(v * 10_000) / 10_000;

interface LatestRow {
  condition_id: string;
  seen_at: number;
  outcome0: string | null;
  outcome1: string | null;
  price: number | null;
  price1: number | null;
  last_trade: number | null;
  bid: number | null;
  ask: number | null;
  end_ts: number | null;
  accepting: number;
  short_window: number;
  fees_enabled: number;
  fee_rate: number | null;
  fee_exponent: number | null;
}

/** 行情快照里这个市场最近两轮内的一行;不在就是 null。 */
export function readLatestRow(db: DB, cid: string): LatestRow | null {
  const head = db
    .prepare("SELECT MAX(seen_at) AS at FROM market_latest")
    .get() as { at: number | null };
  if (head.at == null) return null;
  const row = db
    .prepare(
      `SELECT condition_id, seen_at, outcome0, outcome1, price, price1, last_trade,
              bid, ask, end_ts, accepting, short_window, fees_enabled, fee_rate,
              fee_exponent
         FROM market_latest WHERE condition_id = ? AND seen_at >= ?`,
    )
    .get(cid, head.at - LATEST_FRESH_SEC) as LatestRow | undefined;
  return row ?? null;
}

export function readSmartMoney(
  db: DB,
  cid: string,
  nowSec: number,
): PretradeSmartMoney | null {
  const head = db
    .prepare("SELECT MAX(fetched_at) AS ts FROM smart_positions")
    .get() as { ts: number | null };
  if (head.ts == null) return null;
  const rows = (
    db
      .prepare(
        `SELECT ${SELECT_COLS} FROM smart_positions
          WHERE condition_id = ? AND fetched_at >= ?`,
      )
      .all(cid, head.ts - ROW_MAX_AGE_SEC) as DbRow[]
  ).map(fromDb);
  const market = aggregateHoldings(rows)[0] ?? null;
  const names: [string | null, string | null] = [null, null];
  for (const r of rows) {
    if (r.outcome && !names[r.outcomeIndex]) names[r.outcomeIndex] = r.outcome;
  }
  const side = (i: 0 | 1): PretradeSmartSide => {
    const s = market?.sides.find((x) => x.outcomeIndex === i);
    return {
      outcomeIndex: i,
      outcome: s?.outcome || names[i],
      wallets: s?.walletCount ?? 0,
      valueUsd: Math.round(s?.valueUsd ?? 0),
    };
  };
  const sides = [side(0), side(1)];
  const value = sides[0].valueUsd + sides[1].valueUsd;
  const wallets = sides[0].wallets + sides[1].wallets;
  return {
    snapshotAt: head.ts,
    stale: nowSec - head.ts > STALE_AFTER_SEC,
    sides,
    valueShare0: value > 0 ? round4(sides[0].valueUsd / value) : null,
    walletShare0: wallets > 0 ? round4(sides[0].wallets / wallets) : null,
    hedged: market?.hedged.length ?? 0,
  };
}

export function readWhaleFlow(
  db: DB,
  cid: string,
  nowSec: number,
  windowHours: number = PRETRADE_FLOW_HOURS,
): { flow: PretradeWhaleFlow | null; reason: string | null } {
  const m = db
    .prepare("SELECT id, first_seen FROM series_market WHERE condition_id = ?")
    .get(cid) as { id: number; first_seen: number } | undefined;
  if (!m) return { flow: null, reason: "not_tracked" };
  const end = hourOf(nowSec);
  const start = Math.max(end - windowHours * HOUR_SEC, hourOf(m.first_seen));
  const hours = (
    db
      .prepare(
        `SELECT ts FROM series_flow_hour
          WHERE ts >= ? AND ts < ? AND through >= ts + ${HOUR_SEC}`,
      )
      .all(start, end) as { ts: number }[]
  ).map((r) => r.ts);
  if (hours.length === 0) return { flow: null, reason: "no_whole_hours" };
  const whole = new Set(hours);
  let toward0 = 0;
  let toward1 = 0;
  let fills = 0;
  for (const r of db
    .prepare(
      `SELECT ts, SUM(buy0 + sell1) AS t0, SUM(sell0 + buy1) AS t1, SUM(n) AS n
         FROM series_flow_1h
        WHERE market_id = ? AND ts >= ? AND ts < ? AND bucket IN (?, ?)
        GROUP BY ts`,
    )
    .all(m.id, start, end, FLOW_BUCKET.mid, FLOW_BUCKET.large) as {
    ts: number;
    t0: number;
    t1: number;
    n: number;
  }[]) {
    if (!whole.has(r.ts)) continue;
    toward0 += r.t0;
    toward1 += r.t1;
    fills += r.n;
  }
  return {
    flow: {
      minUsd: PRETRADE_WHALE_MIN_USD,
      hours: hours.length,
      toward0Usd: toward0,
      toward1Usd: toward1,
      netUsd: toward0 - toward1,
      fills,
    },
    reason: null,
  };
}

export function yieldReading(
  row: LatestRow | null,
  nowSec: number,
): { y: PretradeYield | null; reason: string | null } {
  if (!row) return { y: null, reason: "not_in_snapshot" };
  if (row.end_ts == null) return { y: null, reason: "no_end_time" };
  const input = {
    price: row.price,
    price1: row.price1,
    bid: row.bid,
    ask: row.ask,
    endTs: row.end_ts,
    // 是否收单、是不是短周期盘这里不拦:筹码条只问「现在买进拿到结算年化多少」。
    accepting: true,
    shortWindow: false,
    feesEnabled: row.fees_enabled === 1,
    feeRate: row.fee_rate,
    feeExponent: row.fee_exponent,
  };
  if (!tailLead(input)) return { y: null, reason: "not_tail" };
  const e = tailEntry(input, nowSec);
  if (!e) return { y: null, reason: "no_entry" };
  if (e.secs <= 0) return { y: null, reason: "past_end" };
  return {
    y: {
      outcomeIndex: e.side,
      outcome: e.side === 0 ? row.outcome0 : row.outcome1,
      entry: e.entry,
      feePerShare: e.fee,
      ret: e.ret,
      apr: e.apr,
      endTs: row.end_ts,
    },
    reason: null,
  };
}

/** Kalshi 配对(站内专用)。 */
export function readKalshiGap(
  db: DB,
  cid: string,
  row: LatestRow | null,
  nowSec: number,
): PretradeKalshi[] {
  if (!row || row.accepting !== 1) return [];
  const pairs = db
    .prepare(
      `SELECT side, pm_label, kind, ticker, kalshi_label, yes_bid, yes_ask,
              last_price, quoted_at
         FROM cross_pair WHERE condition_id = ? AND quoted_at >= ?
        ORDER BY side`,
    )
    .all(cid, nowSec - COMPARE_QUOTE_FRESH_SEC) as {
    side: number;
    pm_label: string;
    kind: string;
    ticker: string;
    kalshi_label: string | null;
    yes_bid: number | null;
    yes_ask: number | null;
    last_price: number | null;
    quoted_at: number;
  }[];
  return pairs.map((p) => {
    const side: 0 | 1 = p.side === 1 ? 1 : 0;
    const pm = pmSideMid(
      {
        bid: row.bid,
        ask: row.ask,
        price: row.price,
        lastTrade: row.last_trade,
      },
      side,
    ).mid;
    const k = kalshiMid({
      yesBid: p.yes_bid,
      yesAsk: p.yes_ask,
      lastPrice: p.last_price,
    });
    // Yes/No 市场比的是 Yes(question);两个结果各有名字的比那一个结果。都写结果名,
    // 问题本身就是页头的标题,不重复。
    const label =
      (side === 0 ? row.outcome0 : row.outcome1) ??
      (p.kind === "outcome" ? p.pm_label : "Yes");
    return {
      outcomeIndex: side,
      label,
      ticker: p.ticker,
      pmPrice: pm,
      kalshiPrice: k,
      gap:
        pm != null && k != null ? Math.round((k - pm) * 10_000) / 10_000 : null,
      quotedAt: p.quoted_at,
    };
  });
}

// ---------------------------------------------------------------- 上游那两样

export function topHoldersReading(h: HoldersResult): PretradeTopHolders | null {
  if (h.topShareOfOi == null || h.openInterestUsd == null) return null;
  return {
    topN: h.topN,
    shareOfOi: h.topShareOfOi,
    openInterestUsd: h.openInterestUsd,
  };
}

/**
 * 每边水下的份额占比。和市场卡 03 段成本分布(app/market/[conditionId]/costDistribution.ts
 * 的 underwaterAt)同一条:只数有成本价的持有人,均价严格高于这一边现价的算水下。
 */
export function underwaterReading(h: HoldersResult): PretradeUnderwater[] {
  return h.sides.map((s) => {
    let known = 0;
    let under = 0;
    let holders = 0;
    for (const x of s.holders) {
      if (x.avgPrice == null || !Number.isFinite(x.avgPrice)) continue;
      if (!(x.shares > 0)) continue;
      known += x.shares;
      const avg = Math.min(1, Math.max(0, x.avgPrice));
      if (s.price != null && avg > Math.min(1, Math.max(0, s.price))) {
        under += x.shares;
        holders += 1;
      }
    }
    return {
      outcomeIndex: s.outcomeIndex,
      outcome: s.outcome,
      share: s.price != null && known > 0 ? under / known : null,
      holders,
      capped: s.capped,
    };
  });
}

/** 中点上下 range 以内两边各挂了多少钱。 */
export function depthWithin(
  book: Pick<ParsedBook, "bids" | "asks">,
  range: number = PRETRADE_DEPTH_RANGE,
): Pick<PretradeDepth, "mid" | "bestBid" | "bestAsk" | "bidUsd" | "askUsd"> {
  const bestBid = book.bids[0]?.price ?? null;
  const bestAsk = book.asks[0]?.price ?? null;
  const mid =
    bestBid != null && bestAsk != null
      ? (bestBid + bestAsk) / 2
      : (bestBid ?? bestAsk);
  if (mid == null) return { mid, bestBid, bestAsk, bidUsd: 0, askUsd: 0 };
  // 浮点:中点 ± 2¢ 正好落在档位上时要算进去。
  const lo = mid - range - 1e-9;
  const hi = mid + range + 1e-9;
  let bidUsd = 0;
  for (const l of book.bids) if (l.price >= lo) bidUsd += l.price * l.size;
  let askUsd = 0;
  for (const l of book.asks) if (l.price <= hi) askUsd += l.price * l.size;
  return {
    mid: Math.round(mid * 10_000) / 10_000,
    bestBid,
    bestAsk,
    bidUsd: Math.round(bidUsd),
    askUsd: Math.round(askUsd),
  };
}

// ---------------------------------------------------------------- 拼起来

export interface PretradeLive {
  /** 读到的持有人名单;null = 读失败。undefined = 这次没读。 */
  holders?: HoldersResult | null;
  /** 第一个结果的盘口;null = 读失败。undefined = 这次没读。 */
  book?:
    | (ParsedBook & {
        outcomeIndex: number;
        outcome: string | null;
        fetchedAt: number;
      })
    | null;
}

export function composePretrade(
  db: DB,
  cid: string,
  meta: { outcomes: string[]; closed: boolean },
  live: PretradeLive,
  nowSec: number,
): MarketPretrade {
  const unavailable: PretradeMissing[] = [];
  const miss = (reading: PretradeReading, reason: string): null => {
    unavailable.push({ reading, reason });
    return null;
  };

  const smartMoney =
    readSmartMoney(db, cid, nowSec) ?? miss("smartMoney", "no_snapshot");

  const flow = readWhaleFlow(db, cid, nowSec);
  const whaleFlow24h =
    flow.flow ?? miss("whaleFlow24h", flow.reason ?? "no_whole_hours");

  let topHolders: PretradeTopHolders | null = null;
  let underwater: PretradeUnderwater[] | null = null;
  if (live.holders === undefined) {
    miss("topHolders", "not_read");
    if (!meta.closed) miss("underwater", "not_read");
  } else if (live.holders === null) {
    miss("topHolders", "upstream_failed");
    if (!meta.closed) miss("underwater", "upstream_failed");
  } else {
    topHolders =
      topHoldersReading(live.holders) ?? miss("topHolders", "no_open_interest");
    underwater = meta.closed ? null : underwaterReading(live.holders);
  }
  if (meta.closed) miss("underwater", "settled");

  let depth: PretradeDepth | null = null;
  if (meta.closed) miss("depth", "settled");
  else if (live.book === undefined) miss("depth", "not_read");
  else if (live.book === null) miss("depth", "upstream_failed");
  else {
    depth = {
      outcomeIndex: live.book.outcomeIndex,
      outcome: live.book.outcome,
      range: PRETRADE_DEPTH_RANGE,
      ...depthWithin(live.book),
      fetchedAt: live.book.fetchedAt,
    };
  }

  let yieldToEnd: PretradeYield | null = null;
  if (meta.closed) miss("yieldToEnd", "settled");
  else {
    const y = yieldReading(readLatestRow(db, cid), nowSec);
    yieldToEnd = y.y ?? miss("yieldToEnd", y.reason ?? "not_tail");
  }

  return {
    conditionId: cid,
    closed: meta.closed,
    outcomes: meta.outcomes,
    smartMoney,
    whaleFlow24h,
    topHolders,
    underwater,
    depth,
    yieldToEnd,
    unavailable,
  };
}
