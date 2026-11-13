import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { FLOW_BUCKET } from "./flowBuckets";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
import { BOARD_SPARK_SLOTS, BOARD_SPARK_STEP_SEC } from "./marketsBoard";
import {
  buildOverview,
  miniPath,
  moverPath,
  overviewFromSource,
  readCategoryWeek,
  readOverviewSource,
} from "./overview";
import {
  CALENDAR_ITEMS,
  HOME_TOP_ROWS,
  KPI_REF_TOLERANCE_SEC,
  MOVER_PATH_HOURS,
  MOVER_QUIET_MAX_LAG_SEC,
  MOVER_QUIET_MIN_HOURS,
  MOVERS_PER_WINDOW,
  SURGE_MIN_VOL24_USD,
  SURGE_ROWS,
} from "./overviewRules";
import { DAY_SEC, HOUR_SEC } from "./seriesRollup";
import {
  GLOBAL_STALE_AFTER_SEC,
  SNAPSHOT_STALE_AFTER_SEC,
} from "./seriesStatus";
import { STALE_AFTER_SEC as HOLDINGS_STALE_SEC } from "./smartPositions";

// 2026-11-10 12:20:00 UTC。最近一轮写完的快照是 12:15 那一格,行是 12:15:20 写下的。
const NOW = Date.UTC(2026, 10, 10, 12, 20, 0) / 1000;
const H12 = NOW - 20 * 60;
const SLOT = H12 + 900;
const SEEN = SLOT + 20;

const cid = (n: number): string => "0x" + n.toString(16).padStart(64, "0");
const wallet = (n: number): string => "0x" + n.toString(16).padStart(40, "0");

interface Over {
  marketId?: number | null;
  rank?: number;
  seenAt?: number;
  title?: string;
  price?: number | null;
  ch1h?: number | null;
  ch24h?: number | null;
  vol24?: number | null;
  shortWindow?: boolean;
  category?: string | null;
  subcategory?: string | null;
  event?: string | null;
  eventTitle?: string | null;
  eventVol24?: number | null;
  eventOi?: number | null;
  endTs?: number | null;
  startTs?: number | null;
  feeType?: string | null;
  uma?: string | null;
  firstSeen?: number;
}

