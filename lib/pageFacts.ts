import { ALERT_MARKET_EXPR, ALERT_WALLET_EXPR, type DB } from "./db";

// 市场页、钱包页、事件页的「要点」(下一轮优化 R15,2026-12-24):打开页面时直接写进网页里的数字,
// 不等脚本。给搜索引擎和关着脚本的人看,也是英文网址有东西可收录的前提。
//
// 只读本地库,零上游(lib/seo.ts 的红线同样适用):成交是本站近 30 天记下的大额提醒,行情是最近一轮
// 市场快照(market_latest)。没有读数就不写那一行,不拿 0 顶替。

export const FACTS_DAYS = 30;
/** 列出来的成交最多几笔。 */
export const FACTS_FILLS = 10;
/** 事件里列出来的市场最多几个。 */
export const FACTS_MARKETS = 12;
/** 一页最多读这么多条提醒来合计;超过的只算最近这些,并标出来。 */
const FILL_SCAN = 5_000;

export interface FillFact {
  ts: number;
  wallet: string;
  side: "BUY" | "SELL";
  outcome: string;
  usd: number;
  /** 成交价,0–1。 */
  price: number;
  title: string;
  conditionId: string;
}

export interface FillTotals {
  n: number;
  usd: number;
  wallets: number;
  /** 还有更早的没数进来(一页最多读 FILL_SCAN 条)。 */
  capped: boolean;
  /** 买入最多的那一边和它的金额;没有买入是 null。 */
  topBuy: { outcome: string; title: string; usd: number } | null;
  recent: FillFact[];
}

interface AlertRow {
  payload: string;
  created_at: number;
}

function fillOf(row: AlertRow): (FillFact & { key: string }) | null {
  let p: Record<string, unknown>;
  try {
    p = JSON.parse(row.payload) as Record<string, unknown>;
  } catch {
    return null;
  }
  const { size, price, proxyWallet, conditionId, title } = p;
  if (
    typeof size !== "number" ||
    typeof price !== "number" ||
    typeof proxyWallet !== "string" ||
    typeof conditionId !== "string" ||
    typeof title !== "string" ||
    (p.side !== "BUY" && p.side !== "SELL")
  ) {
    return null;
  }
  const ts = typeof p.timestamp === "number" ? p.timestamp : row.created_at;
  const outcome = typeof p.outcome === "string" ? p.outcome : "";
  return {
    key: `${proxyWallet}|${conditionId}|${outcome}|${p.side}|${ts}|${size}`,
    ts,
    wallet: proxyWallet.toLowerCase(),
    side: p.side,
    outcome,
    usd: size * price,
    price,
    title,
    conditionId: conditionId.toLowerCase(),
  };
}

/** 一批提醒合计成一组数。同一笔成交可能同时是「大单」和「聪明钱」两条提醒,只算一次。 */
export function totalsOf(rows: AlertRow[]): FillTotals {
  const seen = new Set<string>();
  const wallets = new Set<string>();
  const buys = new Map<
    string,
    { outcome: string; title: string; usd: number }
  >();
  const fills: FillFact[] = [];
  let usd = 0;
  for (const row of rows) {
    const f = fillOf(row);
    if (!f || seen.has(f.key)) continue;
    const { key, ...fill } = f;
    seen.add(key);
    fills.push(fill);
    wallets.add(fill.wallet);
    usd += fill.usd;
    if (fill.side === "BUY") {
      const k = `${fill.conditionId}|${fill.outcome}`;
      const b = buys.get(k) ?? {
        outcome: fill.outcome,
        title: fill.title,
        usd: 0,
      };
      b.usd += fill.usd;
      buys.set(k, b);
    }
  }
  fills.sort((a, b) => b.ts - a.ts || b.usd - a.usd);
  const topBuy = [...buys.values()].sort((a, b) => b.usd - a.usd)[0] ?? null;
  return {
    n: fills.length,
    usd,
    wallets: wallets.size,
    capped: rows.length >= FILL_SCAN,
    topBuy,
    recent: fills.slice(0, FACTS_FILLS),
  };
}

