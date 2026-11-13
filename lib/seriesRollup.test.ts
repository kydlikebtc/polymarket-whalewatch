import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  aggregateDay,
  aggregateHour,
  categoryTotals,
  DAY_SEC,
  FIRST_HOUR_KEY,
  HOUR_SEC,
  hourOf,
  PRUNE_CURSOR_KEY,
  ROLLED_HOUR_KEY,
  rollupLogLine,
  runSeriesRollup,
  SERIES_1H_KEEP_DAYS,
  SERIES_5M_KEEP_DAYS,
  SWEEP_LOG_KEEP_DAYS,
  VOL_BACKFILL_KEY,
} from "./seriesRollup";

// 2026-11-10 03:00:00 UTC:整点,也在 5 分钟格上。
const H3 = Date.UTC(2026, 10, 10, 3, 0, 0) / 1000;
const DAY = Date.UTC(2026, 10, 10) / 1000;
const noPause = async () => {};

const all = <T>(db: DB, sql: string, ...args: unknown[]): T[] =>
  db.prepare(sql).all(...args) as T[];
const cfg = (db: DB, key: string): string | undefined =>
  (
    db.prepare("SELECT value FROM config WHERE key = ?").get(key) as
      | { value: string }
      | undefined
  )?.value;

function point(
  db: DB,
  ts: number,
  id: number,
  price: number | null,
  vol: number | null = null,
  liq: number | null = null,
  spread: number | null = null,
): void {
  db.prepare(
    "INSERT INTO series_market_5m (ts, market_id, price, spread, liq, vol) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(ts, id, price, spread, liq, vol);
}

function market(db: DB, id: number): void {
  db.prepare(
    `INSERT INTO series_market (id, condition_id, first_seen, updated_at) VALUES (?, ?, 0, 0)`,
  ).run(id, `0x${id.toString(16).padStart(64, "0")}`);
}

function sweepRow(db: DB, ts: number, complete = 1): void {
  db.prepare(
    `INSERT INTO series_sweep (ts, started_at, ms, pages, listed, stored, complete, error)
     VALUES (?, ?, 4000, 10, 1000, 990, ?, NULL)`,
  ).run(ts, ts + 20, complete);
}

const roll = (db: DB, nowSec: number, maxHours?: number) =>
  runSeriesRollup(db, { nowSec: () => nowSec, pause: noPause, maxHours });

describe("aggregateHour", () => {
  it("开高低收按时间取,累计成交、流动性、价差取最后一个读数,空读数跳过", () => {
    const bars = aggregateHour([
      { ts: H3, id: 1, price: 5000, spread: 100, liq: 900, vol: 1000 },
      { ts: H3, id: 2, price: null, spread: null, liq: null, vol: null },
      { ts: H3 + 300, id: 1, price: 5600, spread: null, liq: 950, vol: 1500 },
      { ts: H3 + 300, id: 2, price: 200, spread: 50, liq: null, vol: 70 },
      { ts: H3 + 600, id: 1, price: 4800, spread: 300, liq: null, vol: null },
      { ts: H3 + 900, id: 1, price: null, spread: null, liq: null, vol: null },
    ]);
    expect(bars.get(1)).toEqual({
      o: 5000,
      h: 5600,
      l: 4800,
      c: 4800,
      vol: 1500,
      liq: 950,
      spread: 300,
      n: 4,
    });
    expect(bars.get(2)).toEqual({
      o: 200,
      h: 200,
      l: 200,
      c: 200,
      vol: 70,
      liq: null,
      spread: 50,
      n: 2,
    });
  });

  it("一个价格读数都没有:四个价都是 null,不是 0", () => {
    const bar = aggregateHour([
      { ts: H3, id: 1, price: null, spread: null, liq: 5, vol: 9 },
    ]).get(1);
    expect(bar).toMatchObject({ o: null, h: null, l: null, c: null, n: 1 });
  });
});

describe("aggregateDay", () => {
  it("一天的小时线 → 日线:开取第一根,收和累计成交取最后一根,未平仓量取当天最后一个读数", () => {
    const bar = {
      o: null,
      h: null,
      l: null,
      c: null,
      vol: null,
      liq: null,
      spread: null,
      oi: null,
      n: 0,
    };
    expect(
      aggregateDay([
        { ...bar, oi: 700, n: 0 },
        {
          o: 5000,
          h: 5200,
          l: 4900,
          c: 5100,
          vol: 1000,
          liq: 80,
          spread: 100,
          oi: null,
          n: 12,
        },
        {
          o: 5100,
          h: 6000,
          l: 5050,
          c: 5900,
          vol: 1900,
          liq: 90,
          spread: 200,
          oi: 800,
          n: 11,
        },
        {
          o: 5900,
          h: 5950,
          l: 4000,
          c: 4100,
          vol: 2500,
          liq: null,
          spread: null,
          oi: null,
          n: 3,
        },
      ]),
    ).toEqual({
      o: 5000,
      h: 6000,
      l: 4000,
      c: 4100,
      vol: 2500,
      liq: 90,
      spread: 200,
      oi: 800,
      n: 26,
    });
  });
});

describe("categoryTotals", () => {
  it("按一级 + 二级合计;同一个事件的未平仓量只算一次;没有分类的归到 ''", () => {
    const totals = categoryTotals([
      {
        category: "Sports",
        subcategory: "NBA",
        eventSlug: "g1",
        vol24: 100,
        liq: 10,
        eventOi: 500,
      },
      {
        category: "Sports",
        subcategory: "NBA",
        eventSlug: "g1",
        vol24: 50,
        liq: 5,
        eventOi: 500,
      },
      {
        category: "Sports",
        subcategory: "NBA",
        eventSlug: "g2",
        vol24: null,
        liq: null,
        eventOi: null,
      },
      {
        category: "Sports",
        subcategory: null,
        eventSlug: "g3",
        vol24: 7,
        liq: 1,
        eventOi: 30,
      },
      {
        category: null,
        subcategory: "ignored",
        eventSlug: "x",
        vol24: 1,
        liq: null,
        eventOi: null,
      },
      {
        category: null,
        subcategory: null,
        eventSlug: null,
        vol24: 2,
        liq: null,
        eventOi: 9,
      },
    ]);
    expect(totals).toEqual([
      {
        category: "Sports",
        subcategory: "NBA",
        markets: 3,
        events: 2,
        vol24: 150,
        liq: 15,
        oi: 500,
      },
      {
        category: "Sports",
        subcategory: "",
        markets: 1,
        events: 1,
        vol24: 7,
        liq: 1,
        oi: 30,
      },
      // 没有事件 slug 的市场数进市场数,不进事件数;一个未平仓量读数都没有 → null。
      {
        category: "",
        subcategory: "",
        markets: 2,
        events: 1,
        vol24: 3,
        liq: null,
        oi: null,
      },
    ]);
  });

  it("同一个事件前一行没有未平仓量、后一行有:用有的那个", () => {
    expect(
      categoryTotals([
        {
          category: "A",
          subcategory: null,
          eventSlug: "e",
          vol24: null,
          liq: null,
          eventOi: null,
        },
        {
          category: "A",
          subcategory: null,
          eventSlug: "e",
          vol24: null,
          liq: null,
          eventOi: 42,
        },
      ])[0],
    ).toMatchObject({ events: 1, oi: 42, vol24: null });
  });
});

describe("runSeriesRollup:卷线", () => {
  it("只卷已经过完的小时;写小时线和日线,记下卷到哪了;再跑一次什么都不做", async () => {
    const db = openDb(":memory:");
    // 02:00 这一小时:市场 1 两个读数,市场 2 一个。
    point(db, H3 - 3600, 1, 5000, 1000, 80, 100);
    point(db, H3 - 300, 1, 5400, 1600, 90, 120);
    point(db, H3 - 600, 2, 300, 50);
    // 03:00 这一小时(还没过完)。
    point(db, H3, 1, 5500, 1700);

    const r = await roll(db, H3 + 325);
    expect(r).toMatchObject({ hours: [H3 - 3600], bars: 2 });
    expect(
      all(db, "SELECT * FROM series_market_1h ORDER BY market_id, ts"),
    ).toEqual([
      {
        market_id: 1,
        ts: H3 - 3600,
        o: 5000,
        h: 5400,
        l: 5000,
        c: 5400,
        vol: 1600,
        liq: 90,
        spread: 120,
        oi: null,
        n: 2,
      },
      {
        market_id: 2,
        ts: H3 - 3600,
        o: 300,
        h: 300,
        l: 300,
        c: 300,
        vol: 50,
        liq: null,
        spread: null,
        oi: null,
        n: 1,
      },
    ]);
    expect(
      all(db, "SELECT * FROM series_market_1d ORDER BY market_id"),
    ).toEqual([
      {
        market_id: 1,
        ts: DAY,
        o: 5000,
        h: 5400,
        l: 5000,
        c: 5400,
        vol: 1600,
        liq: 90,
        spread: 120,
        oi: null,
        n: 2,
      },
      {
        market_id: 2,
        ts: DAY,
        o: 300,
        h: 300,
        l: 300,
        c: 300,
        vol: 50,
        liq: null,
        spread: null,
        oi: null,
        n: 1,
      },
    ]);
    expect(cfg(db, ROLLED_HOUR_KEY)).toBe(String(H3 - 3600));
    expect(cfg(db, FIRST_HOUR_KEY)).toBe(String(H3 - 3600));

    const again = await roll(db, H3 + 625);
    expect(again.hours).toEqual([]);
    expect(rollupLogLine(again)).toBeNull();

    // 过了 04:00:03:00 那一小时卷出来,日线跟着重算(开还是 02:00 的,收是新的)。
    point(db, H3 + 3300, 1, 4000, 2500, 70);
    const next = await roll(db, H3 + 3625);
    expect(next.hours).toEqual([H3]);
    expect(
      all(db, "SELECT * FROM series_market_1d WHERE market_id = 1"),
    ).toEqual([
      {
        market_id: 1,
        ts: DAY,
        o: 5000,
        h: 5500,
        l: 4000,
        c: 4000,
        vol: 2500,
        liq: 70,
        spread: 120,
        oi: null,
        n: 4,
      },
    ]);
    expect(cfg(db, FIRST_HOUR_KEY)).toBe(String(H3 - 3600));
    db.close();
  });

  it("小时线上别的循环写下的未平仓量不被卷线盖掉,日线把它带上", async () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO series_market_1h (market_id, ts, oi, n) VALUES (1, ?, 123456, 0)",
    ).run(H3 - 3600);
    point(db, H3 - 3600, 1, 5000, 1000);
    await roll(db, H3 + 25);
    expect(all(db, "SELECT o, c, oi, n FROM series_market_1h")).toEqual([
      { o: 5000, c: 5000, oi: 123456, n: 1 },
    ]);
    expect(all(db, "SELECT c, oi FROM series_market_1d")).toEqual([
      { c: 5000, oi: 123456 },
    ]);
    db.close();
  });

  it("引擎停过:一次最多补卷几个小时,中间没有读数的小时直接跳过", async () => {
    const db = openDb(":memory:");
    // 5 个有读数的小时,中间隔着两天的空档。
    const hours = [0, 1, 2, 50, 51].map((k) => H3 + k * HOUR_SEC);
    for (const h of hours) point(db, h + 600, 1, 5000, 100);
    const now = H3 + 60 * HOUR_SEC + 25;
    const first = await roll(db, now, 3);
    expect(first.hours).toEqual(hours.slice(0, 3));
    const second = await roll(db, now, 3);
    expect(second.hours).toEqual(hours.slice(3));
    expect((await roll(db, now, 3)).hours).toEqual([]);
    expect(
      all<{ ts: number }>(
        db,
        "SELECT ts FROM series_market_1h ORDER BY ts",
      ).map((r) => r.ts),
    ).toEqual(hours);
    // 跨了天的:有读数的两天各一根日线。
    expect(
      all<{ ts: number; n: number }>(
        db,
        "SELECT ts, n FROM series_market_1d ORDER BY ts",
      ),
    ).toEqual([
      { ts: DAY, n: 3 },
      { ts: DAY + 2 * DAY_SEC, n: 2 },
    ]);
    db.close();
  });

  it("每小时的全站成交:两头都有的市场相减加起来;上一小时没有的、累计成交往回走的只算进 listed", async () => {
    const db = openDb(":memory:");
    // 02:00 这一小时:三个市场。没有更早的小时线,所以一个都减不了。
    point(db, H3 - 3600, 1, 5000, 1000);
    point(db, H3 - 300, 1, 5000, 1600);
    point(db, H3 - 600, 2, 300, 50);
    point(db, H3 - 600, 3, 300, 900);
    // 03:00 这一小时:市场 1 涨了 900;市场 2 的累计成交往回走了;市场 3 没有成交读数;
    // 市场 4 是新来的。
    point(db, H3 + 600, 1, 5000, 2000);
    point(db, H3 + 3300, 1, 5000, 2500);
    point(db, H3 + 600, 2, 300, 40);
    point(db, H3 + 600, 3, 300, null);
    point(db, H3 + 600, 4, 300, 300);

    await roll(db, H3 + 25);
    expect(all(db, "SELECT * FROM series_vol_1h")).toEqual([
      { ts: H3 - 3600, vol: 0, markets: 0, listed: 3 },
    ]);
    await roll(db, H3 + 3625);
    expect(all(db, "SELECT * FROM series_vol_1h ORDER BY ts")).toEqual([
      { ts: H3 - 3600, vol: 0, markets: 0, listed: 3 },
      { ts: H3, vol: 900, markets: 1, listed: 3 },
    ]);
    db.close();
  });

  it("每小时的全站成交:上线之前卷好的小时从小时线补算一次;已有的小时不碰,补过就不再补", async () => {
    const db = openDb(":memory:");
    const bar = (id: number, ts: number, vol: number | null) =>
      db
        .prepare(
          "INSERT INTO series_market_1h (market_id, ts, vol, n) VALUES (?, ?, ?, 12)",
        )
        .run(id, ts, vol);
    bar(1, H3 - 10800, 100);
    bar(1, H3 - 7200, 400);
    bar(2, H3 - 7200, 70);
    bar(1, H3 - 3600, 450);
    bar(2, H3 - 3600, 60);
    bar(3, H3 - 3600, null);
    db.prepare(
      "INSERT INTO series_vol_1h (ts, vol, markets, listed) VALUES (?, 999, 9, 9)",
    ).run(H3 - 3600);
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      ROLLED_HOUR_KEY,
      String(H3 - 3600),
    );

    const r = await roll(db, H3 + 25);
    expect(r.volBackfilled).toBe(2);
    expect(rollupLogLine(r)).toBe(
      "[series] backfilled 2 hourly site-volume rows",
    );
    expect(all(db, "SELECT * FROM series_vol_1h ORDER BY ts")).toEqual([
      { ts: H3 - 10800, vol: 0, markets: 0, listed: 1 },
      { ts: H3 - 7200, vol: 300, markets: 1, listed: 2 },
      { ts: H3 - 3600, vol: 999, markets: 9, listed: 9 },
    ]);
    expect(cfg(db, VOL_BACKFILL_KEY)).toBe("1");

    db.prepare("DELETE FROM series_vol_1h WHERE ts = ?").run(H3 - 10800);
    expect((await roll(db, H3 + 625)).volBackfilled).toBe(0);
    expect(all(db, "SELECT COUNT(*) AS n FROM series_vol_1h")).toEqual([
      { n: 2 },
    ]);
    db.close();
  });

  it("日志行", async () => {
    expect(
      rollupLogLine({
        hours: [H3],
        bars: 990,
        volBackfilled: 0,
        categories: 14,
        pruned5m: 0,
        pruned1h: 0,
        prunedSweeps: 0,
      }),
    ).toBe("[series] rolled 2026-11-10T03h (990 bars) · 14 category rows");
    expect(
      rollupLogLine({
        hours: [H3, H3 + 3600],
        bars: 5,
        volBackfilled: 0,
        categories: 0,
        pruned5m: 12000,
        pruned1h: 3,
        prunedSweeps: 12,
      }),
    ).toBe(
      "[series] rolled 2026-11-10T03h … 2026-11-10T04h (5 bars) · pruned 12000 five-minute / 3 hourly / 12 sweep-log rows",
    );
  });
});