/** 字典行(短周期盘没有)加 market_latest 的一行。 */
function market(db: DB, n: number, over: Over = {}): void {
  const marketId =
    over.marketId === undefined ? (over.shortWindow ? null : n) : over.marketId;
  if (marketId != null) {
    db.prepare(
      `INSERT OR IGNORE INTO series_market (id, condition_id, slug, title, first_seen, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      marketId,
      cid(n),
      `m-${n}`,
      over.title ?? `Market ${n}?`,
      over.firstSeen ?? NOW - 30 * DAY_SEC,
      NOW,
    );
  }
  const pick = <T>(v: T | undefined, d: T): T => (v === undefined ? d : v);
  db.prepare(
    `INSERT INTO market_latest
       (condition_id, market_id, rank, seen_at, slug, title, event_slug, event_title, category,
        subcategory, outcome0, outcome1, price, spread, ch1h, ch24h, vol24, liq, event_oi,
        event_vol24, end_ts, start_ts, short_window, fee_type, uma_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Yes', 'No', ?, 0.01, ?, ?, ?, 10000, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    cid(n),
    marketId,
    over.rank ?? n,
    over.seenAt ?? SEEN,
    `m-${n}`,
    over.title ?? `Market ${n}?`,
    pick(over.event, `event-${n}`),
    pick(over.eventTitle, null),
    pick(over.category, "Politics"),
    pick(over.subcategory, null),
    pick(over.price, 0.5),
    pick(over.ch1h, 0),
    pick(over.ch24h, 0),
    pick(over.vol24, 100_000),
    pick(over.eventOi, null),
    pick(over.eventVol24, null),
    pick(over.endTs, NOW + 30 * DAY_SEC),
    pick(over.startTs, null),
    over.shortWindow ? 1 : 0,
    pick(over.feeType, null),
    pick(over.uma, ""),
  );
}

/** 一轮快照写完了,记在 series_sweep 里。 */
function sweep(db: DB, ts: number, complete = true): void {
  db.prepare(
    `INSERT OR REPLACE INTO series_sweep (ts, started_at, ms, pages, listed, stored, complete, error)
     VALUES (?, ?, 4000, 10, 1000, 990, ?, NULL)`,
  ).run(ts, ts + 2, complete ? 1 : 0);
}

function point(db: DB, ts: number, marketId: number, price: number): void {
  db.prepare(
    "INSERT INTO series_market_5m (ts, market_id, price, spread, liq, vol) VALUES (?, ?, ?, 100, 0, 0)",
  ).run(ts, marketId, Math.round(price * 10_000));
}

function globalOi(db: DB, ts: number, oi: number | null): void {
  db.prepare(
    "INSERT INTO series_global (ts, oi, pusd, read_at) VALUES (?, ?, NULL, ?)",
  ).run(ts, oi, ts);
}

function catRef(
  db: DB,
  ts: number,
  category: string,
  subcategory: string,
  vol24: number | null,
): void {
  db.prepare(
    `INSERT INTO series_cat_1h (ts, category, subcategory, markets, events, vol24, liq, oi)
     VALUES (?, ?, ?, 1, 1, ?, NULL, NULL)`,
  ).run(ts, category, subcategory, vol24);
}

/** 资金流的一个小时:through 默认读全了。 */
function flowHour(
  db: DB,
  ts: number,
  over: { through?: number; fills?: number; usd?: number } = {},
): void {
  db.prepare(
    "INSERT OR REPLACE INTO series_flow_hour (ts, through, fills, usd, updated_at) VALUES (?, ?, ?, ?, ?)",
  ).run(
    ts,
    over.through ?? ts + HOUR_SEC,
    over.fills ?? 0,
    over.usd ?? 0,
    ts + HOUR_SEC + 600,
  );
}

function flow(
  db: DB,
  ts: number,
  marketId: number,
  bucket: number = FLOW_BUCKET.small,
  n = 1,
): void {
  db.prepare(
    `INSERT INTO series_flow_1h (ts, market_id, bucket, buy0, sell0, buy1, sell1, n)
     VALUES (?, ?, ?, 5000, 0, 0, 0, ?)`,
  ).run(ts, marketId, bucket, n);
}

/** 大单读数跟得上的常见情形:11 点读全了,12 点读到了 through。 */
function flowUpTo(db: DB, through: number): void {
  flowHour(db, H12 - HOUR_SEC);
  flowHour(db, H12, { through });
}

function compared(db: DB, at: number): void {
  db.prepare(
    "INSERT OR REPLACE INTO smart_positions_wallets (wallet, fetched_at, complete, held_at) VALUES (?, ?, 1, ?)",
  ).run(wallet(1), at, at);
}

function move(
  db: DB,
  ts: number,
  n: number,
  kind: string,
  usd: number,
  confirmedAt: number | null = null,
): void {
  db.prepare(
    `INSERT INTO smart_position_moves
       (ts, prev_ts, wallet, condition_id, outcome_index, kind, size_before, size_after,
        cost_before, cost_after, price, usd, outcome, title, confirmed_at)
     VALUES (?, ?, ?, ?, 0, ?, 100, 200, 50, 100, 0.5, ?, 'Yes', 't', ?)`,
  ).run(ts, ts - HOUR_SEC, wallet(n), cid(n), kind, usd, confirmedAt);
}

const ids = (rows: { conditionId: string }[] | null): string[] | null =>
  rows == null ? null : rows.map((r) => r.conditionId);

/** 给一行补上 market() 不写的几样:7 日成交、累计成交、7 天的涨跌。 */
function extra(
  db: DB,
  n: number,
  v: { vol1w?: number | null; volTotal?: number | null; ch7d?: number | null },
): void {
  db.prepare(
    "UPDATE market_latest SET vol1w = ?, vol_total = ?, ch7d = ? WHERE condition_id = ?",
  ).run(v.vol1w ?? null, v.volTotal ?? null, v.ch7d ?? null, cid(n));
}

describe("buildOverview:空的时候", () => {
  it("新库:什么读数都没有,没有就是 null,不是 0", () => {
    const o = buildOverview(openDb(":memory:"), NOW);
    expect(o).toMatchObject({
      nowSec: NOW,
      asOf: null,
      stale: false,
      partial: false,
      listed: 0,
      markets: 0,
      kpi: {
        oi: null,
        vol24: null,
        whale: null,
        smart: null,
        breadth: { up: 0, down: 0, flat: 0 },
        ending: { markets: 0, events: 0 },
      },
      movers: {
        "5m": null,
        "30m": null,
        "1h": null,
        "4h": null,
        "24h": null,
        "7d": null,
      },
      priceRefs: { "5m": null, "30m": null, "4h": null },
      quietSpan: null,
      surge: null,
      categories: { refAt: null, rows: [] },
      filterCats: [],
      calendar: { events: 0, items: [], proposed: 0, disputed: 0 },
      ending: { markets: 0, events: 0 },
      top: [],
      cat: null,
      flowWindowHours: 24,
      flowMinUsd: 2000,
    });
  });
});

describe("buildOverview:全站指标条", () => {
  it("全站未平仓量:和 24 小时前最近的那次读数比", () => {
    const db = openDb(":memory:");
    const at = NOW - 600;
    globalOi(db, at, 500_000_000);
    globalOi(db, at - DAY_SEC + 900, 480_000_000);
    globalOi(db, at - DAY_SEC - 1500, 100_000_000); // 也在容差里,但离得更远
    expect(buildOverview(db, NOW).kpi.oi).toEqual({
      value: 500_000_000,
      at,
      stale: false,
      ch24h: 0.0417,
    });
  });

  it("全站未平仓量:24 小时前容差之外的读数不拿来比;读数旧了要说", () => {
    const db = openDb(":memory:");
    const at = NOW - GLOBAL_STALE_AFTER_SEC - 1;
    globalOi(db, at, 500_000_000);
    globalOi(db, at - DAY_SEC + KPI_REF_TOLERANCE_SEC + 1, 480_000_000);
    globalOi(db, NOW - 60, null); // 这一次没读到:不算最新的读数
    expect(buildOverview(db, NOW).kpi.oi).toEqual({
      value: 500_000_000,
      at,
      stale: true,
      ch24h: null,
    });
  });

  it("24h 成交合计:这一轮快照里全部市场(薄的、短周期的都算),和 24 小时前那个整点比", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT - 300);
    sweep(db, SLOT);
    market(db, 1, { vol24: 300_000 });
    market(db, 2, { vol24: 200_000 });
    market(db, 3, { vol24: 400_000, category: "Sports" });
    market(db, 4, { vol24: 500, category: "Crypto" });
    market(db, 5, { vol24: 50_000, shortWindow: true });
    // 上一轮见到、这一轮掉出了前 1,000 名:总表里还留着,合计里不算。
    market(db, 6, { vol24: 9_000, seenAt: SLOT - 300 + 20 });
    const ref = H12 - DAY_SEC;
    catRef(db, ref, "Politics", "", 400_000);
    catRef(db, ref, "Sports", "NBA", 250_000);
    catRef(db, ref, "Sports", "NFL", 150_000);
    catRef(db, ref, "", "", 60_000);
    catRef(db, ref - HOUR_SEC, "Politics", "", 1); // 别的整点:不读

    const o = buildOverview(db, NOW);
    expect(o.asOf).toBe(SEEN);
    expect(o.kpi.vol24).toEqual({
      value: 950_500,
      markets: 5,
      ch24h: 0.1052,
    });
    expect(o.listed).toBe(6);
    expect(o.markets).toBe(4); // 不是短周期盘、24h 成交够 $1k:1、2、3、6
  });

  it("24h 成交合计:那个整点没拍到就没有变化;最近一轮没读完也不比", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT);
    market(db, 1, { vol24: 300_000 });
    expect(buildOverview(db, NOW).kpi.vol24).toEqual({
      value: 300_000,
      markets: 1,
      ch24h: null,
    });

    catRef(db, H12 - DAY_SEC, "Politics", "", 200_000);
    expect(buildOverview(db, NOW).kpi.vol24?.ch24h).toBe(0.5);

    const partial = openDb(":memory:");
    sweep(partial, SLOT - 300);
    sweep(partial, SLOT, false);
    market(partial, 1, { vol24: 300_000 });
    market(partial, 2, { vol24: 100_000, seenAt: SLOT - 300 + 20 });
    catRef(partial, H12 - DAY_SEC, "Politics", "", 200_000);
    const o = buildOverview(partial, NOW);
    expect(o.partial).toBe(true);
    // 退回最近一轮完整的快照以后见到的行;合计可能缺一截,不和 24 小时前比。
    expect(o.kpi.vol24).toEqual({ value: 400_000, markets: 2, ch24h: null });
    expect(o.categories.refAt).toBeNull();
    expect(o.categories.rows[0].vol24Ref).toBeNull();
  });

  it("24h 成交合计:没有哪一轮记成完整的,就用总表那个下限", () => {
    const db = openDb(":memory:");
    market(db, 1, { vol24: 300_000 });
    market(db, 2, { vol24: 100_000, seenAt: SEEN - LATEST_FRESH_SEC });
    market(db, 3, { vol24: 70_000, seenAt: SEEN - LATEST_FRESH_SEC - 1 });
    expect(buildOverview(db, NOW).kpi.vol24).toMatchObject({
      value: 400_000,
      markets: 2,
    });
  });

  it("大单:只加近 24 个整点小时里读全了的小时", () => {
    const db = openDb(":memory:");
    flowHour(db, H12 - HOUR_SEC, { fills: 10, usd: 100_000 });
    flowHour(db, H12 - 2 * HOUR_SEC, {
      through: H12 - 2 * HOUR_SEC + 1800,
      fills: 99,
      usd: 999_000,
    }); // 没读全
    flowHour(db, H12 - 24 * HOUR_SEC, { fills: 5, usd: 50_000 });
    flowHour(db, H12 - 25 * HOUR_SEC, { fills: 7, usd: 70_000 }); // 太早
    flowHour(db, H12, { through: NOW - 60, fills: 3, usd: 30_000 }); // 这个小时还没过完
    expect(buildOverview(db, NOW).kpi.whale).toEqual({
      hours: 2,
      fills: 15,
      usd: 150_000,
    });

    const none = openDb(":memory:");
    flowHour(none, H12, { through: NOW - 60, fills: 3, usd: 30_000 });
    expect(buildOverview(none, NOW).kpi.whale).toBeNull();
  });

  it("聪明钱:近 24 小时 $1,000 以上的变动,新开加仓算买、减仓清仓算卖", () => {
    const db = openDb(":memory:");
    expect(buildOverview(db, NOW).kpi.smart).toBeNull();

    const at = NOW - 1800;
    compared(db, at);
    move(db, at, 1, "open", 5_000);
    move(db, at - HOUR_SEC, 2, "add", 2_000);
    move(db, at - 2 * HOUR_SEC, 3, "reduce", 3_000);
    move(db, at - 3 * HOUR_SEC, 4, "exit", 4_000);
    move(db, at - HOUR_SEC, 5, "add", 500); // 不到 $1,000
    move(db, at - 25 * HOUR_SEC, 6, "open", 9_000); // 一天以前
    expect(buildOverview(db, NOW).kpi.smart).toEqual({
      at,
      stale: false,
      buyUsd: 7_000,
      sellUsd: 7_000,
      moves: 4,
    });
    expect(
      buildOverview(db, at + HOLDINGS_STALE_SEC + 1).kpi.smart,
    ).toMatchObject({ at, stale: true });
  });
});

