import type { DB } from "../db";
import {
  closeOrderRow,
  eventChainSnapshot,
  eventOrderSnapshot,
  type OrderMode,
} from "./store";
import { shouldNotifyAdd, tierOf, tierUsdOf } from "./tiers";

// 跟进链的通知（拆单聚合 S12，设计文档「跟进链」「事件」）。一条链开出来以后，读者只在三种时候
// 再收到一次提醒（回复根消息）：
//
// - 加码（add）：链的同向累计比读者上次收到通知时的累计（known_usd）多到满足 shouldNotifyAdd（和逐笔
//   路径的 S2 是同一个函数）。同一条链第一次加码立刻发；之后两次之间至少隔 followMinGapSec，被压住的
//   那次（pending_add）在间隔到点、或者链上的合单都收单时补发，金额取当时的累计。
// - 撤退、清仓（exit）：只对买入链。同一代币的卖出份额达到买入份额的 50% 发撤退，达到 90% 发清仓；一轮
//   里直接过了 90% 的只发清仓。清仓之后链结束（closed_out），链上还开着的合单收单，之后同一钱包再买
//   按新的首发处理。
// - 反手（flip）：新链的首条事件，在落库那一刻写（lib/orders/store.ts 的 persistOrder），这里不判。
//
// 「读者已知」只在通知时更新，编辑不算。全小单推送关着时，全小单开头的链先不算对读者开口
// （known_usd 留空）：链上第一次进来逐笔规则认可过的成交时才开口，已知记成那一刻的累计，和投递把
// 压着的首发放出来是同一刻。
//
// 正式模式下，一条加码事件还没发出去（投递还没轮到它，或者瞬时失败退了回来）时再判，按它之前读者
// 已知的金额判，要发就把它原地换成此刻的累计，不另写一条：读者只收到一条，金额是最新的。
//
// 每条链的判定在一个立即事务里读库、判、写：两个引擎进程对着同一个库各判一遍，第二个读到的已经是
// 第一个写过的状态，事件只写一条（「已知」的更新也带着旧值做条件）。影子和正式用同一套判定，影子
// 期的事件就是正式推送会发的那些。

/** 撤退的两级（卖出份额占买入份额的百分比）。 */
export const EXIT_RETREAT_PCT = 50;
export const EXIT_CLOSE_PCT = 90;
export type ExitLevel = 0 | typeof EXIT_RETREAT_PCT | typeof EXIT_CLOSE_PCT;

/** 卖出份额到了哪一级：不到一半是 0，过半是 50，九成以上是 90。买入份额不是正数时是 0。 */
export function exitLevelOf(
  exitShares: number,
  boughtShares: number,
): ExitLevel {
  if (!(boughtShares > 0) || !(exitShares > 0)) return 0;
  const pct = (exitShares / boughtShares) * 100;
  // 份额是浮点数：差在百万分之一以内的算达到（57% 卖成 56.9999999% 不该少一级）。
  if (pct >= EXIT_CLOSE_PCT - 1e-6) return EXIT_CLOSE_PCT;
  if (pct >= EXIT_RETREAT_PCT - 1e-6) return EXIT_RETREAT_PCT;
  return 0;
}

export interface AddState {
  /** 读者上次收到通知时的累计。 */
  known: number;
  /** 链此刻的同向累计。 */
  cum: number;
  /** 上一次通知的时刻。 */
  lastNotifyAt: number;
  /** 这条链已经发过几次加码（失败退回的不算）。 */
  adds: number;
  /** 已经该再通知、但还在两次通知的最小间隔里（被压住了）。 */
  pending: boolean;
}

export interface AddRules {
  tiers: readonly number[];
  followMinGapSec: number;
}

export type AddDecision = "fire" | "pend" | "none";

/**
 * 这一轮要不要发「加码」。累计不满足 shouldNotifyAdd 时什么都不发（被压住的也撤掉：累计只增不减，
 * 正常不会出现）。满足时：这条链还没发过加码、或者离上一次通知已经满 followMinGapSec，立刻发；
 * 否则压住，等间隔到点，或者链上的合单都收单（closing）时补发。
 */
