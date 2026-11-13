import { lookupWallets, type WalletLocal } from "./bigWinners";
import { ALERT_MARKET_EXPR, type DB } from "./db";
import {
  gammaJsonArray,
  gammaNumber,
  tagLabels,
  taxonomyFromLabels,
} from "./gamma";
import {
  fetchGammaPage,
  isRow,
  rowWithSlug,
  type GammaFetcher,
  type GammaRow,
} from "./gammaClient";
import { createPromiseCache } from "./promiseCache";
import { getScanWindow, SCAN_SAFE_FLOOR, type ScanWindow } from "./scanWindow";
import { loadHoldingsAggregate, STALE_AFTER_SEC } from "./smartPositions";
import { dedupKey, notionalUsd } from "./trades";
import type { Trade } from "./types";

// 事件页(第二轮 N3,2026-11-05):一个事件下的子市场并排看。选举、冠军盘这类多选项
// 事件,在这之前只能一个市场一个市场地点开市场卡。README 路线图上「事件级累计」的
// 界面就是它。五块,每块写明数据从哪来:
//
//   1. 子市场并排与价格加总 —— gamma 事件行(/events/keyset 按 slug 查,1 次,
//      进程内缓存 60 秒)。负风险事件的结果互斥、至多一个是 Yes,各市场 Yes 价加起来
//      应接近 100%;不是负风险的事件(按日期分档、同一场比赛的让分和大小分)加总没有
//      意义,不加。中间价之外再加两条可成交的:按卖一价买齐每个 Yes、按买一价卖齐 ——
//      中间价加总偏离 100%,扣掉价差往往就没了,不能读成白捡。
//   2. 24 小时大额流向 —— 扫描器的 ≥$10k 窗口(lib/scanWindow,与 /api/scan 共用一个
//      缓存)按事件的子市场切出来:每个子市场各结果的买入、卖出、净额,以及每个钱包在
//      整个事件里跨子市场的合计。这是「事件级累计」在大额尺度上的样子;单笔 $10k 以下
//      的拆单不在这个窗口里,仍按市场看 /accumulation。
//   3. 聪明钱持仓 —— 本地每小时的持仓快照(lib/smartPositions 的汇总,与 /holdings
//      同一份,零上游)。
//   4. 未平仓量 —— gamma 事件行自带的事件级读数(此刻),加本地 market_oi 每个市场
//      最近一次日快照和前一天的差(零上游)。负风险市场的读数跟着价格动,增减照给、
//      不判读法(与 /api/oi-history 同一条)。
//   5. 本站告警 —— 本地 alerts 近 30 天落在这些子市场上的(走 idx_alerts_market)。
//
// **只展示**:不发告警、不进信号和战绩,不改任何公开数字。
//
// 没接 /v2/live-volume:2026-11-05 实测它回的是每个市场开盘以来的吃单成交额(美元,
// 与 gamma 的 volumeNum 几乎逐个相等,没有时间戳),gamma 事件行里每个子市场本来就带
// 全期和 24 小时成交额,多打一个上游换不来新东西。

/** 事件短名:gamma 的 slug 只有小写字母、数字和连字符。路由先转小写再过这道闸。 */
export const EVENT_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,199}$/;

/** 路由参数 → 事件短名;不合格回 null。 */
export function normalizeEventSlug(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let s = raw.trim();
  try {
    s = decodeURIComponent(s);
  } catch {
    return null;
  }
  s = s.toLowerCase();
  return EVENT_SLUG_RE.test(s) ? s : null;
}