describe("buildOverview:涨跌家数", () => {
  it("默认会显示的市场按 24 小时的价格变化数:±0.5¢ 以内算持平,上游没给的不计", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT);
    market(db, 1, { ch24h: 0.0051 });
    market(db, 2, { ch24h: 0.3 });
    market(db, 3, { ch24h: -0.0051 });
    market(db, 4, { ch24h: 0.005 });
    market(db, 5, { ch24h: -0.005 });
    market(db, 6, { ch24h: 0 });
    market(db, 7, { ch24h: null });
    market(db, 8, { ch24h: 0.4, vol24: 999 }); // 薄:不显示,不计
    market(db, 9, { ch24h: -0.4, shortWindow: true }); // 短周期盘:不计
    expect(buildOverview(db, NOW).kpi.breadth).toEqual({
      up: 2,
      down: 1,
      flat: 3,
    });
  });
});

describe("buildOverview:异动榜", () => {
  it("1 小时和 24 小时:按变化幅度排,薄市场、短周期盘、没有价格的、持平的都不上榜", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT);
    market(db, 1, { ch1h: 0.03, ch24h: -0.2 });
    market(db, 2, { ch1h: -0.08, ch24h: 0.01 });
    market(db, 3, { ch1h: 0.5, vol24: 999 }); // 薄
    market(db, 4, { ch1h: 0.4, shortWindow: true }); // 短周期盘
    market(db, 5, { ch1h: 0.3, price: null }); // 没有价格
    market(db, 6, { ch1h: 0.005, ch24h: 0.005 }); // 正好 0.5¢:持平
    market(db, 7, { ch1h: null, ch24h: null }); // 上游没给
    market(db, 8, { ch1h: 0.03, vol24: 900_000 }); // 和 1 一样大:成交多的在前
    const o = buildOverview(db, NOW);
    expect(ids(o.movers["1h"])).toEqual([cid(2), cid(8), cid(1)]);
    expect(ids(o.movers["24h"])).toEqual([cid(1), cid(2)]);
    expect(o.movers["1h"]?.[0]).toMatchObject({
      conditionId: cid(2),
      title: "Market 2?",
      eventSlug: "event-2",
      category: "Politics",
      outcome0: "Yes",
      price: 0.5,
      ch: -0.08,
      vol24: 100_000,
    });
  });

  it("每个窗口最多列 MOVERS_PER_WINDOW 个", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT);
    for (let n = 1; n <= MOVERS_PER_WINDOW + 5; n++) {
      market(db, n, { ch1h: 0.01 * n });
    }
    const list = buildOverview(db, NOW).movers["1h"];
    expect(list).toHaveLength(MOVERS_PER_WINDOW);
    expect(list?.[0].conditionId).toBe(cid(MOVERS_PER_WINDOW + 5));
  });

  it("5 分钟和 30 分钟:本站两轮快照的价格相减", () => {
    const db = openDb(":memory:");
    for (const ts of [SLOT - 1800, SLOT - 300, SLOT]) sweep(db, ts);
    market(db, 1);
    market(db, 2);
    market(db, 3);
    market(db, 4, { vol24: 500 }); // 薄:不上榜
    // 最新一轮
    point(db, SLOT, 1, 0.62);
    point(db, SLOT, 2, 0.4);
    point(db, SLOT, 3, 0.5);
    point(db, SLOT, 4, 0.9);
    // 5 分钟前
    point(db, SLOT - 300, 1, 0.6);
    point(db, SLOT - 300, 2, 0.45);
    point(db, SLOT - 300, 4, 0.1);
    // 30 分钟前(3 那一轮不在前 1,000 名里:没有数)
    point(db, SLOT - 1800, 1, 0.7);
    point(db, SLOT - 1800, 2, 0.402);
    const o = buildOverview(db, NOW);
    expect(o.movers["5m"]?.map((m) => [m.conditionId, m.ch])).toEqual([
      [cid(2), -0.05],
      [cid(1), 0.02],
    ]);
    expect(o.movers["30m"]?.map((m) => [m.conditionId, m.ch])).toEqual([
      [cid(1), -0.08],
    ]);
  });

  it("5 分钟和 30 分钟:参照的那一轮没拍到就没有这个窗口;正在写的那一轮不算最新", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT - 300);
    sweep(db, SLOT);
    market(db, 1);
    market(db, 2);
    point(db, SLOT, 1, 0.62);
    point(db, SLOT, 2, 0.4);
    point(db, SLOT - 300, 1, 0.6);
    point(db, SLOT - 300, 2, 0.45);
    // 12:20 那一轮写到一半:表里已经有它的一部分行,series_sweep 里还没有它。
    point(db, SLOT + 300, 1, 0.99);
    const o = buildOverview(db, NOW);
    expect(o.movers["5m"]?.map((m) => [m.conditionId, m.ch])).toEqual([
      [cid(2), -0.05],
      [cid(1), 0.02],
    ]);
    expect(o.movers["30m"]).toBeNull();
  });

  it("行情快照停了:5 分钟和 30 分钟的窗口不给,也不判断有没有大单", () => {
    const db = openDb(":memory:");
    const late = SEEN + SNAPSHOT_STALE_AFTER_SEC + 1;
    sweep(db, SLOT - 300);
    sweep(db, SLOT);
    market(db, 1, { ch1h: 0.05 });
    point(db, SLOT, 1, 0.62);
    point(db, SLOT - 300, 1, 0.6);
    flowUpTo(db, SEEN);
    const o = buildOverview(db, late);
    expect(o.stale).toBe(true);
    expect(o.movers["5m"]).toBeNull();
    expect(o.movers["30m"]).toBeNull();
    expect(o.quietSpan).toBeNull();
    expect(o.movers["1h"]?.[0]).toMatchObject({ ch: 0.05, quiet: null });
  });

  it("1 小时的「没有大单」:上一个整点小时起没读到这个市场的大单", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT - 300);
    sweep(db, SLOT);
    market(db, 1, { ch1h: 0.09 });
    market(db, 2, { ch1h: 0.08 });
    market(db, 3, { ch1h: 0.07 });
    market(db, 4, { ch1h: 0.06, firstSeen: H12 + 60 }); // 这个小时才进字典:分不出它的成交
    point(db, SLOT, 1, 0.62);
    point(db, SLOT - 300, 1, 0.6);
    flowUpTo(db, SEEN - 120);
    flow(db, H12 - HOUR_SEC, 2); // 上一个整点小时里有一笔
    flow(db, H12, 3, FLOW_BUCKET.large); // 这个小时里有一笔
    flow(db, H12, 1, FLOW_BUCKET.smart); // 叠加档:不另算
    flow(db, H12 - 2 * HOUR_SEC, 1); // 更早:不在这一段里
    const o = buildOverview(db, NOW);
    expect(o.quietSpan).toEqual({ since: H12 - HOUR_SEC, through: SEEN - 120 });
    expect(o.movers["1h"]?.map((m) => [m.conditionId, m.quiet])).toEqual([
      [cid(1), true],
      [cid(2), false],
      [cid(3), false],
      [cid(4), null],
    ]);
    // 5 分钟的窗口比大单读数的间隔还短:不标。
    expect(o.movers["5m"]?.[0]).toMatchObject({
      conditionId: cid(1),
      quiet: null,
    });
  });

  it("大单的读数落后行情快照太多,或者上一个小时没读过:不下判断", () => {
    const lag = openDb(":memory:");
    sweep(lag, SLOT);
    market(lag, 1, { ch1h: 0.09, ch24h: 0.09 });
    flowUpTo(lag, SEEN - MOVER_QUIET_MAX_LAG_SEC - 1);
    let o = buildOverview(lag, NOW);
    expect(o.quietSpan).toBeNull();
    expect(o.movers["1h"]?.[0].quiet).toBeNull();
    expect(o.movers["24h"]?.[0].quiet).toBeNull();

    const edge = openDb(":memory:");
    sweep(edge, SLOT);
    market(edge, 1, { ch1h: 0.09 });
    flowUpTo(edge, SEEN - MOVER_QUIET_MAX_LAG_SEC);
    expect(buildOverview(edge, NOW).movers["1h"]?.[0].quiet).toBe(true);

    const gap = openDb(":memory:");
    sweep(gap, SLOT);
    market(gap, 1, { ch1h: 0.09 });
    flowHour(gap, H12 - 2 * HOUR_SEC);
    flowHour(gap, H12, { through: SEEN }); // 11 点那一小时没有行
    o = buildOverview(gap, NOW);
    expect(o.quietSpan).toBeNull();
    expect(o.movers["1h"]?.[0].quiet).toBeNull();

    // 11 点那一小时只读到一半,之后又读过 12 点:中间缺了一段。
    const half = openDb(":memory:");
    sweep(half, SLOT);
    market(half, 1, { ch1h: 0.09 });
    flowHour(half, H12 - 2 * HOUR_SEC);
    flowHour(half, H12 - HOUR_SEC, { through: H12 - 1800 });
    flowHour(half, H12, { through: SEEN });
    expect(buildOverview(half, NOW).movers["1h"]?.[0].quiet).toBeNull();
  });

  it("刚过整点、这个小时还没读过:上一个小时读到哪算哪", () => {
    const db = openDb(":memory:");
    const now = H12 + 120;
    const seen = H12 + 20;
    sweep(db, H12);
    market(db, 1, { ch1h: 0.09, seenAt: seen });
    flowHour(db, H12 - 2 * HOUR_SEC);
    flowHour(db, H12 - HOUR_SEC, { through: H12 - 200 });
    const o = buildOverview(db, now);
    expect(o.quietSpan).toEqual({
      since: H12 - HOUR_SEC,
      through: H12 - 200,
    });
    expect(o.movers["1h"]?.[0].quiet).toBe(true);
  });

  it("24 小时的「没有大单」:整点小时覆盖够了才说没有;有一笔就是有", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT);
    for (let h = 1; h <= MOVER_QUIET_MIN_HOURS; h++) {
      flowHour(db, H12 - h * HOUR_SEC);
    }
    flowHour(db, H12, { through: SEEN });
    market(db, 1, { ch24h: 0.09 });
    market(db, 2, { ch24h: 0.08 });
    market(db, 3, { ch24h: 0.07 });
    // 只在最近 MOVER_QUIET_MIN_HOURS − 1 个整点小时里分得出它的成交
    market(db, 4, {
      ch24h: 0.06,
      firstSeen: H12 - (MOVER_QUIET_MIN_HOURS - 1) * HOUR_SEC,
    });
    flow(db, H12 - 10 * HOUR_SEC, 2, FLOW_BUCKET.mid); // 读全了的小时里有一笔
    flow(db, H12, 3); // 这个小时(还没过完)里有一笔
    const o = buildOverview(db, NOW);
    expect(o.movers["24h"]?.map((m) => [m.conditionId, m.quiet])).toEqual([
      [cid(1), true],
      [cid(2), false],
      [cid(3), false],
      [cid(4), null],
    ]);
  });
});