describe("runSeriesRollup:分品类合计", () => {
  function latest(
    db: DB,
    n: number,
    seenAt: number,
    category: string | null,
    eventSlug: string,
    vol24: number,
    eventOi: number | null,
  ): void {
    db.prepare(
      `INSERT OR REPLACE INTO market_latest
         (condition_id, rank, seen_at, category, subcategory, event_slug, vol24, liq, event_oi)
       VALUES (?, ?, ?, ?, NULL, ?, ?, 10.4, ?)`,
    ).run(`0x${n}`, n, seenAt, category, eventSlug, vol24, eventOi);
  }

  it("整点后 15 分钟内有一轮完整的快照就拍一张,读的是那一轮见到的市场;一个整点只拍一次", async () => {
    const db = openDb(":memory:");
    sweepRow(db, H3 - 300);
    latest(db, 9, H3 - 280, "Sports", "old", 999, 999); // 上一轮见到、这一轮没见到的
    sweepRow(db, H3);
    latest(db, 1, H3 + 22, "Sports", "g1", 100.6, 500.2);
    latest(db, 2, H3 + 22, "Sports", "g1", 50, 500.2);
    latest(db, 3, H3 + 22, null, "e3", 7, null);

    const r = await roll(db, H3 + 25);
    expect(r.categories).toBe(2);
    expect(all(db, "SELECT * FROM series_cat_1h ORDER BY category")).toEqual([
      {
        ts: H3,
        category: "",
        subcategory: "",
        markets: 1,
        events: 1,
        vol24: 7,
        liq: 10,
        oi: null,
      },
      {
        ts: H3,
        category: "Sports",
        subcategory: "",
        markets: 2,
        events: 1,
        vol24: 151,
        liq: 21,
        oi: 500,
      },
    ]);
    // 同一个整点里后面的轮次不再拍。
    sweepRow(db, H3 + 300);
    latest(db, 4, H3 + 322, "Crypto", "c", 1, 1);
    expect((await roll(db, H3 + 325)).categories).toBe(0);
    expect(all(db, "SELECT DISTINCT ts FROM series_cat_1h")).toEqual([
      { ts: H3 },
    ]);
    db.close();
  });

  it("整点后那一轮不完整:等下一轮;过了 15 分钟还没有完整的,这个整点就空着", async () => {
    const db = openDb(":memory:");
    sweepRow(db, H3, 0);
    latest(db, 1, H3 + 22, "Sports", "g1", 100, 500);
    expect((await roll(db, H3 + 25)).categories).toBe(0);
    sweepRow(db, H3 + 300);
    latest(db, 1, H3 + 322, "Sports", "g1", 120, 510);
    expect((await roll(db, H3 + 325)).categories).toBe(1);
    expect(all(db, "SELECT ts, vol24 FROM series_cat_1h")).toEqual([
      { ts: H3, vol24: 120 },
    ]);

    // 下一个整点:第一轮完整的在 04:15,晚了。
    sweepRow(db, H3 + 3600 + 900);
    latest(db, 1, H3 + 3600 + 922, "Sports", "g1", 130, 520);
    expect((await roll(db, H3 + 3600 + 925)).categories).toBe(0);
    expect(all(db, "SELECT DISTINCT ts FROM series_cat_1h")).toEqual([
      { ts: H3 },
    ]);
    db.close();
  });
});