/** 大额流向:窗口多长、单笔下限(= 扫描器的抓取下限)。 */
export const EVENT_FLOW_HOURS = 24;
export const EVENT_FLOW_MIN_USD = SCAN_SAFE_FLOOR;
/** 跨子市场合计列几个钱包、每个钱包列几条腿。 */
export const EVENT_FLOW_WALLETS = 20;
export const EVENT_WALLET_LEGS = 6;
/** 持仓每边列几个钱包。 */
export const EVENT_HOLDERS_PER_SIDE = 5;
/** 告警:回看几天、最近列几条。 */
export const EVENT_ALERT_DAYS = 30;
export const EVENT_ALERT_LIMIT = 30;
/** 一个事件最多看这么多个子市场;再多的只计数(实测最大的事件几十个)。 */
export const EVENT_MAX_MARKETS = 300;
/** 站内页与对外端点共用的限流(每分钟):一次冷读 = 1 次 gamma + 共享窗口。 */
export const EVENT_LIMITS = { perIp: 60, global: 300 };

/** 响应里回显的口径数字(站内页与对外端点同一份)。 */
export function eventRules() {
  return {
    flowHours: EVENT_FLOW_HOURS,
    flowMinUsd: EVENT_FLOW_MIN_USD,
    flowWallets: EVENT_FLOW_WALLETS,
    walletLegs: EVENT_WALLET_LEGS,
    holdersPerSide: EVENT_HOLDERS_PER_SIDE,
    alertDays: EVENT_ALERT_DAYS,
    alertLimit: EVENT_ALERT_LIMIT,
    maxMarkets: EVENT_MAX_MARKETS,
  };
}

const EVENT_CACHE_TTL_MS = 60_000;
/** slug 是调用方给的文本,缓存键要有上限(与 lib/promiseCache 的 max 同一条理由)。 */
const EVENT_CACHE_MAX = 300;
/** SQLite 一条语句的绑定参数,分批时每批最多这么多个。 */
const SQL_CHUNK = 400;

// ---------------------------------------------------------------- gamma 事件

export interface EventMarket {
  conditionId: string; // 小写
  question: string;
  /** 事件里这一档的短名(gamma groupItemTitle);没有就用问题本身。 */
  label: string;
  slug: string | null;
  active: boolean;
  closed: boolean;
  outcomes: string[];
  /** 与 outcomes 同序;gamma 的 outcomePrices(Yes 那本盘口的中间价)。缺的为 null。 */
  prices: (number | null)[];
  /** 第一个结果(Yes)那本盘口的买一、卖一、最近成交价与 24 小时价格变动。 */
  bestBid: number | null;
  bestAsk: number | null;
  lastTradePrice: number | null;
  dayChange: number | null;
  volume24hUsd: number | null;
  volumeUsd: number | null;
  liquidityUsd: number | null;
  endDate: string | null;
  /** 第一个结果的 CLOB token(gamma clobTokenIds[0]);没有是 null。站内走势用,不进对外投影。 */
  token0: string | null;
}

export interface GammaEvent {
  id: string | null;
  slug: string;
  title: string;
  /** 负风险事件:结果互斥,至多一个是 Yes。 */
  negRisk: boolean;
  active: boolean;
  closed: boolean;
  endDate: string | null;
  volume24hUsd: number | null;
  volumeUsd: number | null;
  liquidityUsd: number | null;
  /** gamma 事件行的事件级未平仓量(此刻)。 */
  openInterestUsd: number | null;
  category: string | null;
  subcategory: string | null;
  /** 有 conditionId 的子市场:没结束的在前,按第一个结果的价格从高到低。 */
  markets: EventMarket[];
  /** 列在事件里、还没有 conditionId 的占位(负风险事件预留的结果):只计数。 */
  placeholders: number;
  /** 超过 EVENT_MAX_MARKETS 没看的子市场。 */
  overflow: number;
}

const CID_RE = /^0x[0-9a-f]{64}$/;

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v : null;

/** 0–1 的价格;越界或不是数 → null。 */
function price(v: unknown): number | null {
  const n = gammaNumber(v);
  return n != null && n >= 0 && n <= 1 ? n : null;
}

/** 美元金额;负数或不是数 → null。 */
function usd(v: unknown): number | null {
  const n = gammaNumber(v);
  return n != null && n >= 0 ? n : null;
}

