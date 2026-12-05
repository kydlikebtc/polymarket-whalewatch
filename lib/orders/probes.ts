import type { DB } from "../db";
import { dedupKey, notionalUsd } from "../trades";
import type { Trade } from "../types";

// 试单雷达（拆单聚合 S33，P31）：聪明钱池里的钱包在一个近 30 天没碰过的市场先下几百美元的小单，
// 随后下大单。点名补读（./reread.ts）给首发那一张合单读「触发时」那一次时，时间窗往前多读 5 分钟；
// 同一代币、同一方向、在首笔之前 5 分钟以内、低于 $2,000 的吃单记进 probe_fills（留 90 天，和
// order_fills 一起清）。研究读数，只在管理页「合单校准」。
//
// - 只看聪明钱池（smart_wallets 里有的）。
// - 「没碰过」：首笔之前 30 天里，这个钱包在这个市场没有告警（载荷里的成交时刻在首笔之前）、没有别的
//   合单。
// - 多读的 5 分钟算在同一次读里：请求数、每轮上限、超时都不变。补读原有的读数（order_rereads 那一
//   行、计入合计的小单、挂单成交）只看原来的时间窗，逐字节不变。
// - 只看得到后面跟了大单的试单（补读只在合单触发时读），卡片上写明这个偏差。

export const PROBE_RULES = {
  /** 首笔之前往前多读几秒。 */
  lookbackSec: 300,
  /** 试单的金额上限（不含）。 */
  maxUsd: 2_000,
  /** 「没碰过」：首笔之前几天里没有告警、没有别的合单。 */
  untouchedDays: 30,
  /** probe_fills 留几天。 */
  keepDays: 90,
  /** 管理页卡片看近几天。 */
  cardDays: 30,
  /** 卡片最多列几行。 */
  cardRows: 30,
} as const;

interface ProbeOrderRow {
  id: number;
  root_id: number;
  role: string;
  wallet: string;
  condition_id: string;
  first_ts: number;
}

/**
 * 这张合单要不要往前多读：首发（role = root）、钱包在聪明钱池里、首笔之前 30 天这个市场没碰过。
 * 要就返回多读的起点（首笔 − 5 分钟），不要返回 null。
 */
export function probeFrom(db: DB, o: ProbeOrderRow): number | null {
  if (o.role !== "root") return null;
  const w = o.wallet.toLowerCase();
  const pool = db
    .prepare("SELECT 1 FROM smart_wallets WHERE lower(address) = ? LIMIT 1")
    .get(w);
  if (!pool) return null;
  const since = o.first_ts - PROBE_RULES.untouchedDays * 86_400;
  const cid = o.condition_id.toLowerCase();
  const order = db
    .prepare(
      `SELECT 1 FROM orders
        WHERE wallet = ? AND lower(condition_id) = ? AND root_id != ?
          AND first_ts >= ? AND first_ts < ? LIMIT 1`,
    )
    .get(w, cid, o.root_id, since, o.first_ts);
  if (order) return null;
  // 告警行：created_at 比成交晚几秒到几分钟，按 created_at 放宽到首笔之后 10 分钟走索引，再按载荷里
  // 的成交时刻卡在首笔之前（这张合单自己的告警在首笔或之后）。
  const alert = db
    .prepare(
      `SELECT 1 FROM alerts a
        WHERE a.created_at >= ? AND a.created_at <= ?
          AND a.payload LIKE ? AND json_valid(a.payload)
          AND lower(json_extract(a.payload, '$.proxyWallet')) = ?
          AND lower(json_extract(a.payload, '$.conditionId')) = ?
          AND json_extract(a.payload, '$.timestamp') < ?
        LIMIT 1`,
    )
    .get(since, o.first_ts + 600, `%${w}%`, w, cid, o.first_ts);
  if (alert) return null;
  return o.first_ts - PROBE_RULES.lookbackSec;
}

export interface ProbeFill {
  key: string;
  ts: number;
  usd: number;
  price: number;
  /** 比合单首笔早几秒。 */
  leadSec: number;
}

