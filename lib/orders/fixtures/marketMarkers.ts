import { DEFAULT_CONDITIONS } from "../../alertConditions";
import type { DB } from "../../db";
import { ROLLED_HOUR_KEY } from "../../seriesRollup";
import { dedupKey } from "../../trades";
import type { Trade } from "../../types";

// 市场卡标记「按合单、逐笔」两种画法（拆单聚合 S19，P17）的种子库：一个二元市场，几张引擎合单、
// 几组引擎之前的老行、共识和同批新钱包各一行、一行拆单累计过档，加上 K 线要的行情快照。逐笔画法
// （不带 markers 参数）的 K 线、复盘和对外复盘在改动之前录成 ./marketMarkers.golden.json，之后每次
// 比一遍，逐字节相同才算逐笔画法没变（P17 验收 2、4）。
//
// 钱包和交易哈希是假值（0x5eed 开头）。时刻都按 MARKERS_NOW 往前推。

/** 种子库的「此刻」：2026-12-03 12:22 UTC。 */
export const MARKERS_NOW = 1_796_300_520;
/** 此刻所在的整点（12:00）。 */
export const MARKERS_HOUR = 1_796_299_200;
/** 最新一轮行情快照（12:20）。 */
export const MARKERS_SWEEP = MARKERS_HOUR + 20 * 60;
export const MARKERS_CID = `0x${"7e".repeat(32)}`;
const OTHER_CID = `0x${"7f".repeat(32)}`;
const MID = 31;
const H = MARKERS_HOUR;

export const markersWallet = (n: number): string =>
  `0x5eed${String(n).padStart(36, "0")}`;
const tx = (n: number): string => `0x5eed${String(n).padStart(60, "0")}`;

interface Fill {
  n: number;
  /** 成交时刻。 */
  ts: number;
  w: number;
  side: "BUY" | "SELL";
  /** 0 = Yes，1 = No。 */
  idx: 0 | 1;
  usd: number;
  price: number;
  /** 提醒行的类型；null = 没过门槛，没有提醒行（只在合单里）。 */
  type: "large" | "smart" | null;
  cid?: string;
}

export function markersTrade(f: Fill): Trade {
  const size = Math.round((f.usd / f.price) * 1e6) / 1e6;
  return {
    proxyWallet: markersWallet(f.w),
    side: f.side,
    asset: `tok-${f.idx}`,
    conditionId: f.cid ?? MARKERS_CID,
    size,
    price: f.price,
    timestamp: f.ts,
    title: "Seed market for markers?",
    slug: "seed-markers",
    eventSlug: "ev-markers",
    outcome: f.idx === 0 ? "Yes" : "No",
    outcomeIndex: f.idx,
    transactionHash: tx(f.n),
  };
}

const E1_FIRST = H - 5 * 3600;
const E2_FIRST = H - 3 * 3600;
const L1_FIRST = H - 30 * 3600;
const OLD_FIRST = H - 9 * 86_400;

/** 引擎合单 1：钱包 1 买 Yes，四笔过门槛（同一秒两笔）、一笔抓取下限以下的，42 秒。 */
const E1: Fill[] = [
  {
    n: 1,
    ts: E1_FIRST,
    w: 1,
    side: "BUY",
    idx: 0,
    usd: 110_000,
    price: 0.57,
    type: "large",
  },
  {
    n: 2,
    ts: E1_FIRST,
    w: 1,
    side: "BUY",
    idx: 0,
    usd: 60_000,
    price: 0.565,
    type: "large",
  },
  {
    n: 3,
    ts: E1_FIRST + 20,
    w: 1,
    side: "BUY",
    idx: 0,
    usd: 3_000,
    price: 0.57,
    type: null,
  },
  {
    n: 4,
    ts: E1_FIRST + 30,
    w: 1,
    side: "BUY",
    idx: 0,
    usd: 50_000,
    price: 0.575,
    type: "large",
  },
  {
    n: 5,
    ts: E1_FIRST + 42,
    w: 1,
    side: "BUY",
    idx: 0,
    usd: 39_307,
    price: 0.572,
    type: "large",
  },
];
/** 引擎合单 2：钱包 2（聪明钱）卖 No，两笔，50 秒，正式期。 */
const E2: Fill[] = [
  {
    n: 6,
    ts: E2_FIRST,
    w: 2,
    side: "SELL",
    idx: 1,
    usd: 20_000,
    price: 0.4,
    type: "smart",
  },
  {
    n: 7,
    ts: E2_FIRST + 50,
    w: 2,
    side: "SELL",
    idx: 1,
    usd: 15_000,
    price: 0.41,
    type: "smart",
  },
];
/** 引擎合单 3：钱包 5 一笔。 */
const E3: Fill[] = [
  {
    n: 8,
    ts: H - 3600,
    w: 5,
    side: "BUY",
    idx: 0,
    usd: 12_000,
    price: 0.61,
    type: "large",
  },
];
/** 引擎之前的老行：钱包 3 三笔（20、25 秒），十分钟后又一笔（另一张）；钱包 4 一笔 No。 */
const LOOSE: Fill[] = [
  {
    n: 9,
    ts: L1_FIRST,
    w: 3,
    side: "BUY",
    idx: 0,
    usd: 11_000,
    price: 0.48,
    type: "large",
  },
  {
    n: 10,
    ts: L1_FIRST + 20,
    w: 3,
    side: "BUY",
    idx: 0,
    usd: 12_500,
    price: 0.49,
    type: "large",
  },
  {
    n: 11,
    ts: L1_FIRST + 45,
    w: 3,
    side: "BUY",
    idx: 0,
    usd: 10_200,
    price: 0.485,
    type: "large",
  },
  {
    n: 12,
    ts: L1_FIRST + 645,
    w: 3,
    side: "BUY",
    idx: 0,
    usd: 13_000,
    price: 0.5,
    type: "large",
  },
  {
    n: 13,
    ts: H - 2 * 3600,
    w: 4,
    side: "BUY",
    idx: 1,
    usd: 14_000,
    price: 0.35,
    type: "large",
  },
  // 九天前（近 7 天视图之外）：钱包 6 两笔，隔 60 秒。
  {
    n: 14,
    ts: OLD_FIRST,
    w: 6,
    side: "BUY",
    idx: 0,
    usd: 16_000,
    price: 0.3,
    type: "large",
  },
  {
    n: 15,
    ts: OLD_FIRST + 60,
    w: 6,
    side: "BUY",
    idx: 0,
    usd: 18_000,
    price: 0.31,
    type: "large",
  },
  // 别的市场：不画。
  {
    n: 16,
    ts: H - 2 * 3600,
    w: 7,
    side: "BUY",
    idx: 0,
    usd: 20_000,
    price: 0.5,
    type: "large",
    cid: OTHER_CID,
  },
];