function parseMarket(m: GammaRow): EventMarket | null {
  const conditionId =
    typeof m.conditionId === "string" ? m.conditionId.toLowerCase() : "";
  if (!CID_RE.test(conditionId)) return null;
  const question = str(m.question) ?? "";
  const outcomes = gammaJsonArray(m.outcomes).map(String);
  const rawPrices = gammaJsonArray(m.outcomePrices);
  return {
    conditionId,
    question,
    label: str(m.groupItemTitle) ?? question,
    slug: str(m.slug),
    active: m.active === true,
    closed: m.closed === true,
    outcomes,
    prices: outcomes.map((_, i) => price(rawPrices[i])),
    bestBid: price(m.bestBid),
    bestAsk: price(m.bestAsk),
    lastTradePrice: price(m.lastTradePrice),
    dayChange: gammaNumber(m.oneDayPriceChange),
    volume24hUsd: usd(m.volume24hr),
    volumeUsd: usd(m.volumeNum) ?? usd(m.volume),
    liquidityUsd: usd(m.liquidityNum) ?? usd(m.liquidity),
    endDate: str(m.endDate),
    token0: str(gammaJsonArray(m.clobTokenIds).map(String)[0]),
  };
}

function compareMarkets(a: EventMarket, b: EventMarket): number {
  if (a.closed !== b.closed) return a.closed ? 1 : -1;
  const pa = a.prices[0] ?? -1;
  const pb = b.prices[0] ?? -1;
  return (
    pb - pa ||
    (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0) ||
    a.label.localeCompare(b.label)
  );
}

/** 纯函数:gamma 事件行 → 事件。没有 slug 的行回 null。 */
export function parseGammaEvent(row: GammaRow): GammaEvent | null {
  const slug = str(row.slug);
  if (!slug) return null;
  const raw = Array.isArray(row.markets) ? row.markets.filter(isRow) : [];
  const seen = new Set<string>();
  const parsed: EventMarket[] = [];
  let placeholders = 0;
  for (const m of raw) {
    const market = parseMarket(m);
    if (!market) {
      placeholders++;
      continue;
    }
    if (seen.has(market.conditionId)) continue;
    seen.add(market.conditionId);
    parsed.push(market);
  }
  parsed.sort(compareMarkets);
  const markets = parsed.slice(0, EVENT_MAX_MARKETS);
  // 事件行自己的 negRisk 优先;没有这个字段时看子市场是不是全都标了。
  const negRisk =
    typeof row.negRisk === "boolean"
      ? row.negRisk || row.enableNegRisk === true
      : row.enableNegRisk === true ||
        (raw.length > 0 && raw.every((m) => m.negRisk === true));
  const tax = taxonomyFromLabels(tagLabels(row.tags));
  return {
    id: row.id == null ? null : String(row.id),
    slug,
    title: str(row.title) ?? slug,
    negRisk,
    active: row.active === true,
    closed: row.closed === true,
    endDate: str(row.endDate),
    volume24hUsd: usd(row.volume24hr),
    volumeUsd: usd(row.volume),
    liquidityUsd: usd(row.liquidity),
    openInterestUsd: usd(row.openInterest),
    category: tax?.category || null,
    subcategory: tax?.subcategory || null,
    markets,
    placeholders,
    overflow: parsed.length - markets.length,
  };
}

const eventCache = createPromiseCache<GammaEvent | null>(
  EVENT_CACHE_TTL_MS,
  EVENT_CACHE_MAX,
);

/**
 * 按 slug 取一个 gamma 事件:/events/keyset 不带 closed 时开着的和已结束的都回,
 * 一次就够。没有这个事件回 null(也缓存 60 秒:有人反复打一个不存在的 slug,
 * 上游只挨一次)。上游失败抛,不缓存。
 */
export function fetchGammaEvent(
  slug: string,
  fetcher?: GammaFetcher,
): Promise<GammaEvent | null> {
  const load = async () => {
    const { rows } = await fetchGammaPage(
      "events",
      { slug },
      { label: "eventPage", fetcher },
    );
    const row = rowWithSlug(rows, slug);
    return row ? parseGammaEvent(row) : null;
  };
  // 测试注入的 fetcher 不进进程缓存,免得用例之间串数据。
  return fetcher ? load() : eventCache(slug, load);
}

