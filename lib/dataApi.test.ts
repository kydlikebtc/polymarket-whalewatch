import { describe, expect, it } from "vitest";
import {
  categoryMatches,
  readCategoryHistory,
  readDataBoard,
  readDataWhales,
  readMarketHistory,
  readSiteHistory,
  sliceDataBoard,
} from "./dataApi";
import { openDb, type DB } from "./db";
import { FLOW_BUCKET } from "./flowBuckets";
import { FIRST_HOUR_KEY, HOUR_SEC, ROLLED_HOUR_KEY } from "./seriesRollup";

// 数据接口的读取层(docs/api-access.md §23)。真库(内存)、零上游。
//
// 时间轴:现在是 2026-11-12 05:12 UTC;小时线卷到了 04:00 那一小时(through = 05:00);
// 5 分钟快照最近写完的一轮是 05:10。
const D = 86_400;
const at = (d: number, h: number, m = 0) =>
  Date.UTC(2026, 10, d, h, m, 0) / 1000;
const NOW = at(12, 5, 12);
const cid = (n: number): string => "0x" + n.toString(16).padStart(64, "0");
const wallet = (n: number): string => "0x" + n.toString(16).padStart(40, "0");

function allKeys(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) for (const x of v) allKeys(x, out);
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      out.add(k);
      allKeys(x, out);
    }
  }
  return out;
}

function config(db: DB, key: string, value: number): void {
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    key,
    String(value),
  );
}

function market(db: DB, id: number, firstSeen: number): void {
  db.prepare(
    `INSERT INTO series_market (id, condition_id, slug, title, event_slug, outcome0, outcome1,
                                end_ts, first_seen, updated_at)
     VALUES (?, ?, ?, ?, ?, 'Yes', 'No', ?, ?, ?)`,
  ).run(
    id,
    cid(id),
    `m-${id}`,
    `Market ${id}`,
    `e-${id}`,
    at(30, 0),
    firstSeen,
    firstSeen,
  );
}

function bar(
  db: DB,
  table: "series_market_1h" | "series_market_1d",
  id: number,
  ts: number,
  price: number,
  vol: number | null,
  oi: number | null = null,
  n = 12,
): void {
  db.prepare(
    `INSERT INTO ${table} (market_id, ts, o, h, l, c, vol, liq, spread, oi, n)
     VALUES (?, ?, ?, ?, ?, ?, ?, 4000, 120, ?, ?)`,
  ).run(id, ts, price - 100, price + 200, price - 300, price, vol, oi, n);
}

function fiveMin(
  db: DB,
  id: number,
  ts: number,
  price: number,
  vol: number,
): void {
  db.prepare(
    "INSERT INTO series_market_5m (ts, market_id, price, spread, liq, vol) VALUES (?, ?, ?, 90, 3000, ?)",
  ).run(ts, id, price, vol);
}

function sweep(db: DB, ts: number): void {
  db.prepare(
    "INSERT INTO series_sweep (ts, started_at, ms, pages, listed, stored, complete) VALUES (?, ?, 1000, 2, 1000, 1000, 1)",
  ).run(ts, ts);
}

interface FlowHour {
  whole?: boolean;
  /** 单笔 ≥ $2,000:[笔数, 金额, 买入]。 */
  l2?: [number, number, number];
  /** $100,000 那条线没分(老读数)。 */
  unsplit100k?: boolean;
}

function flowHour(db: DB, ts: number, o: FlowHour = {}): void {
  const l2 = o.l2 ?? [10, 50_000, 30_000];
  const big = o.unsplit100k ? null : 1;
  db.prepare(
    `INSERT INTO series_flow_hour
       (ts, through, fills, usd, updated_at, fills_10k, usd_10k, fills_50k, usd_50k,
        fills_100k, usd_100k, fills_1m, usd_1m, buy, buy_10k, buy_50k,
        smart_fills, smart_usd, smart_buy, fresh_fills, fresh_usd, fresh_buy)
     VALUES (?, ?, ?, ?, ?, 3, 30000, 1, 20000, ?, ?, 0, 0, ?, 18000, 12000, 2, 8000, 5000, 1, 3000, 1000)`,
  ).run(
    ts,
    o.whole === false ? ts + 1800 : ts + HOUR_SEC,
    l2[0],
    l2[1],
    ts + HOUR_SEC + 600,
    big,
    big == null ? null : 150_000,
    l2[2],
  );
}

