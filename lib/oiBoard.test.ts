import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { BOARD_OI_FRESH_SEC } from "./marketsBoard";
import { oiPath, readOiBoard, readOiGlobal, readOiMarkets } from "./oiBoard";
import {
  OI_PAGE_HOURLY_DAYS,
  OI_PAGE_PATH_HOURS,
  OI_PAGE_RECENT_HOURS,
  OI_PAGE_WINDOW_HOURS,
} from "./oiRules";
import { DAY_SEC, HOUR_SEC } from "./seriesRollup";
import { GLOBAL_STALE_AFTER_SEC, OI_STALE_AFTER_SEC } from "./seriesStatus";
import { FILTER_WINDOW_HOURS, FILTER_WINDOWS } from "./siteFilterRules";

// 2026-11-11 14:23:20 UTC:不在整点、也不在 10 分钟格上。
const NOW = Date.UTC(2026, 10, 11, 14, 23, 20) / 1000;
const SLOT = Math.floor(NOW / 600) * 600; // 14:20
const HOUR = Math.floor(NOW / HOUR_SEC) * HOUR_SEC; // 14:00
const DAY = Math.floor(NOW / DAY_SEC) * DAY_SEC;

function g(db: DB, ts: number, oi: number | null, pusd: number | null): void {
  db.prepare(
    "INSERT INTO series_global (ts, oi, pusd, read_at) VALUES (?, ?, ?, ?)",
  ).run(ts, oi, pusd, ts + 30);
}

describe("时间窗和全局筛选对得上", () => {
  it("四档小时数和筛选条的 1h / 4h / 24h / 7 日同序", () => {
    expect([...OI_PAGE_WINDOW_HOURS]).toEqual(
      FILTER_WINDOWS.map((w) => FILTER_WINDOW_HOURS[w]),
    );
  });
});

