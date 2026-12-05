import type { DB } from "../db";

// 同事件合并（拆单聚合 S30，P28）：同一钱包几秒内在同一事件的相邻盘口买入（同一场比赛相邻的两条让分线，
// 或者让分和大小分），Telegram 的合单推送合成一条，每个盘口一行。开关 eventMerge 默认关
// （lib/orders/config.ts），关着时这里一个都不判，推送逐字节不变。
//
// 能合的条件全都满足：同一钱包；同一事件（event_slug 相同、不是空的）；都是买入；两张首笔相隔不超过
// 10 秒；两个市场在行情快照里都不是多结果互斥的（neg_risk 为假；快照里没有的不合，宁可各发一条）；
// 一个事件里最多合 3 张。多结果事件不合：买「A 赢」和买「B 赢」方向相反，合在一起会误导。
//
// 只合首发（open），反手链的首发（flip）不合；合进去的链之后的加码、撤退照常回复，回复挂在合并的那条
// 消息下面。延迟出口（P14）、X、Discord 和个人通知照常按单张发。
//
// 按订单视图（P16）在页面上把能合的几张缩进成一组，开关关着也缩进（只是展示），用 mergeGroups()。

export const EVENT_MERGE_RULES = {
  /** 两张首笔最多相隔几秒。 */
  maxGapSec: 10,
  /** 一个事件里最多合几张。 */
  maxLegs: 3,
} as const;

/** 判合不合要的一张合单（或一条链的首发）。 */
export interface MergeLeg {
  wallet: string;
  eventSlug: string | null;
  side: "BUY" | "SELL" | string;
  firstTs: number;
  /** 行情快照里的 neg_risk；快照里没有是 null（不合）。 */
  negRisk: boolean | null;
}

/** 候选这一张能不能并进 leader 那一组（组里现在有 legs 张）。 */
export function canJoin(
  leader: MergeLeg,
  cand: MergeLeg,
  legs: number,
): boolean {
  return (
    legs < EVENT_MERGE_RULES.maxLegs &&
    leader.wallet.toLowerCase() === cand.wallet.toLowerCase() &&
    !!leader.eventSlug &&
    leader.eventSlug === cand.eventSlug &&
    leader.side === "BUY" &&
    cand.side === "BUY" &&
    Math.abs(cand.firstTs - leader.firstTs) <= EVENT_MERGE_RULES.maxGapSec &&
    leader.negRisk === false &&
    cand.negRisk === false
  );
}

/**
 * 页面上的分组（只是展示）：按首笔时刻从早到晚，每一张找最早的、还能再进人的组并进去，并不进的自己
 * 开一组。返回每一张的组号（组里第一张的下标），只有自己一张的组是 null。
 */
export function mergeGroups(legs: readonly MergeLeg[]): (number | null)[] {
  const order = legs
    .map((_, i) => i)
    .sort((a, b) => legs[a].firstTs - legs[b].firstTs || a - b);
  const groups: { lead: number; size: number }[] = [];
  const of: number[] = new Array(legs.length).fill(-1);
  for (const i of order) {
    const g = groups.find((g) => canJoin(legs[g.lead], legs[i], g.size));
    if (g) {
      g.size++;
      of[i] = g.lead;
    } else {
      groups.push({ lead: i, size: 1 });
      of[i] = i;
    }
  }
  const size = new Map(groups.map((g) => [g.lead, g.size]));
  return of.map((lead) => ((size.get(lead) ?? 1) > 1 ? lead : null));
}

// ---------------------------------------------------------------- 读库

/** 行情快照里这几个市场的 neg_risk；快照里没有的不在结果里。 */
export function negRiskOf(
  db: DB,
  cids: readonly string[],
): Map<string, boolean> {
  const out = new Map<string, boolean>();
  const uniq = [...new Set(cids.map((c) => c.toLowerCase()))];
  for (let i = 0; i < uniq.length; i += 400) {
    const part = uniq.slice(i, i + 400);
    const rows = db
      .prepare(
        `SELECT condition_id AS cid, neg_risk FROM market_latest
          WHERE condition_id IN (${part.map(() => "?").join(",")})`,
      )
      .all(...part) as { cid: string; neg_risk: number }[];
    for (const r of rows) out.set(r.cid, r.neg_risk === 1);
  }
  return out;
}

/**
 * 一条链所在的合并组：[消息原本属于的那条链, 并进来的链…]（按并进来的先后）；没合过是 null。
 */
export function mergeGroupOf(db: DB, rootId: number): number[] | null {
  const row = db
    .prepare("SELECT leader_root_id FROM order_event_merges WHERE root_id = ?")
    .get(rootId) as { leader_root_id: number } | undefined;
  const leader = row?.leader_root_id ?? rootId;
  const members = (
    db
      .prepare(
        "SELECT root_id FROM order_event_merges WHERE leader_root_id = ? ORDER BY merged_at, root_id",
      )
      .all(leader) as { root_id: number }[]
  ).map((r) => r.root_id);
  return members.length > 0 ? [leader, ...members] : null;
}