function readFills(
  db: DB,
  expr: string,
  values: string[],
  nowSec: number,
): FillTotals {
  if (values.length === 0) return totalsOf([]);
  const rows = db
    .prepare(
      `SELECT payload, created_at FROM alerts
        WHERE ${expr} IN (${values.map(() => "?").join(",")})
          AND created_at >= ? AND type IN ('large','smart')
        ORDER BY created_at DESC LIMIT ${FILL_SCAN}`,
    )
    .all(...values, nowSec - FACTS_DAYS * 86_400) as AlertRow[];
  return totalsOf(rows);
}

export function marketFills(
  db: DB,
  conditionIds: string[],
  nowSec: number,
): FillTotals {
  return readFills(
    db,
    ALERT_MARKET_EXPR,
    conditionIds.map((c) => c.toLowerCase()),
    nowSec,
  );
}

export function walletFills(
  db: DB,
  wallet: string,
  nowSec: number,
): FillTotals {
  return readFills(db, ALERT_WALLET_EXPR, [wallet.toLowerCase()], nowSec);
}

// ---------------------------------------------------------------- 行情快照

export interface MarketQuote {
  conditionId: string;
  title: string | null;
  outcome0: string | null;
  outcome1: string | null;
  /** 第一个结果的价,0–1。 */
  price: number | null;
  ch24h: number | null;
  vol24: number | null;
  volTotal: number | null;
  liq: number | null;
  oi: number | null;
  category: string | null;
  endTs: number | null;
  eventSlug: string | null;
  eventTitle: string | null;
  asOf: number;
}

const QUOTE_COLS = `condition_id AS conditionId, title, outcome0, outcome1, price, ch24h, vol24,
  vol_total AS volTotal, liq, oi, category, end_ts AS endTs, event_slug AS eventSlug,
  event_title AS eventTitle, seen_at AS asOf`;

/** 最近一轮快照里的这个市场;没进过快照(成交最大的一千个之外)是 null。 */
export function marketQuote(db: DB, conditionId: string): MarketQuote | null {
  return (
    (db
      .prepare(`SELECT ${QUOTE_COLS} FROM market_latest WHERE condition_id = ?`)
      .get(conditionId.toLowerCase()) as MarketQuote | undefined) ?? null
  );
}

export interface EventFacts {
  slug: string;
  title: string;
  category: string | null;
  /** 整个事件的,不是列出来几个市场的合计。 */
  vol24: number | null;
  oi: number | null;
  liq: number | null;
  endTs: number | null;
  asOf: number;
  /** 快照里有几个市场;markets 只列前 FACTS_MARKETS 个。 */
  listed: number;
  /** 第一个结果的价从高到低。 */
  markets: MarketQuote[];
  fills: FillTotals;
}

/** 一个事件的要点;快照里一个市场都没有(不活跃、没开过)是 null。 */
export function readEventFacts(
  db: DB,
  slug: string,
  nowSec: number,
): EventFacts | null {
  const rows = db
    .prepare(
      `SELECT ${QUOTE_COLS}, event_vol24 AS eventVol24, event_oi AS eventOi, event_liq AS eventLiq
         FROM market_latest WHERE event_slug = ?
        ORDER BY seen_at DESC, price DESC`,
    )
    .all(slug) as (MarketQuote & {
    eventVol24: number | null;
    eventOi: number | null;
    eventLiq: number | null;
  })[];
  const head = rows[0];
  if (!head) return null;
  const quotes = rows.map(
    ({ eventVol24: _v, eventOi: _o, eventLiq: _l, ...q }) => q,
  );
  return {
    slug,
    title: rows.find((r) => r.eventTitle)?.eventTitle ?? slug,
    category: head.category,
    vol24: head.eventVol24,
    oi: head.eventOi,
    liq: head.eventLiq,
    endTs: head.endTs,
    asOf: head.asOf,
    listed: rows.length,
    markets: quotes
      .sort((a, b) => (b.price ?? -1) - (a.price ?? -1))
      .slice(0, FACTS_MARKETS),
    fills: marketFills(
      db,
      quotes.map((q) => q.conditionId),
      nowSec,
    ),
  };
}