export function decideAdd(
  s: AddState,
  rules: AddRules,
  nowSec: number,
  closing: boolean,
): AddDecision {
  if (!shouldNotifyAdd(s.known, s.cum, rules.tiers)) return "none";
  const due = s.adds === 0 || nowSec - s.lastNotifyAt >= rules.followMinGapSec;
  return due || closing ? "fire" : "pend";
}

export interface FollowOpts extends AddRules {
  nowSec: number;
}

export interface FollowOutcome {
  /** 这一轮写的加码事件；没有是 null。 */
  addEventId: number | null;
  /** 这一轮写的撤退或清仓事件。 */
  exit: { eventId: number; level: ExitLevel } | null;
  /** 这一轮才对读者开口（压着的全小单链第一次进来锚点成交）。 */
  announced: boolean;
  /** 清仓之后链结束了；链上收单的合单。 */
  ended: boolean;
  closedOrderIds: number[];
}

interface FollowChainRow {
  root_id: number;
  side: string;
  orders: number;
  fills: number;
  usd: number;
  shares: number;
  vwap: number | null;
  anchored_usd: number;
  exit_usd: number;
  exit_shares: number;
  known_usd: number | null;
  last_notify_at: number | null;
  pending_add: number;
  exit_level: number;
  tracking_until: number;
  ended_reason: string | null;
  mode: string;
}

/** 链的首条事件（open，或者反手链的 flip）是哪一刻写的；没有是 null。 */
function openingAt(db: DB, rootId: number): number | null {
  const row = db
    .prepare(
      "SELECT created_at FROM order_events WHERE root_id = ? AND kind IN ('open', 'flip') AND seq = 0",
    )
    .get(rootId) as { created_at: number } | undefined;
  return row?.created_at ?? null;
}

/**
 * 首次提醒的时刻：最早一条根消息发出的时刻（任何出口）；还没有消息（影子运行、首发还没发出去）时
 * 是首条事件写下的那一刻。
 */
export function firstNotifyAt(db: DB, rootId: number): number | null {
  const sent = db
    .prepare(
      "SELECT MIN(created_at) AS at FROM order_messages WHERE root_id = ? AND role = 'root'",
    )
    .get(rootId) as { at: number | null };
  return sent.at ?? openingAt(db, rootId);
}