/** 复盘近 7 天视图的上游大额成交（空心圈）。 */
export const MARKERS_WINDOW_TRADES: Trade[] = [...E1, ...E2, ...E3, ...LOOSE]
  .filter((f) => f.ts >= MARKERS_NOW - 7 * 86_400 && f.cid == null)
  .map(markersTrade);

/** 复盘的上游假数：gamma 元数据、1 分钟曲线、10 分钟曲线。 */
export const MARKERS_META = {
  [MARKERS_CID]: {
    conditionId: MARKERS_CID,
    outcomes: ["Yes", "No"],
    clobTokenIds: ["TOK_YES", "TOK_NO"],
    closed: false,
  },
};
export const MARKERS_FINE = {
  points: [0, 1, 2, 3, 4, 5, 6].map((d) => ({
    t: MARKERS_NOW - (7 - d) * 86_400 + 60,
    p: 0.45 + d * 0.02,
  })),
  truncated: false,
};
export const MARKERS_FULL = [12, 10, 8, 6, 4, 2, 0].map((d) => ({
  t: MARKERS_NOW - d * 86_400 - 600,
  p: 0.3 + (12 - d) * 0.025,
}));

interface OrderSeed {
  id: number;
  fills: Fill[];
  mode: "shadow" | "live";
  smart: 0 | 1;
}

function seedOrder(db: DB, o: OrderSeed): void {
  const first = o.fills[0];
  const last = o.fills[o.fills.length - 1];
  const t = o.fills.map(markersTrade);
  const usd = o.fills.reduce((s, f) => s + f.usd, 0);
  const shares = t.reduce((s, x) => s + x.size, 0);
  db.prepare(
    `INSERT INTO orders (id, open_key, root_id, seq, role, wallet, asset, side, condition_id, outcome,
       outcome_index, title, slug, event_slug, first_ts, last_ts, fills, usd, shares, vwap, anchored,
       anchored_usd, small_only, state, fired_at, mode, smart, rule_version)
     VALUES (?, ?, ?, 0, 'root', ?, ?, ?, ?, ?, ?, 'Seed market for markers?', 'seed-markers',
       'ev-markers', ?, ?, ?, ?, ?, ?, ?, ?, 0, 'closed', ?, ?, ?, 1)`,
  ).run(
    o.id,
    `${t[0].proxyWallet}:${t[0].asset}:${t[0].side}:${first.ts}`,
    o.id,
    t[0].proxyWallet,
    t[0].asset,
    first.side,
    MARKERS_CID,
    t[0].outcome,
    first.idx,
    first.ts,
    last.ts,
    o.fills.length,
    usd,
    shares,
    usd / shares,
    o.fills.filter((f) => f.type != null).length,
    o.fills.filter((f) => f.type != null).reduce((s, f) => s + f.usd, 0),
    first.ts,
    o.mode,
    o.smart,
  );
  const ins = db.prepare(
    `INSERT INTO order_fills (dedup_key, order_id, root_id, ts, usd, size, price, tx, anchored, taker, counted, source, caught_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 'feed', ?)`,
  );
  o.fills.forEach((f, i) => {
    ins.run(
      dedupKey(t[i]),
      o.id,
      o.id,
      f.ts,
      f.usd,
      t[i].size,
      f.price,
      t[i].transactionHash,
      f.type != null ? 1 : 0,
      f.ts + 20,
    );
  });
  // 一笔挂单成交：记在合单表里但不计入合计（counted = 0），哪种画法都不该看到它。
  ins.run(
    `${tx(90 + o.id)}:maker`,
    o.id,
    o.id,
    last.ts,
    5_000,
    5_000 / last.price,
    last.price,
    tx(90 + o.id),
    0,
    null,
  );
  db.prepare(
    "UPDATE order_fills SET taker = 0, counted = 0, source = 'reread' WHERE dedup_key = ?",
  ).run(`${tx(90 + o.id)}:maker`);
}

