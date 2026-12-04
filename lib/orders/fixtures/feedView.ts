import { DEFAULT_CONDITIONS } from "../../alertConditions";
import type { DB } from "../../db";
import { dedupKey } from "../../trades";
import type { Trade } from "../../types";

// 「按成交、按订单」两种视图（拆单聚合 S18，P16）的种子库：鲸鱼动态（/api/whale-feed）和成交页
// （/api/scan）各几组参数，不带 view 时的响应在改动之前录成 ./feedFillView.golden.json，之后每次
// 比一遍，逐字节相同才算默认视图没变（P16 验收 1）。库里同时有合单表的行：默认视图不读它们。
//
// 钱包和交易哈希是假值（0xfeed 开头）。成交时间都按 FEED_VIEW_NOW 往前推。

/** 种子库的「此刻」：2026-12-03 12:00 UTC。 */
export const FEED_VIEW_NOW = 1_796_299_200;

const wallet = (n: number): string => `0xfeed${String(n).padStart(36, "0")}`;
const tx = (n: number): string => `0xfeed${String(n).padStart(60, "0")}`;
const cid = (n: number): string => `0xc0de${String(n).padStart(60, "0")}`;

interface Row {
  n: number;
  /** 离此刻多少秒。 */
  ago: number;
  w: number;
  m: number;
  side: "BUY" | "SELL";
  usd: number;
  price: number;
}

// 市场 m 的结果代币是 tok-m，事件是 ev-m。
const ROWS: Row[] = [
  // 钱包 1 在市场 1 上 70 秒里分三笔买入，每笔不到 5 万、合计过 5 万（没有合单记录：现切）。
  { n: 1, ago: 1800, w: 1, m: 1, side: "BUY", usd: 15_000, price: 0.41 },
  { n: 2, ago: 1760, w: 1, m: 1, side: "BUY", usd: 20_000, price: 0.42 },
  { n: 3, ago: 1730, w: 1, m: 1, side: "BUY", usd: 18_000, price: 0.42 },
  // 钱包 2 卖出一笔（聪明钱）。
  { n: 4, ago: 3000, w: 2, m: 2, side: "SELL", usd: 12_000, price: 0.66 },
  // 钱包 3 两笔买入，合单表里记着（另有一笔抓取下限以下的和一笔挂单成交）。
  { n: 5, ago: 600, w: 3, m: 3, side: "BUY", usd: 11_000, price: 0.3 },
  { n: 6, ago: 590, w: 3, m: 3, side: "BUY", usd: 30_000, price: 0.31 },
  // 钱包 4 两小时前一笔 6 万。
  { n: 7, ago: 7200, w: 4, m: 4, side: "BUY", usd: 60_000, price: 0.55 },
  // 25 小时前：24 小时窗外。
  { n: 8, ago: 90_000, w: 5, m: 5, side: "BUY", usd: 40_000, price: 0.2 },
  // 钱包 6 五小时前两笔，隔 300 秒（间隔外，两张）。
  { n: 9, ago: 18_000, w: 6, m: 6, side: "SELL", usd: 25_000, price: 0.7 },
  { n: 10, ago: 17_700, w: 6, m: 6, side: "SELL", usd: 26_000, price: 0.71 },
];

const SMART_WALLETS = new Set([2]);

export function feedViewTrade(r: Row): Trade {
  const size = Math.round((r.usd / r.price) * 1e6) / 1e6;
  return {
    proxyWallet: wallet(r.w),
    side: r.side,
    asset: `tok-${r.m}`,
    conditionId: cid(r.m),
    size,
    price: r.price,
    timestamp: FEED_VIEW_NOW - r.ago,
    title: `Seed market ${r.m}?`,
    slug: `seed-market-${r.m}`,
    eventSlug: `ev-${r.m}`,
    outcome: r.side === "BUY" ? "Yes" : "No",
    outcomeIndex: r.side === "BUY" ? 0 : 1,
    transactionHash: tx(r.n),
  };
}

/** 成交页的上游窗口（/api/scan 的假深扫）：上面那些，加两笔抓取下限以下的。 */
export const SCAN_VIEW_TRADES: Trade[] = [
  ...ROWS.filter((r) => r.ago <= 86_400).map(feedViewTrade),
  feedViewTrade({
    n: 11,
    ago: 1780,
    w: 1,
    m: 1,
    side: "BUY",
    usd: 6_000,
    price: 0.41,
  }),
  feedViewTrade({
    n: 12,
    ago: 100,
    w: 7,
    m: 7,
    side: "BUY",
    usd: 3_000,
    price: 0.9,
  }),
].sort((a, b) => b.timestamp - a.timestamp);