function flowRow(
  db: DB,
  ts: number,
  id: number,
  bucket: number,
  q: [number, number, number, number, number],
): void {
  db.prepare(
    "INSERT INTO series_flow_1h (ts, market_id, bucket, buy0, sell0, buy1, sell1, n) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(ts, id, bucket, ...q);
}

/** 两个市场、一天多的小时线、两天的日线、几轮 5 分钟快照、大单小时桶。 */
function seedHistory(db: DB): void {
  config(db, ROLLED_HOUR_KEY, at(12, 4));
  config(db, FIRST_HOUR_KEY, at(10, 0));
  market(db, 1, at(10, 0, 30));
  market(db, 2, at(12, 1, 10)); // 01:10 才进字典

  // 小时线:00、01、(02 没拍到)、03、04;05 已经写了但还没卷完,不算。
  bar(db, "series_market_1h", 1, at(12, 0), 5000, 1000, 70_000);
  bar(db, "series_market_1h", 1, at(12, 1), 5100, 1500, 71_000);
  bar(db, "series_market_1h", 1, at(12, 3), 5300, 2600, null);
  bar(db, "series_market_1h", 1, at(12, 4), 5200, 2500, 72_000); // 累计成交往回改了
  bar(db, "series_market_1h", 1, at(12, 5), 5400, 9999, null);
  bar(db, "series_market_1h", 2, at(12, 0), 3000, 100);
  bar(db, "series_market_1h", 2, at(12, 1), 3100, 400);

  // 日线:11-10、11-11;11-12 还没过完。
  bar(db, "series_market_1d", 1, at(10, 0), 4800, 500, 60_000, 288);
  bar(db, "series_market_1d", 1, at(11, 0), 4900, 1500, 65_000, 280);
  bar(db, "series_market_1d", 1, at(12, 0), 5200, 2500, 72_000, 60);

  // 5 分钟快照:04:50、(04:55 没有)、05:00、05:05、05:10;05:15 还没写完(没有 sweep 行)。
  fiveMin(db, 1, at(12, 4, 50), 5050, 2500);
  fiveMin(db, 1, at(12, 5, 0), 5100, 2600);
  fiveMin(db, 1, at(12, 5, 5), 5200, 2700);
  fiveMin(db, 1, at(12, 5, 10), 5300, 2650);
  fiveMin(db, 1, at(12, 5, 15), 5400, 2800);
  for (const t of [at(12, 4, 50), at(12, 5, 0), at(12, 5, 5), at(12, 5, 10)]) {
    sweep(db, t);
  }

  // 大单:11-11 22、23 点,11-12 00、01、03(没读全)、04 点。
  flowHour(db, at(11, 22));
  flowHour(db, at(11, 23));
  flowHour(db, at(12, 0), { unsplit100k: true });
  flowHour(db, at(12, 1));
  flowHour(db, at(12, 3), { whole: false });
  flowHour(db, at(12, 4));
  flowRow(db, at(11, 22), 1, FLOW_BUCKET.small, [100, 0, 0, 0, 1]);
  flowRow(db, at(11, 23), 1, FLOW_BUCKET.mid, [0, 0, 400, 0, 1]);
  flowRow(db, at(12, 0), 1, FLOW_BUCKET.small, [100, 20, 30, 10, 3]);
  flowRow(db, at(12, 0), 1, FLOW_BUCKET.large, [1000, 0, 0, 0, 1]);
  flowRow(db, at(12, 0), 1, FLOW_BUCKET.smart, [50, 0, 0, 0, 1]);
  flowRow(db, at(12, 0), 1, FLOW_BUCKET.fresh, [0, 0, 0, 25, 1]);
  flowRow(db, at(12, 1), 1, FLOW_BUCKET.mid, [0, 300, 0, 0, 2]);
  flowRow(db, at(12, 3), 1, FLOW_BUCKET.small, [999, 0, 0, 0, 9]);
  flowRow(db, at(12, 0), 2, FLOW_BUCKET.small, [500, 0, 0, 0, 1]);
  flowRow(db, at(12, 1), 2, FLOW_BUCKET.small, [0, 0, 200, 0, 1]);
}

describe("readMarketHistory", () => {
  it("小时线:只到卷完的那个整点;成交和前一根相减,前一根没有是 null,减出负数记 0", () => {
    const db = openDb(":memory:");
    seedHistory(db);
    const h = readMarketHistory(db, cid(1).toUpperCase().replace("0X", "0x"), {
      interval: "1h",
      days: 1,
    });
    expect(h).toMatchObject({
      conditionId: cid(1),
      status: "ok",
      title: "Market 1",
      outcome0: "Yes",
      firstSeen: at(10, 0, 30),
      window: { from: at(11, 5), to: at(12, 5) },
      recordedSince: at(10, 0),
    });
    expect(h.points.map((p) => [p.ts, p.volume])).toEqual([
      [at(12, 0), null],
      [at(12, 1), 500],
      [at(12, 3), null],
      [at(12, 4), 0],
    ]);
    expect(h.points[0]).toMatchObject({
      open: 0.49,
      high: 0.52,
      low: 0.47,
      close: 0.5,
      volumeTotal: 1000,
      liquidity: 4000,
      spread: 0.012,
      oi: 70_000,
      readings: 12,
    });
  });

  it("大单流向:只加读全了的小时,三档相加,聪明钱和新钱包另算,净流向朝第一个结果", () => {
    const db = openDb(":memory:");
    seedHistory(db);
    const h = readMarketHistory(db, cid(1), { interval: "1h", days: 1 });
    const flow = (ts: number) => h.points.find((p) => p.ts === ts)?.flow;
    expect(flow(at(12, 0))).toEqual({
      hours: 1,
      whale: {
        buy0: 1100,
        sell0: 20,
        buy1: 30,
        sell1: 10,
        fills: 4,
        net: 1100 + 10 - 20 - 30,
      },
      smart: { buy0: 50, sell0: 0, buy1: 0, sell1: 0, fills: 1, net: 50 },
      fresh: { buy0: 0, sell0: 0, buy1: 0, sell1: 25, fills: 1, net: 25 },
    });
    expect(flow(at(12, 1))?.whale.net).toBe(-300);
    // 03 点那一小时没读全:不算,也不拿半小时的量冒充。
    expect(flow(at(12, 3))).toBeNull();
    // 04 点读全了、这个市场没有大单:是 0,不是 null。
    expect(flow(at(12, 4))).toMatchObject({ hours: 1, whale: { fills: 0 } });
  });

  it("进字典之前的小时分不出来,不算", () => {
    const db = openDb(":memory:");
    seedHistory(db);
    const h = readMarketHistory(db, cid(2), { interval: "1h", days: 1 });
    expect(h.points.map((p) => [p.ts, p.flow?.whale.net ?? null])).toEqual([
      [at(12, 0), null],
      [at(12, 1), -200],
    ]);
  });

  it("日线:到最后一个过完的 UTC 日;流向是那一天读全了的小时", () => {
    const db = openDb(":memory:");
    seedHistory(db);
    const h = readMarketHistory(db, cid(1), { interval: "1d", days: 7 });
    expect(h.window).toEqual({ from: at(5, 0), to: at(12, 0) });
    expect(h.recordedSince).toBe(at(10, 0));
    expect(
      h.points.map((p) => [p.ts, p.volume, p.oi, p.readings, p.flow?.hours]),
    ).toEqual([
      [at(10, 0), null, 60_000, 288, undefined],
      [at(11, 0), 1000, 65_000, 280, 2],
    ]);
    expect(h.points[1].flow?.whale).toMatchObject({ buy0: 100, buy1: 400 });
  });

  it("5 分钟快照:到最近写完的一轮(含);开高低收同一个价;没有未平仓量和流向", () => {
    const db = openDb(":memory:");
    seedHistory(db);
    const h = readMarketHistory(db, cid(1), { interval: "5m", days: 1 });
    expect(h.window).toEqual({ from: at(12, 5, 15) - D, to: at(12, 5, 15) });
    expect(h.recordedSince).toBe(at(12, 4, 50));
    expect(h.points.map((p) => [p.ts, p.close, p.volume])).toEqual([
      [at(12, 4, 50), 0.505, null],
      [at(12, 5, 0), 0.51, null], // 04:55 那一轮没有这个市场
      [at(12, 5, 5), 0.52, 100],
      [at(12, 5, 10), 0.53, 0],
    ]);
    expect(h.points[1]).toMatchObject({
      open: 0.51,
      high: 0.51,
      low: 0.51,
      oi: null,
      readings: 1,
      flow: null,
      spread: 0.009,
    });
  });

  it("本站没有这个市场:status none,窗口照给,没有点", () => {
    const db = openDb(":memory:");
    seedHistory(db);
    const h = readMarketHistory(db, cid(99), { interval: "1h", days: 1 });
    expect(h).toMatchObject({
      status: "none",
      title: null,
      firstSeen: null,
      window: { from: at(11, 5), to: at(12, 5) },
      points: [],
    });
  });

  it("还什么都没卷出来:窗口是 null", () => {
    const db = openDb(":memory:");
    market(db, 1, at(10, 0));
    expect(
      readMarketHistory(db, cid(1), { interval: "1h", days: 1 }),
    ).toMatchObject({ status: "ok", window: null, recordedSince: null });
  });
});

describe("readSiteHistory", () => {
  function seedSite(db: DB): void {
    seedHistory(db);
    const g = db.prepare(
      "INSERT INTO series_global (ts, oi, pusd, read_at) VALUES (?, ?, ?, ?)",
    );
    g.run(at(11, 12), 90, 9, at(11, 12, 1));
    g.run(at(12, 3), 100, 10, at(12, 3, 1));
    g.run(at(12, 3, 10), 110, null, at(12, 3, 11));
    g.run(at(12, 3, 20), null, 12, at(12, 3, 21));
    g.run(at(12, 4), 200, null, at(12, 4, 1));
  }

  it("小时线:未平仓量和 PUSD 是这一根里最后一次读数;大单只加读全了的小时", () => {
    const db = openDb(":memory:");
    seedSite(db);
    const s = readSiteHistory(db, { interval: "1h", days: 1, nowSec: NOW });
    expect(s.window).toEqual({ from: at(11, 5), to: at(12, 5) });
    expect(s.recordedSince).toEqual({ oi: at(11, 12), flow: at(11, 22) });
    expect(
      s.points.map((p) => [p.ts, p.oi, p.pusd, p.flow?.hours ?? null]),
    ).toEqual([
      [at(11, 12), 90, 9, null],
      [at(11, 22), null, null, 1],
      [at(11, 23), null, null, 1],
      [at(12, 0), null, null, 1],
      [at(12, 1), null, null, 1],
      [at(12, 3), 110, 12, null], // 03 点的大单没读全
      [at(12, 4), 200, null, 1],
    ]);
    const flow = s.points.find((p) => p.ts === at(12, 1))!.flow!;
    expect(flow.lines).toEqual([
      { minUsd: 2000, fills: 10, usd: 50_000, buy: 30_000 },
      { minUsd: 10_000, fills: 3, usd: 30_000, buy: 18_000 },
      { minUsd: 50_000, fills: 1, usd: 20_000, buy: 12_000 },
      { minUsd: 100_000, fills: 1, usd: 150_000, buy: null },
      { minUsd: 1_000_000, fills: 0, usd: 0, buy: null },
    ]);
    expect(flow.smart).toEqual({ fills: 2, usd: 8000, buy: 5000 });
    expect(flow.fresh).toEqual({ fills: 1, usd: 3000, buy: 1000 });
  });

  it("日线:一天的小时加起来;有一个小时没分出那条线,那条线是 null", () => {
    const db = openDb(":memory:");
    seedSite(db);
    const s = readSiteHistory(db, {
      interval: "1d",
      days: 2,
      nowSec: at(13, 0, 30),
    });
    expect(s.window).toEqual({ from: at(11, 0), to: at(13, 0) });
    const [d11, d12] = s.points;
    expect(d11).toMatchObject({ ts: at(11, 0), oi: 90, pusd: 9 });
    expect(d11.flow?.hours).toBe(2);
    expect(d11.flow?.lines[0]).toEqual({
      minUsd: 2000,
      fills: 20,
      usd: 100_000,
      buy: 60_000,
    });
    expect(d12).toMatchObject({ ts: at(12, 0), oi: 200, pusd: 12 });
    expect(d12.flow?.hours).toBe(3);
    expect(d12.flow?.lines[3]).toEqual({
      minUsd: 100_000,
      fills: null,
      usd: null,
      buy: null,
    });
    expect(d12.flow?.lines[1].usd).toBe(90_000);
  });
});

describe("readCategoryHistory", () => {
  function seedCats(db: DB): void {
    const ins = db.prepare(
      `INSERT INTO series_cat_1h (ts, category, subcategory, markets, events, vol24, liq, oi)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    ins.run(at(11, 10), "Sports", "NFL", 3, 2, 100, 10, 50);
    ins.run(at(11, 10), "Sports", "NBA", 2, 1, 50, 5, null);
    ins.run(at(11, 10), "Politics", "", 1, 1, 400, 40, 90);
    ins.run(at(11, 23), "Sports", "NFL", 4, 2, 200, 20, 60);
    ins.run(at(11, 23), "", "", 1, 1, 5, 1, null);
    ins.run(at(12, 3), "Sports", "NFL", 5, 3, 300, 30, 70);
  }

  it("日线:每天最后拍的那一张,二级品类加起来;没有品类的叫 other;按最后的 24h 成交排", () => {
    const db = openDb(":memory:");
    seedCats(db);
    const c = readCategoryHistory(db, {
      interval: "1d",
      days: 2,
      nowSec: NOW,
      category: null,
    });
    expect(c.window).toEqual({ from: at(10, 0), to: at(12, 0) });
    expect(c.recordedSince).toBe(at(11, 10));
    expect(c.categories).toEqual([
      {
        category: "Sports",
        points: [
          {
            ts: at(11, 0),
            at: at(11, 23),
            markets: 4,
            events: 2,
            volume24h: 200,
            liquidity: 20,
            oi: 60,
          },
        ],
      },
      {
        category: "other",
        points: [
          {
            ts: at(11, 0),
            at: at(11, 23),
            markets: 1,
            events: 1,
            volume24h: 5,
            liquidity: 1,
            oi: null,
          },
        ],
      },
    ]);
  });

  it("小时线要一个品类:不分大小写,名字照库里的写", () => {
    const db = openDb(":memory:");
    seedCats(db);
    const c = readCategoryHistory(db, {
      interval: "1h",
      days: 1,
      nowSec: NOW,
      category: "SPORTS",
    });
    expect(c.categories).toHaveLength(1);
    expect(c.categories[0].category).toBe("Sports");
    expect(
      c.categories[0].points.map((p) => [p.ts, p.markets, p.volume24h, p.oi]),
    ).toEqual([
      [at(11, 10), 5, 150, 50],
      [at(11, 23), 4, 200, 60],
      [at(12, 3), 5, 300, 70],
    ]);
  });

  it("other 只要没有品类的那一份", () => {
    const db = openDb(":memory:");
    seedCats(db);
    const c = readCategoryHistory(db, {
      interval: "1d",
      days: 7,
      nowSec: NOW,
      category: "Other",
    });
    expect(c.categories.map((s) => s.category)).toEqual(["other"]);
  });
});

describe("总表", () => {
  function seedBoard(db: DB): void {
    const ins = db.prepare(
      `INSERT INTO market_latest (condition_id, market_id, rank, seen_at, slug, title, category,
                                  subcategory, outcome0, outcome1, price, vol24, liq)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Yes', 'No', ?, ?, ?)`,
    );
    ins.run(
      cid(1),
      1,
      1,
      NOW - 120,
      "a",
      "A",
      "Sports",
      "NFL",
      0.61,
      9000,
      100,
    );
    ins.run(cid(2), 2, 2, NOW - 120, "b", "B", null, null, 0.2, 5000, 50);
    ins.run(cid(3), 3, 3, NOW - 120, "c", "C", "sports", "NBA", 0.33, 4000, 40);
  }

  it("具名字段,不带站内用的那几列(迷你走势、期间没有大单)", () => {
    const db = openDb(":memory:");
    seedBoard(db);
    const b = readDataBoard(db, NOW);
    expect(b.total).toBe(3);
    expect(b.asOf).toBe(NOW - 120);
    expect(b.whaleWindowHours).toBe(24);
    expect(b.whaleMinUsd).toBe(2000);
    expect(b.rows[0]).toMatchObject({
      conditionId: cid(1),
      rank: 1,
      title: "A",
      category: "Sports",
      price: 0.61,
      volume24h: 9000,
      liquidity: 100,
      whaleNet24h: null,
      whaleHours: 0,
    });
    const keys = allKeys(b.rows);
    for (const k of ["spark", "sparkFrom", "quiet1h", "ch1h", "flowNet"]) {
      expect(keys.has(k), k).toBe(false);
    }
  });

  it("按品类筛不分大小写,other 是没有品类的;total 是截之前的数", () => {
    const db = openDb(":memory:");
    seedBoard(db);
    const b = readDataBoard(db, NOW);
    const sports = sliceDataBoard(b, { category: "SPORTS", limit: 1 });
    expect(sports.total).toBe(2);
    expect(sports.rows.map((r) => r.conditionId)).toEqual([cid(1)]);
    expect(
      sliceDataBoard(b, { category: "other", limit: 10 }).rows.map(
        (r) => r.conditionId,
      ),
    ).toEqual([cid(2)]);
    expect(sliceDataBoard(b, { category: null, limit: 2 }).rows).toHaveLength(
      2,
    );
    expect(categoryMatches("", "OTHER")).toBe(true);
    expect(categoryMatches("Crypto", "other")).toBe(false);
  });
});

describe("readDataWhales", () => {
  function seedWhales(db: DB): void {
    const sw = db.prepare(
      `INSERT INTO smart_wallets (address, score, realized_pnl, win_rate, roi, is_whitelist, updated_at, source)
       VALUES (?, ?, ?, 0.6, 0.2, ?, ?, 'leaderboard')`,
    );
    sw.run(wallet(1), 85.5, 9000, 1, NOW - 3600);
    sw.run(wallet(2), 65, 4000, 0, NOW - 3600);
    sw.run(wallet(3), 40, 100, 0, NOW - 3600);
    const ob = db.prepare(
      `INSERT INTO official_board (period, rank, wallet, name, pnl, volume, read_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    ob.run("day", 1, wallet(2), "Two", 50_000, 9000, NOW - 300);
    ob.run("day", 2, wallet(9), null, 20_000, null, NOW - 300);
  }

  it("评分只给档位,原始分不出现在任何一层;名次按四张榜对上", () => {
    const db = openDb(":memory:");
    seedWhales(db);
    const w = readDataWhales(db, NOW, { limit: 100 });
    expect(w.poolTotal).toBe(3);
    expect(w.pool.map((p) => [p.address, p.scoreBand])).toEqual([
      [wallet(1), "high"],
      [wallet(2), "mid"],
      [wallet(3), "low"],
    ]);
    expect(w.pool[1]).toMatchObject({
      name: "Two",
      isWhitelist: false,
      ranks: { day: 1, week: null, month: null, all: null },
    });
    expect(
      w.boards.day.rows.map((r) => [r.address, r.status, r.scoreBand]),
    ).toEqual([
      [wallet(2), "pool", "mid"],
      [wallet(9), "none", null],
    ]);
    expect(w.boards.week).toEqual({ readAt: null, stale: false, rows: [] });
    expect(allKeys(w).has("score")).toBe(false);
  });

  it("limit 同时截池子和每张榜", () => {
    const db = openDb(":memory:");
    seedWhales(db);
    const w = readDataWhales(db, NOW, { limit: 1 });
    expect(w.pool).toHaveLength(1);
    expect(w.poolTotal).toBe(3);
    expect(w.boards.day.rows).toHaveLength(1);
  });
});
