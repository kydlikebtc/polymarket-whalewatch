import type { DB } from "../db";
import { orderHashEvidence, type ReceiptLog } from "../orderHash";

// 链上订单哈希校准（拆单聚合 S35，P33）。用链上成交事件里的订单哈希当真值，核对合单引擎「同一张订单」
// 的判定。研究读数，只在管理页「合单校准」。
//
// 流程（读链不在生产服务器上做）：研究脚本 scripts/order-hash-calibrate.ts 在运行器或自己的电脑上跑，
// 先从管理员接口 GET /api/admin/orders/hash-calibration?sample=1 取样本（近 7 天、最多 200 张合单和
// 它们的吃单成交、交易哈希），按交易哈希读 Polygon 回执，用 calibrate() 比，再把结果 POST 回同一个
// 接口，写进 order_hash_calibration，卡片读它。
//
// - 只看吃单方是合单钱包的成交（order_fills taker = 1）：订单哈希对吃单方才是它自己的订单，在回执里
//   它在成交事件「挂单方」那一格（订单的 maker 就是下单的钱包，lib/orderHash.ts）。
// - 一致：一张合单的成交订单哈希全相同，而且这个哈希的成交都在这张合单里。
// - 拆开：一张合单的哈希也出现在同一钱包、同一代币的别的合单的成交上（引擎把一张订单拆成了几张）。
// - 合并：一张合单的成交带着两个以上的订单哈希（引擎把几张订单合成了一张）。
// - 认不出：有成交读不到回执、或者回执里认不出这个钱包自己的订单哈希。
// 一张合单可以既拆开又合并，两类都计。

export const HASH_CALIBRATION_RULES = {
  /** 样本看近几天的合单。 */
  sampleDays: 7,
  /** 一次最多抽几张合单。 */
  maxOrders: 200,
  /** 卡片列最近几次。 */
  cardRuns: 10,
  /** 结果留几天（一次一行，写的时候顺手清）。 */
  keepDays: 90,
} as const;

export interface SampleFill {
  tx: string;
  ts: number;
  usd: number;
}

export interface SampleOrder {
  orderId: number;
  wallet: string;
  asset: string;
  firstTs: number;
  fills: SampleFill[];
}

export interface HashSample {
  since: number;
  orders: SampleOrder[];
}

/** 管理员接口给研究脚本的样本：近 7 天收了单的合单（最新的在前，最多 200 张），每张的吃单成交。 */
export function loadHashSample(db: DB, nowSec: number): HashSample {
  const since = nowSec - HASH_CALIBRATION_RULES.sampleDays * 86_400;
  const orders = db
    .prepare(
      `SELECT o.id AS orderId, lower(o.wallet) AS wallet, o.asset, o.first_ts AS firstTs
         FROM orders o
        WHERE o.first_ts >= ? AND o.state = 'closed'
          AND EXISTS (SELECT 1 FROM order_fills f WHERE f.order_id = o.id AND f.taker = 1 AND f.tx IS NOT NULL)
        ORDER BY o.first_ts DESC, o.id DESC LIMIT ?`,
    )
    .all(since, HASH_CALIBRATION_RULES.maxOrders) as Omit<
    SampleOrder,
    "fills"
  >[];
  const fills = db.prepare(
    `SELECT lower(tx) AS tx, ts, usd FROM order_fills
      WHERE order_id = ? AND taker = 1 AND tx IS NOT NULL ORDER BY ts, dedup_key`,
  );
  return {
    since,
    orders: orders.map((o) => ({
      ...o,
      fills: fills.all(o.orderId) as SampleFill[],
    })),
  };
}

export interface CalibrationResult {
  /** 样本合单数。 */
  orders: number;
  consistent: number;
  split: number;
  merged: number;
  unknown: number;
  /** 读了几笔交易的回执、几笔没读到。 */
  txs: number;
  txErrors: number;
}

/**
 * 比：receipts 是交易哈希（小写）到回执日志的表，读不到的不在表里。规则见文件头。
 */