/** 鲸鱼动态录下来的几组参数（"" 是全部默认）。 */
export const FEED_VIEW_QUERIES = [
  "",
  "?kind=trade&minUsd=10000&win=4h",
  "?minUsd=50000",
  "?kind=trade&wide=1",
  "?win=7d&cat=all",
];

/** 成交页录下来的几组参数。 */
export const SCAN_VIEW_QUERIES = [
  "",
  "?minUsd=50000&side=BUY&hours=6",
  "?minUsd=5000",
  "?minUsd=20000&side=SELL",
];

/** 写种子：逐笔提醒、一行共识、一笔组合单、事件的品类缓存，和钱包 3 那两笔的合单记录。 */
export function seedFeedViewDb(db: DB): void {
  const insAlert = db.prepare(
    "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
  );
  for (const r of ROWS) {
    const t = feedViewTrade(r);
    insAlert.run(
      SMART_WALLETS.has(r.w) ? "smart" : "large",
      dedupKey(t),
      JSON.stringify({ ...t, params: DEFAULT_CONDITIONS }),
      t.timestamp,
    );
  }
  insAlert.run(
    "consensus",
    `consensus:${cid(1)}:0:3`,
    JSON.stringify({
      title: "Seed market 1?",
      outcome: "Yes",
      conditionId: cid(1),
      eventSlug: "ev-1",
      avgBuyPrice: 0.42,
      walletCount: 3,
      totalNetUsd: 25_000,
    }),
    FEED_VIEW_NOW - 1200,
  );
  db.prepare(
    `INSERT INTO combo_fills (key, tx_hash, wallet, combo_id, position_id, side, size, price, usd, ts, title)
     VALUES ('combo-1', ?, ?, 'c1', 'p1', 'BUY', 30000, 0.3, 9000, ?, 'Leg A + Leg B')`,
  ).run(tx(90), wallet(8), FEED_VIEW_NOW - 400);
  const cat = db.prepare(
    "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, '', 1)",
  );
  for (let m = 1; m <= 7; m++)
    cat.run(`ev-${m}`, m % 2 ? "Sports" : "Politics");

  // 钱包 3 的合单：两笔锚点、一笔抓取下限以下的吃单（$3,000），一笔挂单成交（不计入）。
  const t5 = feedViewTrade(ROWS[4]);
  const t6 = feedViewTrade(ROWS[5]);
  const firstTs = t5.timestamp;
  const lastTs = FEED_VIEW_NOW - 560;
  const shares = t5.size + t6.size + 3_000 / 0.31;
  db.prepare(
    `INSERT INTO orders (id, open_key, root_id, seq, role, wallet, asset, side, condition_id, outcome,
       outcome_index, title, slug, event_slug, first_ts, last_ts, fills, usd, shares, vwap, anchored,
       anchored_usd, small_only, state, fired_at, mode, smart, rule_version)
     VALUES (1, ?, 1, 0, 'root', ?, 'tok-3', 'BUY', ?, 'Yes', 0, 'Seed market 3?', 'seed-market-3',
       'ev-3', ?, ?, 3, 44000, ?, ?, 2, 41000, 0, 'closed', ?, 'shadow', 0, 1)`,
  ).run(
    `${wallet(3)}:tok-3:BUY:${firstTs}`,
    wallet(3),
    cid(3),
    firstTs,
    lastTs,
    shares,
    44_000 / shares,
    firstTs,
  );
  const insFill = db.prepare(
    `INSERT INTO order_fills (dedup_key, order_id, root_id, ts, usd, size, price, tx, anchored, taker, counted, source, caught_at)
     VALUES (?, 1, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  insFill.run(
    dedupKey(t5),
    t5.timestamp,
    11_000,
    t5.size,
    t5.price,
    t5.transactionHash,
    1,
    1,
    1,
    "feed",
    t5.timestamp + 20,
  );
  insFill.run(
    dedupKey(t6),
    t6.timestamp,
    30_000,
    t6.size,
    t6.price,
    t6.transactionHash,
    1,
    1,
    1,
    "feed",
    t6.timestamp + 20,
  );
  insFill.run(
    `${tx(91)}:tok-3:${wallet(3)}:BUY:small`,
    lastTs,
    3_000,
    3_000 / 0.31,
    0.31,
    tx(91),
    0,
    1,
    1,
    "feed",
    lastTs + 20,
  );
  insFill.run(
    `${tx(92)}:tok-3:${wallet(3)}:BUY:maker`,
    lastTs,
    800,
    800 / 0.31,
    0.31,
    tx(92),
    0,
    0,
    0,
    "reread",
    null,
  );
}