// 加码事件载荷里记下的「上一次通知的时刻」（瞬时失败退回时链的 last_notify_at 改回它）。
export function lastNotifyBeforeOf(payload: string): number | null {
  try {
    const v = (JSON.parse(payload) as { lastNotifyBefore?: unknown })
      .lastNotifyBefore;
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

const nextSeq = (db: DB, rootId: number, kind: string): number =>
  (
    db
      .prepare(
        "SELECT COALESCE(MAX(seq), -1) + 1 AS n FROM order_events WHERE root_id = ? AND kind = ?",
      )
      .get(rootId, kind) as { n: number }
  ).n;

/**
 * 判一条链这一轮该不该发加码、撤退或清仓，该发就写事件、更新链（一个立即事务）。链已经结束或
 * 过了跟进期的，只撤掉压着的加码（到点时链已经结束的不再补发）。
 */
export function followChain(
  db: DB,
  rootId: number,
  opts: FollowOpts,
): FollowOutcome {
  const now = opts.nowSec;
  return db
    .transaction((): FollowOutcome => {
      const out: FollowOutcome = {
        addEventId: null,
        exit: null,
        announced: false,
        ended: false,
        closedOrderIds: [],
      };
      const c = db
        .prepare("SELECT * FROM order_chains WHERE root_id = ?")
        .get(rootId) as FollowChainRow | undefined;
      if (!c) return out;
      if (c.ended_reason != null || c.tracking_until <= now) {
        if (c.pending_add !== 0) {
          db.prepare(
            "UPDATE order_chains SET pending_add = 0 WHERE root_id = ?",
          ).run(rootId);
        }
        return out;
      }
      const mode = c.mode as OrderMode;

      // 还没对读者开口（全小单推送关着时的全小单链）：第一次进来锚点成交时开口，已知记成此刻的累计。
      if (c.known_usd == null) {
        if (c.anchored_usd > 0) {
          db.prepare(
            `UPDATE order_chains SET known_usd = ?, known_tier = ?, last_notify_at = ?
              WHERE root_id = ? AND known_usd IS NULL`,
          ).run(c.usd, tierOf(c.usd, opts.tiers), now, rootId);
          out.announced = true;
        }
        return out;
      }

      const firstAt = firstNotifyAt(db, rootId) ?? now;
      const sinceFirstSec = Math.max(0, now - firstAt);

      // 加码。
      const openOrders = (
        db
          .prepare(
            "SELECT COUNT(*) AS n FROM orders WHERE root_id = ? AND role != 'exit' AND state = 'open'",
          )
          .get(rootId) as { n: number }
      ).n;
      // 正式模式下还没发出去的那条加码（投递还没轮到它，或者瞬时失败退了回来）：读者还没收到它，
      // 所以按它之前读者已知的金额再判，要发就把它原地换成此刻的累计，不另写一条。
      const unsent =
        mode === "live"
          ? (db
              .prepare(
                `SELECT id, usd, known_before, payload FROM order_events
                  WHERE root_id = ? AND kind = 'add' AND mode = 'live' AND push_state = ''
                  ORDER BY id DESC LIMIT 1`,
              )
              .get(rootId) as
              | {
                  id: number;
                  usd: number;
                  known_before: number | null;
                  payload: string;
                }
              | undefined)
          : undefined;
      // 发过几次加码：失败的、被首发盖过去的（folded）、这条还没发出去的不算。
      const adds = (
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM order_events
              WHERE root_id = ? AND kind = 'add' AND push_state NOT IN ('failed', 'folded') AND id != ?`,
          )
          .get(rootId, unsent?.id ?? -1) as { n: number }
      ).n;
      const known = unsent?.known_before ?? c.known_usd;
      const lastNotifyAt =
        (unsent ? lastNotifyBeforeOf(unsent.payload) : null) ??
        c.last_notify_at ??
        firstAt;
      const decision = decideAdd(
        {
          known,
          cum: c.usd,
          lastNotifyAt,
          adds,
          pending: c.pending_add !== 0,
        },
        opts,
        now,
        openOrders === 0,
      );
      if (
        decision === "fire" &&
        unsent &&
        Math.abs(unsent.usd - c.usd) < 0.005
      ) {
        // 没发出去的那条已经是此刻的累计：不用动它（瞬时失败退回来的，照原样再发）。
        if (c.pending_add !== 0) {
          db.prepare(
            "UPDATE order_chains SET pending_add = 0 WHERE root_id = ?",
          ).run(rootId);
        }
      } else if (decision === "fire") {
        const orderId = latestOrderId(db, rootId);
        const tier = tierOf(c.usd, opts.tiers);
        const payload = JSON.stringify({
          orders: c.orders,
          fills: c.fills,
          usd: c.usd,
          shares: c.shares,
          vwap: c.vwap,
          plusUsd: c.usd - known,
          knownBefore: known,
          lastNotifyBefore: lastNotifyAt,
          firstNotifyAt: firstAt,
          sinceFirstSec,
          exitShares: c.exit_shares,
          // 合单对象（S21）：这次到达的档位按金额记（tier 列记的是档位编号，档位能在管理页改，
          // 事后换不回金额），链和事件记在的那张合单在这一刻的样子。
          tierUsd: tierUsdOf(tier, opts.tiers),
          chain: eventChainSnapshot(db, rootId),
          order: eventOrderSnapshot(db, orderId),
        });
        let eventId: number | null = null;
        if (unsent) {
          const r = db
            .prepare(
              `UPDATE order_events
                  SET order_id = ?, usd = ?, anchored_usd = ?, tier = ?, payload = ?, created_at = ?
                WHERE id = ? AND push_state = ''`,
            )
            .run(orderId, c.usd, c.anchored_usd, tier, payload, now, unsent.id);
          if (r.changes === 1) eventId = unsent.id;
        } else {
          const r = db
            .prepare(
              `INSERT OR IGNORE INTO order_events
                 (root_id, order_id, kind, seq, usd, anchored_usd, known_before, tier, payload, mode, push_state, created_at)
               VALUES (?, ?, 'add', ?, ?, ?, ?, ?, ?, ?, '', ?)`,
            )
            .run(
              rootId,
              orderId,
              nextSeq(db, rootId, "add"),
              c.usd,
              c.anchored_usd,
              known,
              tier,
              payload,
              mode,
              now,
            );
          if (r.changes === 1) eventId = Number(r.lastInsertRowid);
        }
        if (eventId != null) {
          out.addEventId = eventId;
          db.prepare(
            `UPDATE order_chains SET known_usd = ?, known_tier = ?, last_notify_at = ?, pending_add = 0
              WHERE root_id = ? AND known_usd = ?`,
          ).run(c.usd, tier, now, rootId, c.known_usd);
        }
      } else {
        const pending = decision === "pend" ? 1 : 0;
        if (pending !== c.pending_add) {
          db.prepare(
            "UPDATE order_chains SET pending_add = ? WHERE root_id = ?",
          ).run(pending, rootId);
        }
      }

      // 撤退、清仓：只对买入链。
      if (c.side === "BUY") {
        const level = exitLevelOf(c.exit_shares, c.shares);
        if (level > c.exit_level) {
          const seq = nextSeq(db, rootId, "exit");
          const exitOrderId = latestOrderId(db, rootId, true);
          const r = db
            .prepare(
              `INSERT OR IGNORE INTO order_events
                 (root_id, order_id, kind, seq, usd, anchored_usd, known_before, tier, payload, mode, push_state, created_at)
               VALUES (?, ?, 'exit', ?, ?, ?, ?, ?, ?, ?, '', ?)`,
            )
            .run(
              rootId,
              exitOrderId,
              seq,
              c.usd,
              c.anchored_usd,
              c.known_usd,
              tierOf(c.usd, opts.tiers),
              JSON.stringify({
                level,
                levelBefore: c.exit_level,
                exitUsd: c.exit_usd,
                exitShares: c.exit_shares,
                exitVwap: c.exit_shares > 0 ? c.exit_usd / c.exit_shares : null,
                usd: c.usd,
                shares: c.shares,
                vwap: c.vwap,
                ratio: c.shares > 0 ? c.exit_shares / c.shares : null,
                firstNotifyAt: firstAt,
                sinceFirstSec,
                // 合单对象（S21）：链和这张卖出合单在这一刻的样子。
                chain: eventChainSnapshot(db, rootId),
                order: eventOrderSnapshot(db, exitOrderId),
              }),
              mode,
              now,
            );
          if (r.changes === 1) {
            out.exit = { eventId: Number(r.lastInsertRowid), level };
            db.prepare(
              "UPDATE order_chains SET exit_level = ? WHERE root_id = ? AND exit_level = ?",
            ).run(level, rootId, c.exit_level);
            if (level >= EXIT_CLOSE_PCT) {
              // 清仓：链结束，链上还开着的合单（买入的和卖出的）收单。
              const open = db
                .prepare(
                  "SELECT * FROM orders WHERE root_id = ? AND state = 'open' ORDER BY id",
                )
                .all(rootId) as Parameters<typeof closeOrderRow>[1][];
              for (const o of open) {
                closeOrderRow(db, o, "closed_out", now);
                out.closedOrderIds.push(o.id);
              }
              db.prepare(
                `UPDATE order_chains
                    SET ended_reason = 'closed_out', tracking_until = MIN(tracking_until, ?),
                        pending_add = 0, rev = rev + 1, updated_at = ?
                  WHERE root_id = ? AND ended_reason IS NULL`,
              ).run(now, now, rootId);
              out.ended = true;
            }
          }
        }
      }
      return out;
    })
    .immediate();
}

// 事件记在哪一张合单上：链上最新的一张（卖出时是最新的一张卖出合单）。
function latestOrderId(db: DB, rootId: number, exit = false): number {
  const row = db
    .prepare(
      `SELECT id FROM orders WHERE root_id = ? AND role ${exit ? "=" : "!="} 'exit'
        ORDER BY last_ts DESC, id DESC LIMIT 1`,
    )
    .get(rootId) as { id: number } | undefined;
  return row?.id ?? rootId;
}

/** 有被压住的加码、还在跟进期里的链（每轮都要再判一次到没到点）。 */
export function pendingFollowRoots(db: DB, nowSec: number): number[] {
  return (
    db
      .prepare(
        `SELECT root_id FROM order_chains
          WHERE tracking_until > ? AND pending_add = 1 AND ended_reason IS NULL
          ORDER BY root_id`,
      )
      .all(nowSec) as { root_id: number }[]
  ).map((r) => r.root_id);
}
