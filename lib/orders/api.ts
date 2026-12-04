import type { DB } from "../db";
import {
  ORDER_DETAIL_MAX_FILLS,
  type OrdersCursor,
  type OrdersQuery,
} from "./apiRules";
import {
  ORDER_EVENT_COLUMNS,
  orderObjects,
  type OrderEventKind,
  type OrderEventRow,
  type OrderObject,
} from "./object";
import { ORDER_FILLS_KEEP_DAYS } from "./store";

// 合单状态查询的读法（拆单聚合 S21，docs/api-access.md §25）：读 orders、order_chains、order_fills、
// order_events、order_quotes 五张本地表，零上游。参数和常数在 ./apiRules.ts，对外的投影在
// lib/contractViews.ts（toOrderView、toOrderFill、toOrderQuote），路由在 app/api/orders/。
//
// - 「现在是什么样」：合单和链的合计读表里此刻的值。链的合计和合单事件里的 chain 同一个读法
//   （./store.ts 的 eventChainSnapshot：order_chains 那一行，首末时刻取同向合单的最早、最晚一笔），
//   只是读的时刻是现在。
// - 列表按触发时刻（fired_at）倒序，同一秒按编号倒序；游标是上一页最后一行的这两个数。minUsd 比的是
//   这条链此刻的同向累计（order_chains.usd），所以一张小的加码单也会因为链大而出现。
// - 成交明细只留 90 天（./store.ts 的 maybePruneOrderFills，按成交时刻清）。这张合单的第一笔已经过了
//   90 天时 fills 是 null（明细可能已经清掉了一部分），不按「剩下几笔」给一份残缺的；合单本身的合计
//   一直在。
// - events 是这条链的全部事件（合单对象，./object.ts），按写下的先后；quotes 是这张合单的盘口读数。

/** orders 一行连着它所在的链（order_chains）此刻的合计。 */
export interface OrderStateRow {
  id: number;
  root_id: number;
  role: "root" | "add" | "exit";
  flip_of: number | null;
  wallet: string;
  asset: string;
  condition_id: string;
  outcome: string | null;
  outcome_index: number | null;
  title: string | null;
  slug: string | null;
  event_slug: string | null;
  first_ts: number;
  last_ts: number;
  fills: number;
  usd: number;
  shares: number;
  vwap: number | null;
  small_only: number;
  state: "open" | "closed";
  closed_at: number | null;
  fired_at: number;
  mode: "shadow" | "live";
  rule_version: number;
  chain_side: "BUY" | "SELL";
  chain_orders: number;
  chain_fills: number;
  chain_usd: number;
  chain_shares: number;
  chain_vwap: number | null;
  chain_exit_usd: number;
  chain_exit_shares: number;
  /** 同向合单（不含撤退）里最早、最晚一笔成交的时刻。 */
  chain_first_ts: number | null;
  chain_last_ts: number | null;
}

/** order_fills 一行（对外给的那几列）。 */
export interface OrderFillRow {
  ts: number;
  usd: number;
  size: number;
  price: number;
  tx: string | null;
  taker: number;
  counted: number;
  source: "feed" | "reread";
}

/** order_quotes 一行，连着它为之读的那个事件的种类和序号。 */
export interface OrderQuoteRow {
  kind: "post" | "final" | "follow" | "delayed";
  status: "ok" | "timeout" | "error" | "pending" | "expired";
  at: number;
  last_fill_ts: number;
  vwap: number | null;
  best_ask: number | null;
  best_bid: number | null;
  ask_100: number | null;
  retention: number | null;
  stale: number;
  event_kind: OrderEventKind | null;
  event_seq: number | null;
}

const STATE_COLUMNS = `o.id, o.root_id, o.role, o.flip_of, o.wallet, o.asset, o.condition_id, o.outcome,
  o.outcome_index, o.title, o.slug, o.event_slug, o.first_ts, o.last_ts, o.fills, o.usd, o.shares,
  o.vwap, o.small_only, o.state, o.closed_at, o.fired_at, o.mode, o.rule_version,
  c.side AS chain_side, c.orders AS chain_orders, c.fills AS chain_fills, c.usd AS chain_usd,
  c.shares AS chain_shares, c.vwap AS chain_vwap, c.exit_usd AS chain_exit_usd,
  c.exit_shares AS chain_exit_shares`;

type BareStateRow = Omit<OrderStateRow, "chain_first_ts" | "chain_last_ts">;