/**
 * 写种子：逐笔提醒行（过门槛的那些）、三张引擎合单、共识和同批新钱包各一行、一行拆单累计过档，
 * 和 K 线要的市场字典、快照、小时线。
 */
export function seedMarkersDb(db: DB): void {
  const insAlert = db.prepare(
    "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
  );
  for (const f of [...E1, ...E2, ...E3, ...LOOSE]) {
    if (f.type == null) continue;
    const t = markersTrade(f);
    insAlert.run(
      f.type,
      dedupKey(t),
      JSON.stringify({ ...t, params: DEFAULT_CONDITIONS }),
      t.timestamp,
    );
  }
  seedOrder(db, { id: 1, fills: E1, mode: "shadow", smart: 0 });
  seedOrder(db, { id: 2, fills: E2, mode: "live", smart: 1 });
  seedOrder(db, { id: 3, fills: E3, mode: "live", smart: 0 });
  insAlert.run(
    "consensus",
    `consensus:${MARKERS_CID}:0:3`,
    JSON.stringify({
      title: "Seed market for markers?",
      outcome: "Yes",
      outcomeIndex: 0,
      conditionId: MARKERS_CID,
      eventSlug: "ev-markers",
      avgBuyPrice: 0.6,
      walletCount: 3,
      totalNetUsd: 45_000,
      lastTs: H - 4 * 3600 - 100,
    }),
    H - 4 * 3600,
  );
  insAlert.run(
    "cohort",
    `cohort:${MARKERS_CID}:Yes:3`,
    JSON.stringify({
      conditionId: MARKERS_CID,
      outcome: "Yes",
      outcomeIndex: 0,
      avgBuyPrice: 0.55,
      walletCount: 3,
      totalNetUsd: 30_000,
      lastTs: H - 6 * 3600 - 300,
    }),
    H - 6 * 3600,
  );
  db.prepare(
    `INSERT INTO accum_alerts
       (wallet, condition_id, outcome_index, outcome, title, event_slug, tier_usd, exposure_usd,
        buy_usd, sell_usd, buy_count, max_buy_usd, avg_buy_price, price_at, first_ts, last_ts, window_sec,
        floor_usd, rule_version, created_at)
     VALUES (?, ?, 0, 'Yes', 'Seed market for markers?', 'ev-markers', 50000, 52000, 52000, 0, 9, 8000,
       0.52, 0.53, ?, ?, 86400, 2000, 1, ?)`,
  ).run(
    markersWallet(8),
    MARKERS_CID,
    H - 9 * 3600,
    H - 7 * 3600,
    H - 7 * 3600,
  );

  // K 线：市场十天前进字典，最新一轮快照 12:20，小时线卷到 11:00 那一小时。
  db.prepare(
    `INSERT INTO series_market (id, condition_id, outcome0, outcome1, first_seen, updated_at)
     VALUES (?, ?, 'Yes', 'No', ?, ?)`,
  ).run(MID, MARKERS_CID, H - 10 * 86_400, H - 10 * 86_400);
  db.prepare(
    `INSERT INTO market_latest (condition_id, market_id, rank, seen_at, neg_risk)
     VALUES (?, ?, 3, ?, 0)`,
  ).run(MARKERS_CID, MID, MARKERS_NOW - 60);
  db.prepare(
    `INSERT INTO series_sweep (ts, started_at, ms, pages, listed, stored, complete)
     VALUES (?, ?, 1000, 2, 1000, 1000, 1)`,
  ).run(MARKERS_SWEEP, MARKERS_SWEEP);
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    ROLLED_HOUR_KEY,
    String(H - 3600),
  );
  const five = db.prepare(
    "INSERT INTO series_market_5m (ts, market_id, price, spread, liq, vol) VALUES (?, ?, ?, 100, 5000, ?)",
  );
  for (let i = 0; i < 5; i++) {
    five.run(
      MARKERS_SWEEP - i * 300,
      MID,
      6000 - i * 20,
      2_000_000 - i * 5_000,
    );
  }
  const hour = db.prepare(
    `INSERT INTO series_market_1h (market_id, ts, o, h, l, c, vol, liq, spread, oi, n)
     VALUES (?, ?, ?, ?, ?, ?, ?, 5000, 100, NULL, 12)`,
  );
  for (let i = 1; i <= 36; i++) {
    const c = 5200 + (i % 7) * 60;
    hour.run(
      MID,
      H - i * 3600,
      c - 40,
      c + 80,
      c - 90,
      c,
      1_900_000 - i * 4_000,
    );
  }
}