// ---------------------------------------------------------------- 价格加总

export interface PriceSum {
  /** 负风险事件、且至少两个没结束的子市场有价格,才加总。 */
  applicable: boolean;
  /** 进了加总的子市场数(没结束、第一个结果有价格)。 */
  markets: number;
  /** 各子市场 Yes 中间价之和(1 = 100%)。 */
  mid: number | null;
  /** 按卖一价把每个 Yes 买一股的总价;有市场缺卖一或买一时为 null。 */
  ask: number | null;
  /** 按买一价把每个 Yes 卖一股的总收入;同上。 */
  bid: number | null;
  /** 进了加总、但盘口缺买一或卖一的子市场数。 */
  missingQuotes: number;
}

export function priceSum(ev: GammaEvent): PriceSum {
  const open = ev.markets.filter((m) => !m.closed && m.prices[0] != null);
  if (!ev.negRisk || open.length < 2) {
    return {
      applicable: false,
      markets: open.length,
      mid: null,
      ask: null,
      bid: null,
      missingQuotes: 0,
    };
  }
  let mid = 0;
  let ask = 0;
  let bid = 0;
  let missing = 0;
  for (const m of open) {
    mid += m.prices[0] as number;
    if (m.bestAsk == null || m.bestBid == null) {
      missing++;
      continue;
    }
    ask += m.bestAsk;
    bid += m.bestBid;
  }
  return {
    applicable: true,
    markets: open.length,
    mid,
    ask: missing > 0 ? null : ask,
    bid: missing > 0 ? null : bid,
    missingQuotes: missing,
  };
}

// ---------------------------------------------------------------- 大额流向

export interface FlowOutcome {
  outcome: string;
  outcomeIndex: number;
  fills: number;
  buyUsd: number;
  sellUsd: number;
  /** 买入 − 卖出(现金流口径)。 */
  netUsd: number;
}

export interface MarketFlow {
  fills: number;
  buyUsd: number;
  sellUsd: number;
  /** 按 |净额| 从大到小。 */
  outcomes: FlowOutcome[];
}

export interface FlowLeg extends FlowOutcome {
  conditionId: string;
  lastTs: number;
}

export interface FlowWallet {
  wallet: string; // 小写
  fills: number;
  /** 碰了几个子市场。 */
  markets: number;
  buyUsd: number;
  sellUsd: number;
  netUsd: number;
  lastTs: number;
  /** 按 |净额| 从大到小;调用方截取。 */
  legs: FlowLeg[];
}

export interface EventFlow {
  fills: number;
  buyUsd: number;
  sellUsd: number;
  walletCount: number;
  byMarket: Map<string, MarketFlow>;
  /** 按买入 + 卖出从大到小,全部钱包;调用方截取。 */
  wallets: FlowWallet[];
}

const byAbsNet = (a: FlowOutcome, b: FlowOutcome) =>
  Math.abs(b.netUsd) - Math.abs(a.netUsd) || a.outcomeIndex - b.outcomeIndex;

/**
 * 纯函数:窗口里落在这些子市场上的成交 → 每个子市场、每个钱包的合计。同一笔
 * 成交按 lib/trades 的去重键只算一次(深扫两边合并时可能重复)。
 */