describe("buildOverview:品类资金分布", () => {
  it("每个品类的市场数、24h 成交、事件未平仓量(同一个事件只算一次),和 24 小时前比", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT);
    market(db, 1, { vol24: 300_000, event: "e1", eventOi: 1_000_000 });
    market(db, 2, { vol24: 200_000, event: "e1", eventOi: 1_000_000 });
    market(db, 3, {
      vol24: 400_000,
      category: "Sports",
      subcategory: "NBA",
      event: "e2",
      eventOi: 500_000,
    });
    market(db, 4, { vol24: 500, category: "Crypto", event: "e3" });
    market(db, 5, { vol24: 50_000, category: null, shortWindow: true });
    const ref = H12 - DAY_SEC;
    catRef(db, ref, "Politics", "", 400_000);
    catRef(db, ref, "Sports", "NBA", 250_000);
    catRef(db, ref, "Sports", "NFL", 150_000);
    catRef(db, ref, "", "", 60_000);
    // 近 7 天的线:24 小时前那个整点落在第 at 格,最后补这一轮的数。
    const sparkStart =
      H12 + HOUR_SEC - BOARD_SPARK_SLOTS * BOARD_SPARK_STEP_SEC;
    const at = Math.floor((ref - sparkStart) / BOARD_SPARK_STEP_SEC);
    const week = (then: number, now: number) => ({
      from: at,
      points: [then, ...new Array(BOARD_SPARK_SLOTS - 1 - at).fill(null), now],
    });
    expect(buildOverview(db, NOW).categories).toEqual({
      refAt: ref,
      rows: [
        {
          category: "Politics",
          markets: 2,
          vol24: 500_000,
          oi: 1_000_000,
          vol24Ref: 400_000,
          week: week(400_000, 500_000),
        },
        {
          category: "Sports",
          markets: 1,
          vol24: 400_000,
          oi: 500_000,
          vol24Ref: 400_000,
          week: week(400_000, 400_000),
        },
        {
          category: "",
          markets: 1,
          vol24: 50_000,
          oi: null,
          vol24Ref: 60_000,
          week: week(60_000, 50_000),
        },
        // 7 天里没拍到过:只有这一轮一个点,不画。
        {
          category: "Crypto",
          markets: 1,
          vol24: 500,
          oi: null,
          vol24Ref: null,
          week: null,
        },
      ],
    });
  });

  it("近 7 天的线:每 4 小时一格取最后一个整点,二级品类加起来;窗口外的、没有成交读数的不算", () => {
    const db = openDb(":memory:");
    const start = H12 + HOUR_SEC - BOARD_SPARK_SLOTS * BOARD_SPARK_STEP_SEC;
    catRef(db, start - HOUR_SEC, "Politics", "", 999); // 窗口以前
    catRef(db, start, "Politics", "", 100);
    catRef(db, start + HOUR_SEC, "Politics", "", 110);
    catRef(db, start + 3 * HOUR_SEC, "Politics", "", 130); // 第 0 格最后一个整点
    catRef(db, start + 3 * HOUR_SEC, "Politics", "US", 20);
    catRef(db, start + BOARD_SPARK_STEP_SEC, "Politics", "", null); // 没有读数
    catRef(db, start + 2 * BOARD_SPARK_STEP_SEC, "Sports", "NBA", 70);
    catRef(db, H12 + HOUR_SEC, "Sports", "NBA", 999); // 窗口以后
    const week = readCategoryWeek(db, start);
    const politics = new Array(BOARD_SPARK_SLOTS).fill(null);
    politics[0] = 150;
    const sports = new Array(BOARD_SPARK_SLOTS).fill(null);
    sports[2] = 70;
    expect(Object.fromEntries(week)).toEqual({
      Politics: politics,
      Sports: sports,
    });
  });

  it("小走势不到两个点不画;从第一个有读数的格起", () => {
    expect(miniPath([null, null], null)).toBeNull();
    expect(miniPath([null, 5], null)).toBeNull();
    expect(miniPath([null, null], 7)).toBeNull();
    expect(miniPath([null, 5, null], 7)).toEqual({
      from: 1,
      points: [5, null, 7],
    });
    expect(miniPath([3, 5], null)).toEqual({ from: 0, points: [3, 5, null] });
  });
});