describe("readOiGlobal", () => {
  it("一格都没有:什么都是空的,三份走势都没有格", () => {
    const db = openDb(":memory:");
    const out = readOiGlobal(db, NOW);
    expect(out.since).toBeNull();
    expect(out.oi).toBeNull();
    expect(out.pusd).toBeNull();
    expect(out.changes.map((c) => [c.oi, c.pusd])).toEqual(
      OI_PAGE_WINDOW_HOURS.map(() => [null, null]),
    );
    for (const s of [out.recent, out.hourly, out.daily]) {
      expect(s.oi).toEqual([]);
      expect(s.pusd).toEqual([]);
    }
  });

  it("两个读数各取各的最近一格;离现在超过 40 分钟算停了", () => {
    const db = openDb(":memory:");
    g(db, SLOT - 3600, 300_000_000, 500_000_000);
    g(db, SLOT - 600, 301_000_000, null);
    const out = readOiGlobal(db, NOW);
    expect(out.since).toBe(SLOT - 3600);
    expect(out.oi).toEqual({
      value: 301_000_000,
      at: SLOT - 600,
      stale: false,
    });
    expect(out.pusd).toEqual({
      value: 500_000_000,
      at: SLOT - 3600,
      stale: NOW - (SLOT - 3600) > GLOBAL_STALE_AFTER_SEC,
    });
    expect(out.pusd?.stale).toBe(true);
  });

  it("增减和 N 小时前 ±30 分钟以内最近的一格比,再远不比", () => {
    const db = openDb(":memory:");
    const last = SLOT;
    g(db, last, 330_000_000, 520_000_000);
    // 1 小时前正好那一格。
    g(db, last - HOUR_SEC, 300_000_000, null);
    // 4 小时前差 20 分钟的一格(只有 PUSD)。
    g(db, last - 4 * HOUR_SEC + 1200, null, 500_000_000);
    // 24 小时前差 40 分钟:超出范围。
    g(db, last - 24 * HOUR_SEC - 2400, 200_000_000, 400_000_000);
    const out = readOiGlobal(db, NOW);
    const by = new Map(out.changes.map((c) => [c.hours, c]));
    expect(by.get(1)?.oi).toEqual({
      refAt: last - HOUR_SEC,
      ref: 300_000_000,
      delta: 30_000_000,
      pct: 0.1,
    });
    expect(by.get(1)?.pusd).toBeNull();
    expect(by.get(4)?.oi).toBeNull();
    expect(by.get(4)?.pusd).toEqual({
      refAt: last - 4 * HOUR_SEC + 1200,
      ref: 500_000_000,
      delta: 20_000_000,
      pct: 0.04,
    });
    expect(by.get(24)?.oi).toBeNull();
    expect(by.get(24)?.pusd).toBeNull();
    expect(by.get(168)?.oi).toBeNull();
  });

  it("最近 24 小时 10 分钟一格:从本站第一格起,缺的格是 null", () => {
    const db = openDb(":memory:");
    g(db, SLOT - 3 * 600, 100, 200);
    g(db, SLOT - 600, 110, null);
    g(db, SLOT, null, 230);
    const r = readOiGlobal(db, NOW).recent;
    expect(r.step).toBe(600);
    expect(r.t0).toBe(SLOT - 3 * 600);
    expect(r.oi).toEqual([100, null, 110, null]);
    expect(r.pusd).toEqual([200, null, null, 230]);
  });

  it("历史比窗口长:最近 24 小时那一份从窗口起点起,一共 144 格", () => {
    const db = openDb(":memory:");
    g(db, SLOT - 2 * DAY_SEC, 1, 1);
    g(db, SLOT, 2, 2);
    const r = readOiGlobal(db, NOW).recent;
    const slots = (OI_PAGE_RECENT_HOURS * HOUR_SEC) / 600;
    expect(r.oi).toHaveLength(slots);
    expect(r.t0).toBe(SLOT - (slots - 1) * 600);
    expect(r.oi[slots - 1]).toBe(2);
    const h = readOiGlobal(db, NOW).hourly;
    expect(h.t0).toBe(HOUR - 2 * DAY_SEC);
  });

  it("小时那一份是每个整点小时最后一个读数,两个读数各取各的", () => {
    const db = openDb(":memory:");
    const h0 = HOUR - 2 * HOUR_SEC;
    g(db, h0 + 600, 10, 20);
    g(db, h0 + 3000, 11, null); // 这一小时 PUSD 的最后一个读数是 h0 + 600 那一格
    g(db, h0 + 2 * HOUR_SEC + 1200, 13, 23); // 当前这一小时
    const s = readOiGlobal(db, NOW).hourly;
    expect(s.step).toBe(HOUR_SEC);
    expect(s.t0).toBe(h0);
    expect(s.oi).toEqual([11, null, 13]);
    expect(s.pusd).toEqual([20, null, 23]);
  });

  it("小时那一份最多 30 天;按天的那一份是每个 UTC 日最后一个读数,一直到第一天", () => {
    const db = openDb(":memory:");
    g(db, DAY - 40 * DAY_SEC + 3600, 5, 6);
    g(db, DAY - 40 * DAY_SEC + 7200, 7, null);
    g(db, DAY - DAY_SEC + 100 * 600, 8, 9);
    g(db, SLOT, 10, 11);
    const out = readOiGlobal(db, NOW);
    const hours = OI_PAGE_HOURLY_DAYS * 24;
    expect(out.hourly.oi).toHaveLength(hours);
    expect(out.hourly.t0).toBe(HOUR - (hours - 1) * HOUR_SEC);
    expect(out.daily.step).toBe(DAY_SEC);
    expect(out.daily.t0).toBe(DAY - 40 * DAY_SEC);
    expect(out.daily.oi).toHaveLength(41);
    expect(out.daily.oi[0]).toBe(7);
    expect(out.daily.pusd[0]).toBe(6);
    expect(out.daily.oi[39]).toBe(8);
    expect(out.daily.oi[40]).toBe(10);
    expect(out.daily.oi.slice(1, 39).every((v) => v == null)).toBe(true);
  });
});

let nextId = 1;
interface MarketOpts {
  cid: string;
  rank?: number;
  oi?: number | null;
  oiAt?: number;
  negRisk?: boolean;
  shortWindow?: boolean;
  category?: string | null;
}

