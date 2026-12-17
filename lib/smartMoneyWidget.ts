import { ALERT_MARKET_EXPR, type DB } from "./db";
import { readSmartMoney, type PretradeSmartMoney } from "./marketPretrade";

// 合作方小组件(T25)的读层:一个市场的聪明钱两边和最近几笔大单。零上游 —— 小组件每被看一次就是
// 一个请求,不替围观者花上游的额度。
//
// - 聪明钱两边:和市场卡「筹码」那一格同一份(lib/marketPretrade.ts 的 readSmartMoney,smart_positions
//   最新快照,一个钱包只算一边,对冲两边都不算)。
// - 最近大单:提醒表里这个市场近 7 天的大单和聪明钱成交,新的在前,最多 5 笔。
// - 市场名和事件 slug:行情快照(market_latest),没有就从最近一笔提醒的载荷里拿。

export const WIDGET_TRADE_DAYS = 7;
export const WIDGET_TRADE_LIMIT = 5;

export interface WidgetTrade {
  ts: number;
  usd: number;
  side: "BUY" | "SELL" | null;
  outcome: string | null;
  price: number | null;
  /** 出手的是不是聪明钱池里的钱包。 */
  smart: boolean;
}

export interface SmartMoneyWidget {
  conditionId: string;
  title: string | null;
  eventSlug: string | null;
  /** 本站对这个市场什么都没有(不在快照里、近 7 天没大单、聪明钱没仓)。 */
  empty: boolean;
  smartMoney: PretradeSmartMoney | null;
  trades: WidgetTrade[];
}

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v)
    ? v
    : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))
      ? Number(v)
      : null;
const text = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v : null;

export function readSmartMoneyWidget(
  db: DB,
  conditionId: string,
  nowSec: number,
): SmartMoneyWidget {
  const cid = conditionId.toLowerCase();
  const latest = db
    .prepare(
      "SELECT title, event_slug, slug FROM market_latest WHERE condition_id = ?",
    )
    .get(cid) as
    | { title: string | null; event_slug: string | null; slug: string | null }
    | undefined;
  const rows = db
    .prepare(
      `SELECT type, dedup_key, payload, created_at FROM alerts
        WHERE ${ALERT_MARKET_EXPR} = ? AND created_at >= ? AND type IN ('large', 'smart')
        ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .all(cid, nowSec - WIDGET_TRADE_DAYS * 86_400, WIDGET_TRADE_LIMIT * 4) as {
    type: string;
    dedup_key: string | null;
    payload: string;
    created_at: number;
  }[];
  // 同一笔成交可能既是大单又是聪明钱成交(两行提醒,同一个去重键):只算一次,标成聪明钱。
  const smartKeys = new Set(
    rows
      .filter((r) => r.type === "smart" && r.dedup_key)
      .map((r) => r.dedup_key),
  );
  const seen = new Set<string>();
  let title = latest?.title ?? null;
  let eventSlug = latest?.event_slug ?? latest?.slug ?? null;
  const trades: WidgetTrade[] = [];
  for (const r of rows) {
    let p: Record<string, unknown>;
    try {
      p = JSON.parse(r.payload) as Record<string, unknown>;
    } catch {
      continue;
    }
    title ??= text(p.title);
    eventSlug ??= text(p.eventSlug) ?? text(p.slug);
    const size = num(p.size);
    const price = num(p.price);
    if (size == null || price == null) continue;
    if (trades.length >= WIDGET_TRADE_LIMIT) continue;
    if (r.dedup_key) {
      if (seen.has(r.dedup_key)) continue;
      seen.add(r.dedup_key);
    }
    const side = text(p.side)?.toUpperCase();
    trades.push({
      ts: r.created_at,
      usd: size * price,
      side: side === "BUY" || side === "SELL" ? side : null,
      outcome: text(p.outcome),
      price,
      smart: r.type === "smart" || smartKeys.has(r.dedup_key),
    });
  }
  const smartMoney = readSmartMoney(db, cid, nowSec);
  const held =
    smartMoney != null && smartMoney.sides.some((s) => s.wallets > 0);
  return {
    conditionId: cid,
    title,
    eventSlug,
    empty: latest == null && trades.length === 0 && !held,
    smartMoney: held ? smartMoney : null,
    trades,
  };
}