/** 补上每条链同向合单的首末时刻（一批链一次查）。 */
function withSpans(db: DB, rows: BareStateRow[]): OrderStateRow[] {
  const roots = [...new Set(rows.map((r) => r.root_id))];
  const spans = new Map<number, { f: number | null; l: number | null }>();
  for (let i = 0; i < roots.length; i += 400) {
    const chunk = roots.slice(i, i + 400);
    for (const s of db
      .prepare(
        `SELECT root_id, MIN(first_ts) AS f, MAX(last_ts) AS l FROM orders
          WHERE root_id IN (${chunk.map(() => "?").join(",")}) AND role != 'exit'
          GROUP BY root_id`,
      )
      .all(...chunk) as { root_id: number; f: number; l: number }[]) {
      spans.set(s.root_id, { f: s.f, l: s.l });
    }
  }
  return rows.map((r) => {
    const s = spans.get(r.root_id);
    return { ...r, chain_first_ts: s?.f ?? null, chain_last_ts: s?.l ?? null };
  });
}

/** GET /api/orders：一页合单，和下一页的位置（没有下一页是 null）。 */
export function readOrders(
  db: DB,
  q: OrdersQuery,
): { rows: OrderStateRow[]; nextCursor: OrdersCursor | null } {
  const where = ["o.fired_at >= ?", "c.usd >= ?"];
  const args: (string | number)[] = [q.since, q.minUsd];
  if (q.wallet) {
    where.push("o.wallet = ?");
    args.push(q.wallet);
  }
  if (q.conditionId) {
    where.push("o.condition_id = ?");
    args.push(q.conditionId);
  }
  if (q.state !== "all") {
    // 还在合的只有最近几分钟那几张，走状态索引；已收单的几乎是全表，走状态索引等于整表取出再
    // 排序，前面加个 + 让它按触发时刻的索引倒着走。
    where.push(q.state === "open" ? "o.state = ?" : "+o.state = ?");
    args.push(q.state);
  }
  if (q.cursor) {
    where.push("(o.fired_at < ? OR (o.fired_at = ? AND o.id < ?))");
    args.push(q.cursor.firedAt, q.cursor.firedAt, q.cursor.id);
  }
  const found = db
    .prepare(
      `SELECT ${STATE_COLUMNS}
         FROM orders o JOIN order_chains c ON c.root_id = o.root_id
        WHERE ${where.join(" AND ")}
        ORDER BY o.fired_at DESC, o.id DESC
        LIMIT ?`,
    )
    .all(...args, q.limit + 1) as BareStateRow[];
  const more = found.length > q.limit;
  const page = more ? found.slice(0, q.limit) : found;
  const last = page[page.length - 1];
  return {
    rows: withSpans(db, page),
    nextCursor: more && last ? { firedAt: last.fired_at, id: last.id } : null,
  };
}

export interface OrderDetail {
  row: OrderStateRow;
  /** 第一笔已经过了 90 天是 null。 */
  fills: OrderFillRow[] | null;
  /** 明细超过 ORDER_DETAIL_MAX_FILLS 笔，后面的没给。 */
  fillsTruncated: boolean;
  events: OrderObject[];
  quotes: OrderQuoteRow[];
}

/** GET /api/orders/{id}：这张合单不在库里是 null。 */
export function readOrderDetail(
  db: DB,
  id: number,
  nowSec: number,
): OrderDetail | null {
  const bare = db
    .prepare(
      `SELECT ${STATE_COLUMNS}
         FROM orders o JOIN order_chains c ON c.root_id = o.root_id
        WHERE o.id = ?`,
    )
    .get(id) as BareStateRow | undefined;
  if (!bare) return null;
  const [row] = withSpans(db, [bare]);

  let fills: OrderFillRow[] | null = null;
  let fillsTruncated = false;
  if (row.first_ts >= nowSec - ORDER_FILLS_KEEP_DAYS * 86_400) {
    const got = db
      .prepare(
        `SELECT ts, usd, size, price, tx, taker, counted, source FROM order_fills
          WHERE order_id = ? ORDER BY ts, rowid LIMIT ?`,
      )
      .all(id, ORDER_DETAIL_MAX_FILLS + 1) as OrderFillRow[];
    fillsTruncated = got.length > ORDER_DETAIL_MAX_FILLS;
    fills = fillsTruncated ? got.slice(0, ORDER_DETAIL_MAX_FILLS) : got;
  }

  const events = orderObjects(
    db,
    db
      .prepare(
        `SELECT ${ORDER_EVENT_COLUMNS} FROM order_events WHERE root_id = ? ORDER BY id`,
      )
      .all(row.root_id) as OrderEventRow[],
  );

  const quotes = db
    .prepare(
      `SELECT q.kind, q.status, q.at, q.last_fill_ts, q.vwap, q.best_ask, q.best_bid, q.ask_100,
              q.retention, q.stale, e.kind AS event_kind, e.seq AS event_seq
         FROM order_quotes q LEFT JOIN order_events e ON e.id = q.event_id
        WHERE q.root_id = ? AND q.order_id = ?
        ORDER BY q.at, q.id`,
    )
    .all(row.root_id, id) as OrderQuoteRow[];

  return { row, fills, fillsTruncated, events, quotes };
}