function market(db: DB, o: MarketOpts): number {
  const id = nextId++;
  db.prepare(
    `INSERT INTO market_latest (condition_id, market_id, rank, seen_at, slug, title,
       event_slug, event_title, category, subcategory, outcome0, price, oi, oi_at,
       neg_risk, short_window)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    o.cid,
    o.shortWindow ? null : id,
    o.rank ?? id,
    NOW - 60,
    `slug-${o.cid}`,
    `Title ${o.cid}`,
    `event-${o.cid}`,
    `Event ${o.cid}`,
    o.category === undefined ? "Sports" : o.category,
    null,
    "Yes",
    0.42,
    o.oi === undefined ? 100_000 : o.oi,
    o.oiAt ?? NOW - 600,
    o.negRisk ? 1 : 0,
    o.shortWindow ? 1 : 0,
  );
  return id;
}

function bar(db: DB, id: number, ts: number, oi: number | null): void {
  db.prepare(
    `INSERT INTO series_market_1h (market_id, ts, oi, n) VALUES (?, ?, ?, 1)`,
  ).run(id, ts, oi);
}

function snap(
  db: DB,
  id: number,
  ts: number,
  vol: number | null,
  price: number | null = 4200,
): void {
  db.prepare(
    `INSERT INTO series_market_5m (ts, market_id, price, vol) VALUES (?, ?, ?, ?)`,
  ).run(ts, id, price, vol);
}

describe("readOiMarkets", () => {
  it("只列读数新鲜的二元市场;负风险只计数;短周期盘、旧读数不算", () => {
    const db = openDb(":memory:");
    market(db, { cid: "0xa", rank: 2 });
    market(db, { cid: "0xb", rank: 1, oi: 250_000.4 });
    market(db, { cid: "0xn1", negRisk: true, oi: 40_000 });
    market(db, { cid: "0xn2", negRisk: true, oi: 60_000.6 });
    market(db, { cid: "0xs", shortWindow: true });
    market(db, { cid: "0xold", oiAt: NOW - BOARD_OI_FRESH_SEC - 1 });
    market(db, { cid: "0xnone", oi: null });
    const out = readOiMarkets(db, NOW);
    expect(out.markets.map((m) => m.conditionId)).toEqual(["0xb", "0xa"]);
    expect(out.markets[0].oi).toBe(250_000);
    expect(out.negRisk).toEqual({ markets: 2, oi: 100_001 });
    expect(out.marketsAt).toBe(NOW - 600);
    expect(out.marketsStale).toBe(false);
    expect(out.markets[0]).toMatchObject({
      slug: "slug-0xb",
      title: "Title 0xb",
      eventSlug: "event-0xb",
      eventTitle: "Event 0xb",
      category: "Sports",
      outcome0: "Yes",
      price: 0.42,
      rank: 1,
      oiAt: NOW - 600,
    });
  });

  it("逐小时那条循环停了超过 90 分钟:marketsStale", () => {
    const db = openDb(":memory:");
    market(db, { cid: "0xa", oiAt: NOW - OI_STALE_AFTER_SEC - 1 });
    const out = readOiMarkets(db, NOW);
    expect(out.marketsStale).toBe(true);
    // 旧了但还在 BOARD_OI_FRESH_SEC 以内,照列。
    expect(out.markets).toHaveLength(1);
    expect(readOiMarkets(openDb(":memory:"), NOW)).toEqual({
      marketsAt: null,
      marketsStale: false,
      markets: [],
      negRisk: { markets: 0, oi: 0 },
    });
  });

  it("增减比的是读数所在小时往回数 N 个的那根小时线;成交是两头的累计成交相减", () => {
    const db = openDb(":memory:");
    const at = HOUR + 1350; // 14:22:30
    const id = market(db, { cid: "0xa", oi: 130_000, oiAt: at });
    bar(db, id, HOUR, 130_000);
    bar(db, id, HOUR - HOUR_SEC, 100_000);
    bar(db, id, HOUR - 4 * HOUR_SEC, 90_000);
    bar(db, id, HOUR - 24 * HOUR_SEC, null); // 那一小时没读到
    // 读数那一刻在 14:20 那一格;1 小时前那一格缺,往前 5 分钟有。
    snap(db, id, HOUR + 1200, 5_000_000);
    snap(db, id, HOUR + 1200 - HOUR_SEC - 300, 4_900_000);
    // 4 小时前:前后 10 分钟都没有(差 15 分钟)。
    snap(db, id, HOUR + 1200 - 4 * HOUR_SEC - 900, 4_000_000);
    // 24 小时前有,但比现在大(上游改过数)。
    snap(db, id, HOUR + 1200 - 24 * HOUR_SEC, 6_000_000);
    // 7 日前往后 10 分钟有。
    snap(db, id, HOUR + 1200 - 168 * HOUR_SEC + 600, 1_000_000);
    const row = readOiMarkets(db, NOW).markets[0];
    expect(row.win).toEqual([
      [100_000, 100_000],
      [90_000, null],
      [null, null],
      [null, 4_000_000],
    ]);
  });

  it("价格变化(四象限的横轴):两头各取最近一轮有价格的快照,缺一头是 null", () => {
    const db = openDb(":memory:");
    const at = HOUR + 1350;
    const id = market(db, { cid: "0xa", oiAt: at });
    // 读数那一刻那一格没有价格,往前 5 分钟那一轮有。
    snap(db, id, HOUR + 1200, 5_000_000, null);
    snap(db, id, HOUR + 900, 4_990_000, 4_530);
    // 1 小时前:3,900;4 小时前:5,000;24 小时前没有价格;7 日前差 15 分钟,太远。
    snap(db, id, HOUR + 1200 - HOUR_SEC, 4_900_000, 3_900);
    snap(db, id, HOUR + 1200 - 4 * HOUR_SEC, 4_000_000, 5_000);
    snap(db, id, HOUR + 1200 - 24 * HOUR_SEC, 3_000_000, null);
    snap(db, id, HOUR + 1200 - 168 * HOUR_SEC - 900, 1_000_000, 100);
    const row = readOiMarkets(db, NOW).markets[0];
    expect(row.dp).toEqual([0.063, -0.047, null, null]);
  });

  it("现在这一头没有快照:四个时间窗的成交都是 null", () => {
    const db = openDb(":memory:");
    const id = market(db, { cid: "0xa", oiAt: NOW - 60 });
    bar(db, id, HOUR - HOUR_SEC, 90_000);
    snap(db, id, Math.floor((NOW - 60 - HOUR_SEC) / 300) * 300, 1_000);
    expect(readOiMarkets(db, NOW).markets[0].win[0]).toEqual([90_000, null]);
  });
});

describe("近 24 小时的小走势", () => {
  it("读数所在小时往回 24 个整点各一格,最后一格是最新读数;相对它的万分比,缺的整点是 null", () => {
    const db = openDb(":memory:");
    const at = HOUR + 1350;
    const id = market(db, { cid: "0xa", oi: 200_000, oiAt: at });
    bar(db, id, HOUR - 24 * HOUR_SEC, 100_000); // 第一格
    bar(db, id, HOUR - 23 * HOUR_SEC, null); // 读了没读到
    bar(db, id, HOUR - 12 * HOUR_SEC, 150_000);
    bar(db, id, HOUR - 25 * HOUR_SEC, 1); // 窗口以前
    bar(db, id, HOUR, 199_000); // 读数所在那一小时:用最新读数
    const row = readOiMarkets(db, NOW).markets[0];
    expect(row.pathFrom).toBe(0);
    expect(row.path).toHaveLength(OI_PAGE_PATH_HOURS + 1);
    expect(row.path![0]).toBe(-5_000);
    expect(row.path![1]).toBeNull();
    expect(row.path![12]).toBe(-2_500);
    expect(row.path![OI_PAGE_PATH_HOURS]).toBe(0);
  });

  it("本站开始读这个市场以前的整点不给;不到两个点是 null", () => {
    const hour = HOUR;
    expect(oiPath([{ ts: hour - 3 * HOUR_SEC, oi: 90 }], hour, 100)).toEqual({
      from: OI_PAGE_PATH_HOURS - 3,
      points: [-1_000, null, null, 0],
    });
    expect(oiPath([], hour, 100)).toBeNull();
    expect(oiPath([{ ts: hour - HOUR_SEC, oi: 90 }], hour, 0)).toBeNull();
    // 没对齐整点的行不算。
    expect(oiPath([{ ts: hour - 1800, oi: 90 }], hour, 100)).toBeNull();
  });
});

describe("readOiBoard", () => {
  it("两块拼在一起,带着 nowSec", () => {
    const db = openDb(":memory:");
    g(db, SLOT, 1, 2);
    market(db, { cid: "0xa" });
    const out = readOiBoard(db, NOW);
    expect(out.nowSec).toBe(NOW);
    expect(out.global.oi?.value).toBe(1);
    expect(out.markets).toHaveLength(1);
  });
});
