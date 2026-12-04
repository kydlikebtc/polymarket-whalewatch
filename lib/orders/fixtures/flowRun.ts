import { createHash } from "node:crypto";
import { openDb, type DB } from "../../db";
import { FLOW_FLOOR_USD, runFlowBuckets } from "../../flowBuckets";
import { HOUR_SEC } from "../../seriesRollup";
import type { SmartTag } from "../../smartWallets";
import type { Trade } from "../../types";

// 资金流小时桶的回放样本(拆单聚合 S24,P22 验收 1):一段确定的成交流,按共识循环的节奏
// (每 5 分钟一轮、近 6 小时的窗口)喂给 runFlowBuckets,记下每一轮之后 series_flow_hour 的
// 逐笔几列和最后的 series_flow_1h。只用 P22 之前就有的接口,所以在改动前的代码上也跑得动:
// 改动前(c15209c)跑出来的存成 flowRun.golden.json,改动后的测试对着它逐字节比
// (lib/flowBuckets.order.test.ts)。
//
// 成交流:2026-11-10 00:00 UTC 前 2 小时到后 4 小时,40 个假钱包、12 个假市场。单笔金额五档都有
// (多数 $2k–10k,少数过 $100k 和 $1M),三成的出手拆成 2 到 5 笔(相邻 20 到 100 秒),有几次
// 跨过整点。每笔成交晚到 0 到 7 分钟(上游的延迟),一轮只看得到已经到了的。另有几笔结果序号
// 不对、金额是 0 的坏成交。第 9 轮窗口被截短到 50 分钟,第 17 轮卖出一边没抓到。
// 市场:1–8 在快照字典里(7、8 只在字典、不在总表),9、10 不在字典,11 是 5 分钟涨跌盘(认 slug),
// 12 是总表里标成短周期的盘。钱包:5 个聪明钱、1 个做市商(不算聪明钱),6 个本地缓存里出生
// 不到 7 天的新钱包。全是假的。

/** 起点:2026-11-10 00:00:00 UTC。 */
export const FLOW_RUN_T0 = Date.UTC(2026, 10, 10, 0, 0, 0) / 1000;
const ROUND_SEC = 300;
const WINDOW_SEC = 6 * HOUR_SEC;

/** P22 之前就有的 series_flow_hour 列(逐笔口径),按这个顺序读出来比。 */
export const FLOW_FILL_COLUMNS = [
  "ts",
  "through",
  "fills",
  "usd",
  "updated_at",
  "fills_10k",
  "usd_10k",
  "fills_50k",
  "usd_50k",
  "fills_100k",
  "usd_100k",
  "fills_1m",
  "usd_1m",
  "buy",
  "buy_10k",
  "buy_50k",
  "smart_fills",
  "smart_usd",
  "smart_buy",
  "fresh_fills",
  "fresh_usd",
  "fresh_buy",
] as const;

export interface FlowRunSnapshot {
  /** 每一轮之后逐笔几列的指纹:sha256(JSON),和那一轮的时刻。 */
  rounds: { at: number; sha: string }[];
  /** 最后一轮之后的 series_flow_hour(只有逐笔几列)。 */
  hours: Record<string, number | null>[];
  /** 最后一轮之后的 series_flow_1h。 */
  cells: Record<string, number>[];
}

/** mulberry32:够用的确定性随机数。 */
function rng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const wallet = (n: number): string => `0xf10${String(n).padStart(37, "0")}`;
const cid = (m: number): string => `0xc22${String(m).padStart(61, "0")}`;
const SHORT_START = FLOW_RUN_T0 - 2 * HOUR_SEC; // 5 分钟盘的开盘时刻,300 的整数倍

/** 一笔成交和它到上游的时刻。 */
export interface FlowRunTrade {
  trade: Trade;
  arriveAt: number;
}