export function eventFlow(trades: Trade[], cids: Set<string>): EventFlow {
  const seen = new Set<string>();
  const markets = new Map<string, Map<number, FlowOutcome>>();
  const marketFills = new Map<string, number>();
  const wallets = new Map<string, Map<string, FlowLeg>>();
  let fills = 0;
  let buyUsd = 0;
  let sellUsd = 0;
  for (const t of trades) {
    const cid = t.conditionId.toLowerCase();
    if (!cids.has(cid)) continue;
    const k = dedupKey(t);
    if (seen.has(k)) continue;
    seen.add(k);
    const amount = notionalUsd(t);
    const buy = t.side === "BUY";
    fills++;
    if (buy) buyUsd += amount;
    else sellUsd += amount;
    marketFills.set(cid, (marketFills.get(cid) ?? 0) + 1);

    let outcomes = markets.get(cid);
    if (!outcomes) markets.set(cid, (outcomes = new Map()));
    let o = outcomes.get(t.outcomeIndex);
    if (!o) {
      o = {
        outcome: t.outcome,
        outcomeIndex: t.outcomeIndex,
        fills: 0,
        buyUsd: 0,
        sellUsd: 0,
        netUsd: 0,
      };
      outcomes.set(t.outcomeIndex, o);
    }
    o.fills++;
    if (buy) o.buyUsd += amount;
    else o.sellUsd += amount;
    o.netUsd = o.buyUsd - o.sellUsd;

    const w = t.proxyWallet.toLowerCase();
    let legs = wallets.get(w);
    if (!legs) wallets.set(w, (legs = new Map()));
    const legKey = `${cid}:${t.outcomeIndex}`;
    let leg = legs.get(legKey);
    if (!leg) {
      leg = {
        conditionId: cid,
        outcome: t.outcome,
        outcomeIndex: t.outcomeIndex,
        fills: 0,
        buyUsd: 0,
        sellUsd: 0,
        netUsd: 0,
        lastTs: t.timestamp,
      };
      legs.set(legKey, leg);
    }
    leg.fills++;
    if (buy) leg.buyUsd += amount;
    else leg.sellUsd += amount;
    leg.netUsd = leg.buyUsd - leg.sellUsd;
    leg.lastTs = Math.max(leg.lastTs, t.timestamp);
  }

  const byMarket = new Map<string, MarketFlow>();
  for (const [cid, outcomes] of markets) {
    const list = [...outcomes.values()].sort(byAbsNet);
    byMarket.set(cid, {
      fills: marketFills.get(cid) ?? 0,
      buyUsd: list.reduce((s, o) => s + o.buyUsd, 0),
      sellUsd: list.reduce((s, o) => s + o.sellUsd, 0),
      outcomes: list,
    });
  }

  const walletRows: FlowWallet[] = [...wallets].map(([wallet, legMap]) => {
    const legs = [...legMap.values()].sort(byAbsNet);
    const buy = legs.reduce((s, l) => s + l.buyUsd, 0);
    const sell = legs.reduce((s, l) => s + l.sellUsd, 0);
    return {
      wallet,
      fills: legs.reduce((s, l) => s + l.fills, 0),
      markets: new Set(legs.map((l) => l.conditionId)).size,
      buyUsd: buy,
      sellUsd: sell,
      netUsd: buy - sell,
      lastTs: Math.max(...legs.map((l) => l.lastTs)),
      legs,
    };
  });
  walletRows.sort(
    (a, b) =>
      b.buyUsd + b.sellUsd - (a.buyUsd + a.sellUsd) ||
      b.lastTs - a.lastTs ||
      (a.wallet < b.wallet ? -1 : 1),
  );
  return {
    fills,
    buyUsd,
    sellUsd,
    walletCount: walletRows.length,
    byMarket,
    wallets: walletRows,
  };
}

// ---------------------------------------------------------------- 本地三块

/** 把 ids 按 SQL_CHUNK 分批,每批跑一次 run(占位符串, 这一批)。 */
function inChunks<T>(
  ids: string[],
  run: (placeholders: string, chunk: string[]) => T[],
): T[] {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += SQL_CHUNK) {
    const chunk = ids.slice(i, i + SQL_CHUNK);
    out.push(...run(chunk.map(() => "?").join(","), chunk));
  }
  return out;
}

export interface HoldingWallet {
  wallet: string;
  name: string | null;
  valueUsd: number;
  avgPrice: number | null;
}

export interface MarketHoldingSide {
  outcomeIndex: number;
  outcome: string;
  walletCount: number;
  valueUsd: number;
  avgPrice: number | null;
  curPrice: number | null;
  unrealizedUsd: number;
  /** 市值最大的前 EVENT_HOLDERS_PER_SIDE 个。 */
  wallets: HoldingWallet[];
}