describe("buildOverview:异动榜的小走势", () => {
  it("近 24 个整点小时的收盘加现价;没有小时线的、只有现价的没有线;同一个市场几个窗口共用一份", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT);
    market(db, 1, { ch1h: 0.09, ch24h: 0.09, price: 0.6 });
    market(db, 2, { ch1h: -0.08, ch24h: -0.08, price: 0.3 });
    market(db, 3, { ch1h: 0.07, ch24h: 0.07 });
    const bar = (id: number, ts: number, c: number | null) =>
      db
        .prepare(
          `INSERT INTO series_market_1h (market_id, ts, o, h, l, c, vol, liq, spread, oi, n)
           VALUES (?, ?, NULL, NULL, NULL, ?, NULL, NULL, NULL, NULL, 12)`,
        )
        .run(id, ts, c);
    const first = H12 - MOVER_PATH_HOURS * HOUR_SEC;
    bar(1, first - HOUR_SEC, 1000); // 窗口以前
    bar(1, first, 5000);
    bar(1, first + 5 * HOUR_SEC, null); // 没有收盘价
    bar(1, H12 - HOUR_SEC, 5500);
    bar(2, H12 - 3 * HOUR_SEC, 4000);
    const o = buildOverview(db, NOW);
    const path1 = [
      5000,
      ...new Array(MOVER_PATH_HOURS - 2).fill(null),
      5500,
      6000,
    ];
    expect(o.movers["1h"]?.map((m) => [m.conditionId, m.path])).toEqual([
      [cid(1), { from: 0, points: path1 }],
      [
        cid(2),
        { from: MOVER_PATH_HOURS - 3, points: [4000, null, null, 3000] },
      ],
      [cid(3), null],
    ]);
    expect(o.movers["24h"]?.[0].path).toEqual({ from: 0, points: path1 });
  });

  it("走势的格子:读数所在小时往回 24 格,不在整点上的行不算", () => {
    const hour = H12;
    const first = hour - MOVER_PATH_HOURS * HOUR_SEC;
    expect(
      moverPath(
        [
          { ts: first + 30, c: 1 },
          { ts: first + HOUR_SEC, c: 2 },
          { ts: hour, c: 3 }, // 这一小时还没卷:不该有,有也不算
        ],
        hour,
        0.0004,
      ),
    ).toEqual({
      from: 1,
      points: [2, ...new Array(MOVER_PATH_HOURS - 2).fill(null), 4],
    });
    expect(moverPath([], hour, 0.5)).toBeNull();
    expect(moverPath([{ ts: first, c: 2 }], hour, null)).toBeNull();
  });
});