describe("runSeriesRollup:清理", () => {
  it("5 分钟读数:满 14 天而且卷过的才删,一次从头上删一个整点小时的量", async () => {
    const db = openDb(":memory:");
    const keep = SERIES_5M_KEEP_DAYS * DAY_SEC;
    const now = H3 + keep + 2 * HOUR_SEC + 25;
    // 三个旧小时(都过了 14 天)和一个还在保留期里的。
    for (const h of [H3 - 2 * HOUR_SEC, H3 - HOUR_SEC, H3]) {
      point(db, h, 1, 5000, 100);
      point(db, h + 1800, 1, 5100, 200);
    }
    point(db, now - 2 * HOUR_SEC, 1, 5200, 300);
    const count = () =>
      (
        db.prepare("SELECT COUNT(*) AS n FROM series_market_5m").get() as {
          n: number;
        }
      ).n;

    // 第一轮:卷 3 个旧小时(maxHours 3),头上那个小时的读数删掉。
    const first = await roll(db, now, 3);
    expect(first.hours).toHaveLength(3);
    expect(first.pruned5m).toBe(2);
    expect(count()).toBe(5);
    // 之后每轮再删一个小时的量,直到剩下的都在保留期里。
    expect((await roll(db, now + 300, 3)).pruned5m).toBe(2);
    expect((await roll(db, now + 600, 3)).pruned5m).toBe(2);
    expect((await roll(db, now + 900, 3)).pruned5m).toBe(0);
    expect(count()).toBe(1);
    // 小时线还在:5 分钟读数是卷完才删的。
    expect(
      (
        db.prepare("SELECT COUNT(*) AS n FROM series_market_1h").get() as {
          n: number;
        }
      ).n,
    ).toBe(4);
    db.close();
  });

  it("5 分钟读数:还没卷过的小时不删,哪怕已经过了 14 天", async () => {
    const db = openDb(":memory:");
    const now = H3 + (SERIES_5M_KEEP_DAYS + 1) * DAY_SEC;
    for (let k = 0; k < 4; k++) point(db, H3 + k * HOUR_SEC, 1, 5000, 100);
    // 一次只卷一个小时:只有卷过的那一个小时可以删。
    const r = await roll(db, now, 1);
    expect(r.hours).toEqual([H3]);
    expect(r.pruned5m).toBe(1);
    expect(
      all<{ ts: number }>(
        db,
        "SELECT ts FROM series_market_5m ORDER BY ts",
      ).map((x) => x.ts),
    ).toEqual([H3 + HOUR_SEC, H3 + 2 * HOUR_SEC, H3 + 3 * HOUR_SEC]);
    db.close();
  });

  it("小时线:第一根还没满 400 天之前什么都不删、不动游标", async () => {
    const db = openDb(":memory:");
    market(db, 1);
    point(db, H3, 1, 5000, 100);
    const r = await roll(db, H3 + HOUR_SEC + 25);
    expect(r.hours).toEqual([H3]);
    expect(r.pruned1h).toBe(0);
    expect(cfg(db, PRUNE_CURSOR_KEY)).toBeUndefined();
    db.close();
  });

  it("小时线:满 400 天之后按市场 id 一段一段删旧行,游标走到头再从头来", async () => {
    const db = openDb(":memory:");
    const keep = SERIES_1H_KEEP_DAYS * DAY_SEC;
    const now = H3 + keep + 10 * DAY_SEC;
    // 700 个市场;每个市场一根过期的、一根没过期的小时线。
    const ins = db.prepare(
      "INSERT INTO series_market_1h (market_id, ts, c, n) VALUES (?, ?, 5000, 12)",
    );
    db.transaction(() => {
      for (let id = 1; id <= 700; id++) {
        market(db, id);
        ins.run(id, H3);
        ins.run(id, now - DAY_SEC);
      }
    })();
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      FIRST_HOUR_KEY,
      String(H3),
    );
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      ROLLED_HOUR_KEY,
      String(hourOf(now) - 2 * HOUR_SEC),
    );
    const expired = () =>
      (
        db
          .prepare("SELECT COUNT(*) AS n FROM series_market_1h WHERE ts < ?")
          .get(now - keep) as { n: number }
      ).n;

    // 每卷出一个新小时清一段:700 个市场,一段至少 300 个。
    point(db, hourOf(now) - HOUR_SEC, 1, 5000, 1);
    const a = await roll(db, now);
    expect(a.hours).toHaveLength(1);
    expect(a.pruned1h).toBe(300);
    expect(cfg(db, PRUNE_CURSOR_KEY)).toBe("300");
    expect(expired()).toBe(400);

    point(db, hourOf(now), 1, 5000, 1);
    const b = await roll(db, now + HOUR_SEC);
    expect(b.pruned1h).toBe(300);
    expect(cfg(db, PRUNE_CURSOR_KEY)).toBe("600");

    point(db, hourOf(now) + HOUR_SEC, 1, 5000, 1);
    const c = await roll(db, now + 2 * HOUR_SEC);
    expect(c.pruned1h).toBe(100);
    expect(cfg(db, PRUNE_CURSOR_KEY)).toBe("700");
    expect(expired()).toBe(0);

    // 走到头:下一轮从 1 重新开始(这时没有可删的)。
    point(db, hourOf(now) + 2 * HOUR_SEC, 1, 5000, 1);
    const d = await roll(db, now + 3 * HOUR_SEC);
    expect(d.pruned1h).toBe(0);
    expect(cfg(db, PRUNE_CURSOR_KEY)).toBe("300");
    // 没过期的一根都没少(700 根 + 这几轮新卷出来的 4 根)。
    expect(
      (
        db.prepare("SELECT COUNT(*) AS n FROM series_market_1h").get() as {
          n: number;
        }
      ).n,
    ).toBe(704);
    db.close();
  });

  it("每轮的流水留 90 天,跟着卷出新小时的那一轮清", async () => {
    const db = openDb(":memory:");
    const now = H3 + SWEEP_LOG_KEEP_DAYS * DAY_SEC + HOUR_SEC + 25;
    sweepRow(db, H3);
    sweepRow(db, H3 + 300);
    sweepRow(db, now - 3600);
    // 没卷出新小时的那一轮不清。
    expect((await roll(db, now)).prunedSweeps).toBe(0);
    point(db, hourOf(now) - HOUR_SEC, 1, 5000, 1);
    const r = await roll(db, now);
    expect(r.prunedSweeps).toBe(2);
    expect(all(db, "SELECT ts FROM series_sweep")).toEqual([
      { ts: now - 3600 },
    ]);
    db.close();
  });
});