export interface MarketHoldings {
  /** 有人头的一边,人多的在前(持仓榜同一个排序)。 */
  sides: MarketHoldingSide[];
  /** 两边仓位差不多大、不算在任何一边的钱包数。 */
  hedgedWallets: number;
}

export interface EventHoldings {
  /** 最近一次快照;null = 还没拍过。 */
  snapshotAt: number | null;
  stale: boolean;
  /** 在这个事件任一子市场任一边算了人头的池内钱包(去重)。 */
  walletCount: number;
  valueUsd: number;
  byMarket: Map<string, MarketHoldings>;
}

/** 持仓榜的汇总(本地快照)切出这些子市场。零上游。 */
export function readEventHoldings(
  db: DB,
  cids: Set<string>,
  nowSec: number,
): EventHoldings {
  const agg = loadHoldingsAggregate(db);
  const byMarket = new Map<string, MarketHoldings>();
  const wallets = new Set<string>();
  let valueUsd = 0;
  for (const m of agg.markets) {
    const cid = m.conditionId.toLowerCase();
    if (!cids.has(cid)) continue;
    const sides: MarketHoldingSide[] = m.sides.map((s) => {
      for (const w of s.wallets) wallets.add(w.wallet.toLowerCase());
      valueUsd += s.valueUsd;
      return {
        outcomeIndex: s.outcomeIndex,
        outcome: s.outcome,
        walletCount: s.walletCount,
        valueUsd: s.valueUsd,
        avgPrice: s.avgPrice,
        curPrice: s.curPrice,
        unrealizedUsd: s.unrealizedUsd,
        wallets: s.wallets.slice(0, EVENT_HOLDERS_PER_SIDE).map((w) => ({
          wallet: w.wallet.toLowerCase(),
          name: w.name,
          valueUsd: w.valueUsd,
          avgPrice: w.avgPrice,
        })),
      };
    });
    byMarket.set(cid, { sides, hedgedWallets: m.hedged.length });
  }
  return {
    snapshotAt: agg.snapshotAt,
    stale: agg.snapshotAt != null && nowSec - agg.snapshotAt > STALE_AFTER_SEC,
    walletCount: wallets.size,
    valueUsd,
    byMarket,
  };
}

export interface MarketOi {
  /** 这个市场最近一次读数的快照日(UTC)。 */
  snapDay: string;
  valueUsd: number;
  readAt: number;
  /** 与前一天快照的差;前一天没有读数为 null。 */
  changeUsd: number | null;
}

export interface EventOi {
  /** 全站最近一次快照的日子;还没拍过为 null。 */
  latestSnapDay: string | null;
  byMarket: Map<string, MarketOi>;
}

const dayBefore = (day: string): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000)
    .toISOString()
    .slice(0, 10);

/** 本地 market_oi:每个子市场近 7 天里最近一次读数,和它前一天的差。零上游。 */
export function readEventOi(db: DB, cids: Set<string>): EventOi {
  const head = db.prepare("SELECT MAX(snap_day) AS d FROM market_oi").get() as {
    d: string | null;
  };
  const byMarket = new Map<string, MarketOi>();
  if (head.d == null || cids.size === 0) {
    return { latestSnapDay: head.d, byMarket };
  }
  let from = head.d;
  for (let i = 0; i < 7; i++) from = dayBefore(from);
  const rows = inChunks(
    [...cids],
    (qs, chunk) =>
      db
        .prepare(
          `SELECT condition_id, snap_day, value, read_at FROM market_oi
          WHERE condition_id IN (${qs}) AND snap_day >= ?
          ORDER BY snap_day DESC`,
        )
        .all(...chunk, from) as {
        condition_id: string;
        snap_day: string;
        value: number;
        read_at: number;
      }[],
  );
  const byCid = new Map<string, Map<string, (typeof rows)[number]>>();
  for (const r of rows) {
    const cid = r.condition_id.toLowerCase();
    let days = byCid.get(cid);
    if (!days) byCid.set(cid, (days = new Map()));
    if (!days.has(r.snap_day)) days.set(r.snap_day, r);
  }
  for (const [cid, days] of byCid) {
    const latest = [...days.values()].sort((a, b) =>
      a.snap_day < b.snap_day ? 1 : -1,
    )[0];
    const prev = days.get(dayBefore(latest.snap_day));
    byMarket.set(cid, {
      snapDay: latest.snap_day,
      valueUsd: latest.value,
      readAt: latest.read_at,
      changeUsd: prev ? latest.value - prev.value : null,
    });
  }
  return { latestSnapDay: head.d, byMarket };
}

