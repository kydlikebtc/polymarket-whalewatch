import type { DB } from "../db";

// 一条链对读者开口的那张合单（拆单聚合 S16）。有延迟的 Discord 路由的第一张卡片、X 播报的那一条都
// 按它出：
//
// - 一般就是根合单：链的首条事件（open，反手链是 flip）在它触发时写下，读者从它开始知道这条链。
// - 全小单推送关着时的全小单链，首条事件压着（held）不发；链上进来锚点成交时放出来，读者是从那时
//   开始知道这条链的：开口的是链上第一张有锚点成交的同向合单（根合单后来补上锚点的，就是根合单）。
//   首条事件还压着时链还没开口，是 null。
//
// 首条事件压没压，S16 起记在它的载荷里（held）；之前写的没有这个键，按全小单与否推断：合单推送上线
// 以来全小单推送一直关着，正式模式下的全小单首条都压过。

export interface ChainOpening {
  rootId: number;
  /** 开口的那张合单。 */
  orderId: number;
  seq: number;
  firedAt: number;
  /** 收单的时刻；还开着是 null。 */
  closedAt: number | null;
}

interface OpeningRow {
  id: number;
  seq: number;
  fired_at: number;
  closed_at: number | null;
  state: string;
}

const parse = (text: string): Record<string, unknown> => {
  try {
    const p = JSON.parse(text) as unknown;
    return p && typeof p === "object" && !Array.isArray(p)
      ? (p as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
};

/** 链首条事件当时压没压（见文件头）。 */
export function openingWasHeld(payload: string, mode: string): boolean {
  const p = parse(payload);
  return typeof p.held === "boolean"
    ? p.held
    : p.smallOnly === true && mode === "live";
}

/** 一条链对读者开口的那张合单；链不在库里、首条事件还压着、压过的链还没有锚点成交时是 null。 */
export function chainOpening(db: DB, rootId: number): ChainOpening | null {
  const ev = db
    .prepare(
      "SELECT payload, mode, push_state FROM order_events WHERE root_id = ? AND kind IN ('open', 'flip') AND seq = 0",
    )
    .get(rootId) as
    | { payload: string; mode: string; push_state: string }
    | undefined;
  if (!ev || ev.push_state === "held") return null;
  const row = (
    openingWasHeld(ev.payload, ev.mode)
      ? db
          .prepare(
            `SELECT id, seq, fired_at, closed_at, state FROM orders
              WHERE root_id = ? AND role != 'exit' AND anchored > 0
              ORDER BY seq LIMIT 1`,
          )
          .get(rootId)
      : db
          .prepare(
            "SELECT id, seq, fired_at, closed_at, state FROM orders WHERE id = ?",
          )
          .get(rootId)
  ) as OpeningRow | undefined;
  if (!row) return null;
  return {
    rootId,
    orderId: row.id,
    seq: row.seq,
    firedAt: row.fired_at,
    closedAt: row.state === "open" ? null : row.closed_at,
  };
}

/** 链上到第几次出手为止的同向累计（卖出合单不算）。 */
export function chainUsdThrough(db: DB, rootId: number, seq: number): number {
  return (
    db
      .prepare(
        "SELECT COALESCE(SUM(usd), 0) AS usd FROM orders WHERE root_id = ? AND role != 'exit' AND seq <= ?",
      )
      .get(rootId, seq) as { usd: number }
  ).usd;
}

/** 链上这张合单有没有加码事件（正式模式）。 */
export function orderHasAdd(db: DB, rootId: number, orderId: number): boolean {
  return (
    db
      .prepare(
        "SELECT 1 FROM order_events WHERE root_id = ? AND kind = 'add' AND order_id = ? AND mode = 'live' LIMIT 1",
      )
      .get(rootId, orderId) != null
  );
}

/**
 * 一条逐笔提醒（large、smart）的那一笔成交落在哪张合单里：order_fills 的主键和 alerts.dedup_key 是同一个
 * 算法，一查就对上。还没进合单（引擎这一轮还没吃到）是 null。
 */
export function orderOfAlert(
  db: DB,
  dedupKey: string,
): { orderId: number; rootId: number } | null {
  const row = db
    .prepare("SELECT order_id, root_id FROM order_fills WHERE dedup_key = ?")
    .get(dedupKey) as { order_id: number; root_id: number } | undefined;
  return row ? { orderId: row.order_id, rootId: row.root_id } : null;
}

/**
 * 这张合单里的逐笔提醒有没有在 x_posts 里留过行（发了、发失败、被跳过都算：X 播报按链发一条，链开口的
 * 那张合单的提醒处理过一条，这条链就处理过了）。sinceSec 之前写的行不看（只用到时间索引那一段）。
 */
export function orderSeenByX(
  db: DB,
  orderId: number,
  sinceSec: number,
): boolean {
  return (
    db
      .prepare(
        `SELECT 1 FROM x_posts x
          WHERE x.kind = 'whale' AND x.created_at >= ? AND x.alert_id IN (
            SELECT a.id FROM order_fills f
              JOIN alerts a ON a.type IN ('large', 'smart') AND a.dedup_key = f.dedup_key
             WHERE f.order_id = ?)
          LIMIT 1`,
      )
      .get(sinceSec, orderId) != null
  );
}