describe("buildOverview:未来 24 小时", () => {
  it("按事件归并;体育市场看开赛时刻,别的看截止时间", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT);
    // 一个事件的两个市场:两小时后和五小时后截止
    market(db, 1, {
      event: "fed",
      eventTitle: "Fed decision",
      eventVol24: 900_000,
      eventOi: 2_000_000,
      vol24: 100_000,
      endTs: NOW + 5 * HOUR_SEC,
    });
    market(db, 2, {
      event: "fed",
      eventTitle: "Fed decision",
      eventVol24: 900_000,
      eventOi: 2_000_000,
      vol24: 300_000,
      endTs: NOW + 2 * HOUR_SEC,
    });
    // 比赛:开赛时刻在窗口里(截止时间就是开赛时刻)
    market(db, 3, {
      category: "Sports",
      subcategory: "NBA",
      event: "lal-bos",
      eventTitle: "Lakers vs. Celtics",
      vol24: 700_000,
      startTs: NOW + 3 * HOUR_SEC,
      endTs: NOW + 3 * HOUR_SEC,
    });
    // 靠费率类型认出来的体育市场;没有事件标题,用市场标题
    market(db, 4, {
      category: null,
      feeType: "sports_fees_v2",
      event: null,
      title: "Will Team A win?",
      vol24: 50_000,
      startTs: NOW + 1 * HOUR_SEC,
      endTs: NOW + 9 * DAY_SEC,
    });
    // 不是体育:开赛时刻不算,截止又在窗口外
    market(db, 5, { startTs: NOW + HOUR_SEC });
    // 已经过了、正好在现在、窗口之外、短周期盘:都不算
    market(db, 6, { endTs: NOW - 60 });
    market(db, 7, { endTs: NOW });
    market(db, 8, { endTs: NOW + DAY_SEC + 1 });
    market(db, 9, { endTs: NOW + 600, shortWindow: true });
    // 上一轮之前见到的行:不算
    market(db, 10, {
      endTs: NOW + 600,
      seenAt: SEEN - LATEST_FRESH_SEC - 1,
    });

    const o = buildOverview(db, NOW);
    expect(o.kpi.ending).toEqual({ markets: 4, events: 3 });
    expect(o.calendar.events).toBe(3);
    expect(o.calendar.items).toEqual([
      {
        key: cid(4),
        eventSlug: null,
        conditionId: cid(4),
        title: "Will Team A win?",
        category: null,
        subcategory: null,
        at: NOW + 1 * HOUR_SEC,
        kind: "start",
        markets: 1,
        vol24: 50_000,
        oi: null,
      },
      {
        key: "fed",
        eventSlug: "fed",
        conditionId: cid(2), // 窗口里成交最大的那个市场
        title: "Fed decision",
        category: "Politics",
        subcategory: null,
        at: NOW + 2 * HOUR_SEC, // 最早的那个时刻
        kind: "end",
        markets: 2,
        vol24: 900_000, // 上游给的整个事件的 24h 成交
        oi: 2_000_000,
      },
      {
        key: "lal-bos",
        eventSlug: "lal-bos",
        conditionId: cid(3),
        title: "Lakers vs. Celtics",
        category: "Sports",
        subcategory: "NBA",
        at: NOW + 3 * HOUR_SEC,
        kind: "start",
        markets: 1,
        vol24: 700_000, // 上游没给事件的成交:窗口里这几个市场的合计
        oi: null,
      },
    ]);
  });

  it("窗口正好 24 小时那一刻算在内;只列成交最大的 CALENDAR_ITEMS 个事件,按时刻排", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT);
    const total = CALENDAR_ITEMS + 3;
    for (let n = 1; n <= total; n++) {
      // 越晚的成交越大:成交最小的三个(最早的三个)不列。
      market(db, n, { vol24: 10_000 * n, endTs: NOW + n * HOUR_SEC });
    }
    market(db, 50, { vol24: 1, endTs: NOW + DAY_SEC });
    const o = buildOverview(db, NOW);
    expect(o.calendar.events).toBe(total + 1);
    expect(o.kpi.ending).toEqual({ markets: total + 1, events: total + 1 });
    expect(o.calendar.items.map((i) => i.conditionId)).toEqual(
      Array.from({ length: CALENDAR_ITEMS }, (_, i) => cid(i + 4)),
    );
  });

  it("结算进度:挑战期里的和被质疑的各几个,被质疑的点名成交最大的几个", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT);
    market(db, 1, { uma: "proposed" });
    market(db, 2, { uma: "proposed" });
    market(db, 3, { uma: "disputed", vol24: 5_000, title: "Small?" });
    market(db, 4, { uma: "disputed", vol24: 900_000, title: "Big?" });
    market(db, 5, { uma: "disputed", vol24: 70_000, title: "Mid?" });
    market(db, 6, { uma: "disputed", vol24: 10, title: "Tiny?" });
    market(db, 7, { uma: "resolved" });
    market(db, 8, { uma: null });
    market(db, 9, { uma: "disputed", shortWindow: true }); // 短周期盘不算
    const c = buildOverview(db, NOW).calendar;
    expect(c.proposed).toBe(2);
    expect(c.disputed).toBe(4);
    expect(c.disputedTop).toEqual([
      { conditionId: cid(4), title: "Big?" },
      { conditionId: cid(5), title: "Mid?" },
      { conditionId: cid(3), title: "Small?" },
    ]);
  });
});