export interface EventAlert {
  id: number;
  /** large / smart / consensus / cohort …(开放集)。 */
  type: string;
  createdAt: number;
  conditionId: string;
  title: string;
  outcome: string;
  side: string;
  usd: number;
  /** 单笔成交价;共识 / 同批是那一组的买入均价。 */
  price: number | null;
  /** 单笔类告警的钱包;共识 / 同批为 null。 */
  wallet: string | null;
  /** 共识 / 同批的钱包数;单笔类为 null。 */
  walletCount: number | null;
}

export interface EventAlerts {
  days: number;
  total: number;
  /** 按 type 计数(键是开放集)。 */
  byType: Record<string, number>;
  byMarket: Map<string, number>;
  /** 最新在前,最多 EVENT_ALERT_LIMIT 条。 */
  recent: EventAlert[];
}

const GROUP_TYPES = new Set(["consensus", "cohort"]);

function parseAlert(r: {
  id: number;
  type: string | null;
  payload: string | null;
  created_at: number;
  cid: string;
}): EventAlert {
  let p: Record<string, unknown> = {};
  try {
    const parsed = r.payload ? JSON.parse(r.payload) : {};
    if (isRow(parsed)) p = parsed;
  } catch {
    p = {};
  }
  const type = r.type ?? "large";
  const n = (v: unknown): number | null =>
    typeof v === "number" && Number.isFinite(v) ? v : null;
  const s = (v: unknown): string => (typeof v === "string" ? v : "");
  if (GROUP_TYPES.has(type)) {
    const wallets = Array.isArray(p.wallets) ? p.wallets.length : null;
    return {
      id: r.id,
      type,
      createdAt: r.created_at,
      conditionId: r.cid,
      title: s(p.title),
      outcome: s(p.outcome),
      side: "BUY",
      usd: n(p.totalNetUsd) ?? 0,
      price: n(p.avgBuyPrice),
      wallet: null,
      walletCount: n(p.walletCount) ?? wallets,
    };
  }
  const size = n(p.size) ?? 0;
  const px = n(p.price);
  return {
    id: r.id,
    type,
    createdAt: r.created_at,
    conditionId: r.cid,
    title: s(p.title),
    outcome: s(p.outcome),
    side: s(p.side),
    usd: size * (px ?? 0),
    price: px,
    wallet: s(p.proxyWallet).toLowerCase() || null,
    walletCount: null,
  };
}

/** 本地 alerts:近 EVENT_ALERT_DAYS 天落在这些子市场上的。零上游。 */
export function readEventAlerts(
  db: DB,
  cids: Set<string>,
  nowSec: number,
): EventAlerts {
  const since = nowSec - EVENT_ALERT_DAYS * 86_400;
  const rows = inChunks(
    [...cids],
    (qs, chunk) =>
      db
        .prepare(
          `SELECT id, type, payload, created_at, ${ALERT_MARKET_EXPR} AS cid
           FROM alerts
          WHERE ${ALERT_MARKET_EXPR} IN (${qs}) AND created_at >= ?`,
        )
        .all(...chunk, since) as {
        id: number;
        type: string | null;
        payload: string | null;
        created_at: number;
        cid: string;
      }[],
  );
  rows.sort((a, b) => b.created_at - a.created_at || b.id - a.id);
  const byType: Record<string, number> = {};
  const byMarket = new Map<string, number>();
  for (const r of rows) {
    const type = r.type ?? "large";
    byType[type] = (byType[type] ?? 0) + 1;
    byMarket.set(r.cid, (byMarket.get(r.cid) ?? 0) + 1);
  }
  return {
    days: EVENT_ALERT_DAYS,
    total: rows.length,
    byType,
    byMarket,
    recent: rows.slice(0, EVENT_ALERT_LIMIT).map(parseAlert),
  };
}