interface LeaderRow {
  root_id: number;
  wallet: string;
  side: string;
  condition_id: string;
  event_slug: string | null;
  first_ts: number;
}

/**
 * 这条链的首发能并进哪条链的消息：同一钱包、同一事件、10 秒内、已经发出去（Telegram 上有还在的根
 * 消息）的买入首发，自己不是并进别人的，组里不满 3 张，两边都不是多结果事件。几条都行取首笔最早的。
 */
export function findMergeLeader(
  db: DB,
  cand: {
    rootId: number;
    wallet: string;
    side: string;
    conditionId: string;
    eventSlug: string;
    firstTs: number;
  },
): number | null {
  if (!cand.eventSlug || cand.side !== "BUY") return null;
  const rows = db
    .prepare(
      `SELECT o.id AS root_id, o.wallet, o.side, o.condition_id, o.event_slug, o.first_ts
         FROM orders o
        WHERE o.wallet = ? AND o.event_slug = ? AND o.side = 'BUY' AND o.id != ?
          AND o.id = COALESCE(o.root_id, o.id) AND o.flip_of IS NULL
          AND o.first_ts BETWEEN ? AND ?
          AND o.id NOT IN (SELECT root_id FROM order_event_merges)
          AND EXISTS (SELECT 1 FROM order_messages m
                       WHERE m.root_id = o.id AND m.outlet = 'tg' AND m.role = 'root' AND m.state = 'live')
        ORDER BY o.first_ts, o.id`,
    )
    .all(
      cand.wallet.toLowerCase(),
      cand.eventSlug,
      cand.rootId,
      cand.firstTs - EVENT_MERGE_RULES.maxGapSec,
      cand.firstTs + EVENT_MERGE_RULES.maxGapSec,
    ) as LeaderRow[];
  if (rows.length === 0) return null;
  const neg = negRiskOf(db, [
    cand.conditionId,
    ...rows.map((r) => r.condition_id),
  ]);
  const me: MergeLeg = {
    wallet: cand.wallet,
    eventSlug: cand.eventSlug,
    side: cand.side,
    firstTs: cand.firstTs,
    negRisk: neg.get(cand.conditionId.toLowerCase()) ?? null,
  };
  const size = db.prepare(
    "SELECT COUNT(*) AS n FROM order_event_merges WHERE leader_root_id = ?",
  );
  for (const r of rows) {
    const legs = 1 + (size.get(r.root_id) as { n: number }).n;
    const leader: MergeLeg = {
      wallet: r.wallet,
      eventSlug: r.event_slug,
      side: r.side,
      firstTs: r.first_ts,
      negRisk: neg.get(r.condition_id.toLowerCase()) ?? null,
    };
    if (canJoin(leader, me, legs)) return r.root_id;
  }
  return null;
}

/** 记下一条链并进了 leader 那条消息。 */
export function recordMerge(
  db: DB,
  rootId: number,
  leaderRootId: number,
  nowSec: number,
): void {
  db.prepare(
    "INSERT OR IGNORE INTO order_event_merges (root_id, leader_root_id, merged_at) VALUES (?, ?, ?)",
  ).run(rootId, leaderRootId, nowSec);
}

/** 三处页面接口的新参数（S30）：只有 merge=1 才给分组，别的值和不带一样（响应逐字节不变）。 */
export const MERGE_PARAM = "merge";
export function mergeOn(raw: string | null): boolean {
  return raw === "1";
}

/**
 * 按订单视图的一批合单在页面上怎么分组（只是展示，开关关着也分）：能合的几张给同一个组键（组里首笔
 * 最早那一张的 key），自己一组的是 null。neg_risk 读行情快照，快照里没有的不合。
 */
export function pageMergeKeys(
  db: DB,
  rows: readonly {
    key: string;
    wallet: string;
    eventSlug: string | null;
    side: string;
    firstTs: number;
    conditionId: string | null;
  }[],
): (string | null)[] {
  const neg = negRiskOf(
    db,
    rows.flatMap((r) => (r.conditionId ? [r.conditionId] : [])),
  );
  const groups = mergeGroups(
    rows.map((r) => ({
      wallet: r.wallet,
      eventSlug: r.eventSlug,
      side: r.side,
      firstTs: r.firstTs,
      negRisk: r.conditionId
        ? (neg.get(r.conditionId.toLowerCase()) ?? null)
        : null,
    })),
  );
  return groups.map((g) => (g == null ? null : rows[g].key));
}