describe("buildOverview:总表预览", () => {
  it("默认会显示的市场按排名取头 HOME_TOP_ROWS 行,只给这几行补迷你走势", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT);
    const total = HOME_TOP_ROWS + 4;
    for (let n = 1; n <= total; n++) market(db, n, { rank: n });
    market(db, 900, { rank: 0, vol24: 10 }); // 排在最前但太薄:不显示
    market(db, 901, { rank: 2, shortWindow: true }); // 短周期盘:不显示
    // 给第 1 个市场一根小时线:加上现价就有两个点。
    db.prepare(
      `INSERT INTO series_market_1h (market_id, ts, o, h, l, c, vol, liq, spread, oi, n)
       VALUES (1, ?, 4000, 4000, 4000, 4000, NULL, NULL, NULL, NULL, 12)`,
    ).run(H12 - 5 * HOUR_SEC);
    const o = buildOverview(db, NOW);
    expect(o.listed).toBe(total + 2);
    expect(o.markets).toBe(total);
    expect(o.top).toHaveLength(HOME_TOP_ROWS);
    expect(o.top.map((r) => r.conditionId)).toEqual(
      Array.from({ length: HOME_TOP_ROWS }, (_, i) => cid(i + 1)),
    );
    expect(o.top[0].spark?.at(-1)).toBe(5000);
    expect(o.top[0].spark?.filter((v) => v != null)).toEqual([4000, 5000]);
    expect(o.top[1].spark).toBeNull();
    expect(o.sparkSlots).toBeGreaterThan(0);
  });
});

describe("buildOverview:4 小时和 7 天的异动榜", () => {
  it("4 小时是本站两轮快照相减,7 天是上游给的数;「没有大单」这两个窗口不判断", () => {
    const db = openDb(":memory:");
    for (const ts of [SLOT - 14_400, SLOT]) sweep(db, ts);
    market(db, 1);
    market(db, 2);
    market(db, 3);
    point(db, SLOT, 1, 0.62);
    point(db, SLOT, 2, 0.4);
    point(db, SLOT, 3, 0.5);
    point(db, SLOT - 14_400, 1, 0.5);
    point(db, SLOT - 14_400, 2, 0.43);
    point(db, SLOT - 14_400, 3, 0.503);
    extra(db, 1, { ch7d: -0.02 });
    extra(db, 2, { ch7d: 0.25 });
    flowUpTo(db, SEEN);
    const o = buildOverview(db, NOW);
    expect(o.priceRefs["4h"]).toBe(SLOT - 14_400);
    expect(o.movers["4h"]?.map((m) => [m.conditionId, m.ch, m.quiet])).toEqual([
      [cid(1), 0.12, null],
      [cid(2), -0.03, null],
    ]);
    expect(o.movers["7d"]?.map((m) => [m.conditionId, m.ch, m.quiet])).toEqual([
      [cid(2), 0.25, null],
      [cid(1), -0.02, null],
    ]);
  });

  it("4 小时前那一轮没拍到:这个窗口是 null;7 天的照常", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT);
    market(db, 1);
    point(db, SLOT, 1, 0.62);
    extra(db, 1, { ch7d: 0.1 });
    const o = buildOverview(db, NOW);
    expect(o.priceRefs["4h"]).toBeNull();
    expect(o.movers["4h"]).toBeNull();
    expect(ids(o.movers["7d"])).toEqual([cid(1)]);
  });
});

describe("buildOverview:放量榜", () => {
  it("24h 成交是 7 日日均的几倍,从大到小;太小的、新上线的、没到日均的不排", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT);
    market(db, 1, { vol24: 60_000 });
    extra(db, 1, { vol1w: 140_000, volTotal: 2_000_000 }); // 3 倍
    market(db, 2, { vol24: 50_000 });
    extra(db, 2, { vol1w: 70_000, volTotal: 900_000 }); // 5 倍
    market(db, 3, { vol24: 20_000 });
    extra(db, 3, { vol1w: 700_000, volTotal: 9_000_000 }); // 0.2 倍:没放量
    market(db, 4, { vol24: SURGE_MIN_VOL24_USD - 1 });
    extra(db, 4, { vol1w: 10_000, volTotal: 500_000 }); // 快 7 倍,但成交太小
    market(db, 5, { vol24: 90_000 });
    extra(db, 5, { vol1w: 100_000, volTotal: 100_000 }); // 上线不满 7 天
    market(db, 6, { vol24: 80_000 }); // 上游没给 7 日成交
    market(db, 7, { vol24: 300_000, shortWindow: true });
    extra(db, 7, { vol1w: 400_000, volTotal: 9_000_000 }); // 短周期盘
    const o = buildOverview(db, NOW);
    expect(o.surge).toEqual([
      {
        conditionId: cid(2),
        title: "Market 2?",
        eventSlug: "event-2",
        category: "Politics",
        subcategory: null,
        outcome0: "Yes",
        price: 0.5,
        ch24h: 0,
        vol24: 50_000,
        dayAvg: 10_000,
        ratio: 5,
      },
      {
        conditionId: cid(1),
        title: "Market 1?",
        eventSlug: "event-1",
        category: "Politics",
        subcategory: null,
        outcome0: "Yes",
        price: 0.5,
        ch24h: 0,
        vol24: 60_000,
        dayAvg: 20_000,
        ratio: 3,
      },
    ]);
  });

  it("最多列 SURGE_ROWS 个;有快照但没有市场放量是空榜,不是 null", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT);
    for (let n = 1; n <= SURGE_ROWS + 3; n++) {
      market(db, n, { vol24: 20_000 + n * 1000 });
      extra(db, n, { vol1w: 70_000, volTotal: 5_000_000 });
    }
    const o = buildOverview(db, NOW);
    expect(o.surge).toHaveLength(SURGE_ROWS);
    expect(o.surge?.[0].conditionId).toBe(cid(SURGE_ROWS + 3));

    const calm = openDb(":memory:");
    sweep(calm, SLOT);
    market(calm, 1);
    expect(buildOverview(calm, NOW).surge).toEqual([]);
  });
});