// ---------------------------------------------------------------- 组装

export interface EventFlowView extends EventFlow {
  hours: number;
  minUsd: number;
  /** 窗口完整覆盖的起点(秒)。 */
  coveredFrom: number;
  truncated: boolean;
}

export interface EventView {
  slug: string;
  event: GammaEvent;
  priceSum: PriceSum;
  /** null = 这次 24 小时窗口没取到(flowError 是 FLOW_UNAVAILABLE);其余各段照给。 */
  flow: EventFlowView | null;
  flowError: string | null;
  holdings: EventHoldings;
  oi: EventOi;
  alerts: EventAlerts;
  /** 流向与持仓里出现的钱包的本站读数(本地)。 */
  locals: Map<string, WalletLocal>;
}

/**
 * 大额窗口没取到时对外写的那一句。上游的原始报错只进日志:对外端点也读这个字段,
 * 报错里可能带上游地址和限流细节。
 */
export const FLOW_UNAVAILABLE = "large-fill window unavailable — retry shortly";

export interface EventViewDeps {
  nowSec?: number;
  fetchEvent?: (slug: string) => Promise<GammaEvent | null>;
  getWindow?: () => Promise<ScanWindow>;
}

/**
 * 一个事件的整页。gamma 取不到抛(路由回 502);没有这个事件回 null(404)。
 * 大额窗口失败不拖垮整页:flow 为 null,flowError 是固定的一句(原始报错进日志)。
 */
export async function buildEventView(
  db: DB,
  slug: string,
  deps: EventViewDeps = {},
): Promise<EventView | null> {
  const nowSec = deps.nowSec ?? Math.floor(Date.now() / 1000);
  const fetchEvent = deps.fetchEvent ?? ((s: string) => fetchGammaEvent(s));
  const getWindow =
    deps.getWindow ??
    (() => getScanWindow(EVENT_FLOW_MIN_USD, EVENT_FLOW_HOURS));
  // 两个上游一起等:窗口多半是暖的(扫描器的默认档),事件行 60 秒一份。
  const [event, window] = await Promise.all([
    fetchEvent(slug),
    getWindow().then(
      (w) => ({ ok: true as const, w }),
      (e: unknown) => {
        console.warn(
          "[eventView] scan window failed:",
          e instanceof Error ? e.message : String(e),
        );
        return { ok: false as const };
      },
    ),
  ]);
  if (!event) return null;
  const cids = new Set(event.markets.map((m) => m.conditionId));
  const flow: EventFlowView | null = window.ok
    ? {
        ...eventFlow(window.w.trades, cids),
        hours: EVENT_FLOW_HOURS,
        minUsd: EVENT_FLOW_MIN_USD,
        coveredFrom: window.w.effectiveSinceSec,
        truncated: window.w.truncated,
      }
    : null;
  const holdings = readEventHoldings(db, cids, nowSec);
  const walletIds = new Set<string>();
  for (const w of flow?.wallets.slice(0, EVENT_FLOW_WALLETS) ?? []) {
    walletIds.add(w.wallet);
  }
  for (const m of holdings.byMarket.values()) {
    for (const s of m.sides) for (const w of s.wallets) walletIds.add(w.wallet);
  }
  return {
    slug,
    event,
    priceSum: priceSum(event),
    flow,
    flowError: window.ok ? null : FLOW_UNAVAILABLE,
    holdings,
    oi: readEventOi(db, cids),
    alerts: readEventAlerts(db, cids, nowSec),
    locals: lookupWallets(db, [...walletIds], nowSec),
  };
}