/** 读回来的吃单里挑试单：同钱包、同代币、同方向，首笔之前 5 分钟以内，低于 $2,000。 */
export function pickProbeFills(
  w: { wallet: string; asset: string; side: string; start: number },
  taker: readonly Trade[],
): ProbeFill[] {
  const seen = new Set<string>();
  const out: ProbeFill[] = [];
  for (const t of taker) {
    const k = dedupKey(t);
    if (seen.has(k)) continue;
    const usd = notionalUsd(t);
    if (
      t.proxyWallet.toLowerCase() !== w.wallet ||
      t.asset !== w.asset ||
      t.side !== w.side ||
      !(t.timestamp < w.start) ||
      t.timestamp < w.start - PROBE_RULES.lookbackSec ||
      !(usd > 0) ||
      !(usd < PROBE_RULES.maxUsd)
    ) {
      continue;
    }
    seen.add(k);
    out.push({
      key: k,
      ts: t.timestamp,
      usd,
      price: t.price,
      leadSec: w.start - t.timestamp,
    });
  }
  return out.sort((a, b) => a.ts - b.ts);
}

/** 记下试单（同一张合单、同一笔不重复）。返回新写了几行。 */
export function recordProbeFills(
  db: DB,
  o: {
    orderId: number;
    rootId: number;
    wallet: string;
    asset: string;
    conditionId: string;
  },
  fills: readonly ProbeFill[],
  nowSec: number,
): number {
  if (fills.length === 0) return 0;
  const ins = db.prepare(
    `INSERT OR IGNORE INTO probe_fills (order_id, dedup_key, root_id, wallet, asset, condition_id, ts, usd,
       price, lead_sec, found_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  let n = 0;
  for (const f of fills) {
    n += ins.run(
      o.orderId,
      f.key,
      o.rootId,
      o.wallet.toLowerCase(),
      o.asset,
      o.conditionId.toLowerCase(),
      f.ts,
      f.usd,
      f.price,
      f.leadSec,
      nowSec,
    ).changes;
  }
  return n;
}

export interface ProbeRow {
  orderId: number;
  wallet: string;
  conditionId: string;
  title: string | null;
  outcome: string | null;
  /** 合单首笔时刻。 */
  firstTs: number;
  orderUsd: number;
  probes: number;
  probeUsd: number;
  /** 最早那一笔试单比首笔早几秒。 */
  leadSec: number;
}

export interface ProbeCard {
  since: number;
  /** 窗口里的试单笔数。 */
  fills: number;
  /** 有试单的首发合单张数。 */
  orders: number;
  /** 窗口里的首发合单张数（分母）。 */
  roots: number;
  /** 有试单的合单里最早那一笔试单的提前秒数：中位数、25 和 75 分位；没有是 null。 */
  lead: { p25: number; median: number; p75: number } | null;
  rows: ProbeRow[];
  capped: boolean;
  rules: typeof PROBE_RULES;
}

function quantile(sorted: readonly number[], q: number): number {
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

/** 管理页「合单校准」的试单雷达卡片：近 30 天（按合单首笔）。 */
export function loadProbeCard(db: DB, nowSec: number): ProbeCard {
  const since = nowSec - PROBE_RULES.cardDays * 86_400;
  const rows = db
    .prepare(
      `SELECT o.id AS orderId, o.wallet, o.condition_id AS conditionId, o.first_ts AS firstTs,
              o.usd AS orderUsd, o.title, o.outcome,
              COUNT(p.dedup_key) AS probes, SUM(p.usd) AS probeUsd, MAX(p.lead_sec) AS leadSec
         FROM probe_fills p
         JOIN orders o ON o.id = p.order_id
        WHERE o.first_ts >= ?
        GROUP BY o.id
        ORDER BY o.first_ts DESC, o.id DESC`,
    )
    .all(since) as ProbeRow[];
  const roots = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM orders WHERE role = 'root' AND first_ts >= ?",
      )
      .get(since) as { n: number }
  ).n;
  const leads = rows.map((r) => r.leadSec).sort((a, b) => a - b);
  return {
    since,
    fills: rows.reduce((s, r) => s + r.probes, 0),
    orders: rows.length,
    roots,
    lead:
      leads.length > 0
        ? {
            p25: quantile(leads, 0.25),
            median: quantile(leads, 0.5),
            p75: quantile(leads, 0.75),
          }
        : null,
    rows: rows.slice(0, PROBE_RULES.cardRows),
    capped: rows.length > PROBE_RULES.cardRows,
    rules: PROBE_RULES,
  };
}