describe("buildOverview:按品类(全局筛选)", () => {
  function seedCats(db: DB): void {
    sweep(db, SLOT);
    market(db, 1, {
      category: "Politics",
      ch1h: 0.03,
      vol24: 90_000,
      endTs: NOW + 3600,
    });
    market(db, 2, {
      category: "Sports",
      ch1h: -0.08,
      vol24: 80_000,
      endTs: NOW + 7200,
    });
    market(db, 3, { category: "Sports", ch1h: 0.02, vol24: 70_000 });
    market(db, 4, { category: null, ch1h: 0.3, vol24: 60_000 });
    // 薄市场:榜上没有,但是要截止了,日历上有。
    market(db, 5, { category: "Sports", vol24: 300, endTs: NOW + 600 });
    extra(db, 2, { vol1w: 70_000, volTotal: 900_000 });
    extra(db, 1, { vol1w: 140_000, volTotal: 900_000 });
  }

  it("榜单、日历、总表预览只列这个品类的", () => {
    const db = openDb(":memory:");
    seedCats(db);
    const o = buildOverview(db, NOW, { cat: "Sports" });
    expect(o.cat).toBe("Sports");
    expect(o.markets).toBe(2);
    expect(ids(o.top)).toEqual([cid(2), cid(3)]);
    expect(ids(o.movers["1h"])).toEqual([cid(2), cid(3)]);
    expect(ids(o.surge)).toEqual([cid(2)]);
    expect(ids(o.calendar.items)).toEqual([cid(5), cid(2)]);
    expect(o.ending).toEqual({ markets: 2, events: 2 });
  });

  it("指标条和品类资金分布说的还是全站,不跟品类走", () => {
    const db = openDb(":memory:");
    seedCats(db);
    const all = buildOverview(db, NOW);
    const sports = buildOverview(db, NOW, { cat: "Sports" });
    expect(sports.kpi).toEqual(all.kpi);
    expect(sports.categories).toEqual(all.categories);
    expect(sports.listed).toBe(all.listed);
    expect(all.kpi.ending).toEqual({ markets: 3, events: 3 });
    expect(all.kpi.breadth).toEqual({ up: 0, down: 0, flat: 4 });
    // 不筛的时候,这一页的「未来 24 小时」和指标条上的是同一个数。
    expect(all.ending).toEqual(all.kpi.ending);
    expect(all.cat).toBeNull();
    expect(all.markets).toBe(4);
  });

  it("筛选条的品类下拉:数的是默认会显示的市场,和选了这个品类列出来的个数对得上", () => {
    const db = openDb(":memory:");
    seedCats(db);
    // 短周期盘和薄市场一样,不进下拉的数(品类资金分布那张表照算)。
    market(db, 6, { category: "Crypto", vol24: 40_000, shortWindow: true });
    const all = buildOverview(db, NOW);
    expect(all.filterCats).toEqual([
      { key: "Sports", markets: 2, vol24: 150_000 },
      { key: "Politics", markets: 1, vol24: 90_000 },
      { key: "other", markets: 1, vol24: 60_000 },
    ]);
    const sports = buildOverview(db, NOW, { cat: "Sports" });
    // 不跟品类走:选了一个品类,下拉里还是全部品类。
    expect(sports.filterCats).toEqual(all.filterCats);
    expect(sports.markets).toBe(all.filterCats[0].markets);
    // 品类资金分布算的是快照里的全部市场:体育 3 个(含那个薄的),加密 1 个。
    expect(all.categories.rows.map((r) => [r.category, r.markets])).toEqual([
      ["Sports", 3],
      ["Politics", 1],
      ["", 1],
      ["Crypto", 1],
    ]);
  });

  it("「其他」是上游没给品类的市场;没有的品类是几张空榜,不是出错", () => {
    const db = openDb(":memory:");
    seedCats(db);
    const other = buildOverview(db, NOW, { cat: "other" });
    expect(ids(other.top)).toEqual([cid(4)]);
    expect(ids(other.movers["1h"])).toEqual([cid(4)]);
    const none = buildOverview(db, NOW, { cat: "Crypto" });
    expect(none).toMatchObject({
      cat: "Crypto",
      markets: 0,
      top: [],
      surge: [],
      calendar: { events: 0, items: [] },
      ending: { markets: 0, events: 0 },
    });
    expect(none.movers["1h"]).toBeNull();
    expect(none.asOf).toBe(SEEN);
    expect(none.listed).toBe(5);
  });

  it("读一次库,排几个品类:结果和各读各的一样;补过走势的行不用再补", () => {
    const db = openDb(":memory:");
    seedCats(db);
    db.prepare(
      `INSERT INTO series_market_1h (market_id, ts, o, h, l, c, vol, liq, spread, oi, n)
       VALUES (2, ?, 4000, 4000, 4000, 4000, NULL, NULL, NULL, NULL, 12)`,
    ).run(H12 - 5 * HOUR_SEC);
    const src = readOverviewSource(db, NOW);
    // 读库那一步不带走势:一千行的走势只给列出来的几十行补。
    expect(src.board.rows.every((r) => r.spark == null)).toBe(true);
    const all = overviewFromSource(db, src);
    const sports = overviewFromSource(db, src, "Sports");
    expect(all).toEqual(buildOverview(db, NOW));
    expect(sports).toEqual(buildOverview(db, NOW, { cat: "Sports" }));
    expect(sports.top[0].spark?.filter((v) => v != null)).toEqual([4000, 5000]);
    // 同一行在两份里是同一个对象(走势补在读好的那一份上)。
    expect(sports.top[0]).toBe(all.top[1]);
  });
});

describe("buildOverview:总表预览的大单净流看多久、多少钱起", () => {
  it("照调用方给的时间窗和最小金额;指标条上的大单成交不跟着变", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT);
    market(db, 1);
    const h = (back: number): number => H12 - back * HOUR_SEC;
    for (const back of [1, 30]) {
      flowHour(db, h(back), { fills: 3, usd: 40_000 });
    }
    flow(db, h(1), 1, FLOW_BUCKET.small);
    flow(db, h(1), 1, FLOW_BUCKET.mid);
    flow(db, h(30), 1, FLOW_BUCKET.large);
    const day = buildOverview(db, NOW);
    expect(day).toMatchObject({ flowWindowHours: 24, flowMinUsd: 2000 });
    expect(day.top[0]).toMatchObject({ flowNet: 10_000, flowN: 2 });
    const week = buildOverview(db, NOW, { flowHours: 168, flowMinUsd: 10_000 });
    expect(week).toMatchObject({ flowWindowHours: 168, flowMinUsd: 10_000 });
    expect(week.top[0]).toMatchObject({ flowNet: 10_000, flowN: 2 });
    const hourBig = buildOverview(db, NOW, {
      flowHours: 1,
      flowMinUsd: 50_000,
    });
    expect(hourBig).toMatchObject({ flowWindowHours: 1, flowMinUsd: 50_000 });
    expect(hourBig.top[0]).toMatchObject({ flowNet: 0, flowN: 0 });
    // 指标条说的是全站近 24 小时、$2,000 以上:哪一组筛选下都一样。
    expect(week.kpi.whale).toEqual(day.kpi.whale);
    expect(hourBig.kpi.whale).toEqual(day.kpi.whale);
    expect(day.kpi.whale).not.toBeNull();
  });
});