export function calibrate(
  sample: readonly SampleOrder[],
  receipts: ReadonlyMap<string, readonly ReceiptLog[]>,
): CalibrationResult {
  const txs = new Set(sample.flatMap((o) => o.fills.map((f) => f.tx)));
  // 每张合单读出来的订单哈希；有认不出的成交是 null。
  const hashes = new Map<number, Set<string> | null>();
  // 订单哈希 → 带着它的合单（同一钱包、同一代币）。
  const owners = new Map<string, Set<number>>();
  for (const o of sample) {
    const set = new Set<string>();
    let unknown = o.fills.length === 0;
    for (const f of o.fills) {
      const logs = receipts.get(f.tx.toLowerCase());
      if (!logs) {
        unknown = true;
        continue;
      }
      const own = orderHashEvidence(logs, o.wallet).ownOrderHashes;
      if (own.length === 0) unknown = true;
      for (const h of own) set.add(h);
    }
    hashes.set(o.orderId, unknown ? null : set);
    for (const h of set) {
      const k = `${o.wallet}|${o.asset}|${h}`;
      const s = owners.get(k) ?? new Set<number>();
      s.add(o.orderId);
      owners.set(k, s);
    }
  }
  const out: CalibrationResult = {
    orders: sample.length,
    consistent: 0,
    split: 0,
    merged: 0,
    unknown: 0,
    txs: txs.size,
    txErrors: [...txs].filter((t) => !receipts.has(t.toLowerCase())).length,
  };
  for (const o of sample) {
    const set = hashes.get(o.orderId);
    if (set == null) {
      out.unknown++;
      continue;
    }
    const merged = set.size > 1;
    const split = [...set].some(
      (h) => (owners.get(`${o.wallet}|${o.asset}|${h}`)?.size ?? 0) > 1,
    );
    if (merged) out.merged++;
    if (split) out.split++;
    if (!merged && !split) out.consistent++;
  }
  return out;
}

export interface CalibrationRun extends CalibrationResult {
  runAt: number;
  since: number;
}

/** 写一次结果（管理员接口 POST 用），顺手清掉留够了的。 */
export function recordCalibration(
  db: DB,
  run: CalibrationRun,
  nowSec: number,
): void {
  db.prepare("DELETE FROM order_hash_calibration WHERE run_at < ?").run(
    nowSec - HASH_CALIBRATION_RULES.keepDays * 86_400,
  );
  db.prepare(
    `INSERT OR REPLACE INTO order_hash_calibration (run_at, since, orders, consistent, split, merged, unknown, txs, tx_errors)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    run.runAt,
    run.since,
    run.orders,
    run.consistent,
    run.split,
    run.merged,
    run.unknown,
    run.txs,
    run.txErrors,
  );
}

export interface HashCalibrationCard {
  runs: CalibrationRun[];
  rules: typeof HASH_CALIBRATION_RULES;
}

/** 管理页卡片：最近几次的结果，新的在前。 */
export function loadHashCalibrationCard(db: DB): HashCalibrationCard {
  const runs = db
    .prepare(
      `SELECT run_at AS runAt, since, orders, consistent, split, merged, unknown, txs, tx_errors AS txErrors
         FROM order_hash_calibration ORDER BY run_at DESC LIMIT ?`,
    )
    .all(HASH_CALIBRATION_RULES.cardRuns) as CalibrationRun[];
  return { runs, rules: HASH_CALIBRATION_RULES };
}

/** POST 进来的结果先过一遍：数都是非负整数、拆合一致不超过样本数、起点不晚于运行时间。不对返回 null。 */
export function parseCalibrationRun(body: unknown): CalibrationRun | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const keys = [
    "runAt",
    "since",
    "orders",
    "consistent",
    "split",
    "merged",
    "unknown",
    "txs",
    "txErrors",
  ] as const;
  const out: Record<string, number> = {};
  for (const k of keys) {
    const v = b[k];
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0) return null;
    out[k] = v;
  }
  const r = out as unknown as CalibrationRun;
  if (r.orders > HASH_CALIBRATION_RULES.maxOrders) return null;
  if (r.consistent + r.unknown > r.orders) return null;
  if (r.split > r.orders || r.merged > r.orders) return null;
  if (r.txErrors > r.txs) return null;
  if (r.since > r.runAt) return null;
  return r;
}