/** 固定的成交流(同一个种子每次一样)。 */
export function flowRunTrades(): FlowRunTrade[] {
  const r = rng(22);
  const out: FlowRunTrade[] = [];
  let tx = 0;
  const sizeOf = (): number => {
    const u = r();
    if (u < 0.6) return 2_000 + Math.floor(r() * 8_000);
    if (u < 0.85) return 10_000 + Math.floor(r() * 40_000);
    if (u < 0.93) return 50_000 + Math.floor(r() * 50_000);
    if (u < 0.99) return 100_000 + Math.floor(r() * 400_000);
    return 1_000_000 + Math.floor(r() * 500_000);
  };
  const push = (o: {
    w: number;
    m: number;
    ts: number;
    usd: number;
    side: "BUY" | "SELL";
    outcome: number;
    price: number;
  }): void => {
    const slug =
      o.m === 11 ? `btc-updown-5m-${SHORT_START}` : `flow-run-${o.m}`;
    out.push({
      trade: {
        proxyWallet: wallet(o.w),
        side: o.side,
        asset: `22${o.m}${o.outcome}`,
        conditionId: cid(o.m),
        size: o.price > 0 ? o.usd / o.price : 100,
        price: o.price,
        timestamp: o.ts,
        title: `Flow run market ${o.m}`,
        slug,
        eventSlug: `flow-run-e${o.m}`,
        outcome: o.outcome === 0 ? "Yes" : "No",
        outcomeIndex: o.outcome,
        transactionHash: `0xf1${String(++tx).padStart(62, "0")}`,
      },
      arriveAt: o.ts + Math.floor(r() * 420),
    });
  };
  const from = FLOW_RUN_T0 - 2 * HOUR_SEC;
  const to = FLOW_RUN_T0 + 4 * HOUR_SEC;
  // 380 次出手,时刻均匀撒在六个小时里;另外 6 次特意压在整点前一分钟以内,跨过整点。
  const starts: number[] = [];
  for (let i = 0; i < 380; i++)
    starts.push(from + Math.floor(r() * (to - from)));
  for (let h = 1; h <= 6; h++)
    starts.push(from + h * HOUR_SEC - 30 - Math.floor(r() * 30));
  for (const start of starts) {
    const w = 1 + Math.floor(r() * 40);
    const m = 1 + Math.floor(r() * 12);
    const side = r() < 0.65 ? "BUY" : "SELL";
    const outcome = r() < 0.7 ? 0 : 1;
    const base = 0.05 + r() * 0.9;
    const n = r() < 0.3 ? 2 + Math.floor(r() * 4) : 1;
    let ts = start;
    for (let i = 0; i < n; i++) {
      const price = Math.min(0.99, Math.max(0.01, base + (r() - 0.5) * 0.02));
      push({ w, m, ts, usd: sizeOf(), side, outcome, price });
      ts += 20 + Math.floor(r() * 80);
    }
  }
  // 坏成交:结果序号不是 0 / 1,金额是 0。
  push({
    w: 3,
    m: 2,
    ts: FLOW_RUN_T0 + 1_000,
    usd: 5_000,
    side: "BUY",
    outcome: 2,
    price: 0.5,
  });
  push({
    w: 4,
    m: 3,
    ts: FLOW_RUN_T0 + 2_000,
    usd: 0,
    side: "SELL",
    outcome: 0,
    price: 0,
  });
  return out.sort((a, b) => a.trade.timestamp - b.trade.timestamp);
}

/** 字典、总表、新钱包缓存;聪明钱池。 */
function seed(db: DB): Map<string, SmartTag> {
  const dict = db.prepare(
    "INSERT INTO series_market (id, condition_id, first_seen, updated_at) VALUES (?, ?, 0, 0)",
  );
  const latest = db.prepare(
    `INSERT INTO market_latest (condition_id, market_id, rank, seen_at, short_window)
     VALUES (?, ?, ?, 0, ?)`,
  );
  for (let m = 1; m <= 8; m++) {
    dict.run(m, cid(m));
    if (m <= 6) latest.run(cid(m), m, m, 0);
  }
  latest.run(cid(12), null, 12, 1);
  const age = db.prepare(
    "INSERT INTO wallet_age (wallet, first_ts, fetched_at) VALUES (?, ?, 0)",
  );
  for (let w = 30; w <= 35; w++)
    age.run(wallet(w), FLOW_RUN_T0 - (w - 29) * 86_400);
  // 一个出生在 30 天前的,不算新钱包。
  age.run(wallet(36), FLOW_RUN_T0 - 30 * 86_400);
  const smart = new Map<string, SmartTag>();
  for (let w = 1; w <= 6; w++) {
    smart.set(wallet(w), {
      score: 80,
      winRate: 0.6,
      netPnl: 100_000,
      isWhitelist: false,
      isMarketMaker: w === 6,
    } as SmartTag);
  }
  return smart;
}

function fillRows(db: DB): Record<string, number | null>[] {
  return db
    .prepare(
      `SELECT ${FLOW_FILL_COLUMNS.join(", ")} FROM series_flow_hour ORDER BY ts`,
    )
    .all() as Record<string, number | null>[];
}

/**
 * 回放:第一轮在 00:05,之后每 5 分钟一轮,到 04:20(最后两个小时定稿)。返回的库留给调用方
 * 查合单列(用完自己关);只要逐笔的指纹时传 keep = false。
 */
export async function runFlowFixture(
  keep = false,
): Promise<{ snapshot: FlowRunSnapshot; db: DB | null }> {
  const db = openDb(":memory:");
  const smart = seed(db);
  const all = flowRunTrades();
  const rounds: { at: number; sha: string }[] = [];
  let i = 0;
  for (
    let at = FLOW_RUN_T0 + ROUND_SEC;
    at <= FLOW_RUN_T0 + 4 * HOUR_SEC + 20 * 60;
    at += ROUND_SEC, i++
  ) {
    // 第 9 轮成交太密,窗口被截短:只盖到 50 分钟前。
    const since = i === 9 ? at - 50 * 60 : at - WINDOW_SEC;
    const trades = all
      .filter(
        (x) =>
          x.arriveAt <= at &&
          x.trade.timestamp >= since &&
          x.trade.timestamp < at,
      )
      .map((x) => x.trade);
    await runFlowBuckets({
      db,
      trades,
      effectiveSinceSec: since,
      sideFailed: i === 17,
      floorUsd: FLOW_FLOOR_USD,
      windowAtSec: at,
      smart,
      pause: async () => {},
    });
    rounds.push({
      at,
      sha: createHash("sha256")
        .update(JSON.stringify(fillRows(db)))
        .digest("hex"),
    });
  }
  const snapshot: FlowRunSnapshot = {
    rounds,
    hours: fillRows(db),
    cells: db
      .prepare("SELECT * FROM series_flow_1h ORDER BY ts, market_id, bucket")
      .all() as Record<string, number>[],
  };
  if (!keep) {
    db.close();
    return { snapshot, db: null };
  }
  return { snapshot, db };
}
