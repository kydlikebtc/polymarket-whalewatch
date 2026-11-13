import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { HOUR_SEC } from "./seriesRollup";
import {
  readSiteTrend,
  SITE_TREND_HOURS,
  VOL_PARTIAL_BELOW,
} from "./siteTrend";

// 2026-11-13 10:20:00 UTC:这一小时走了 20 分钟。
const NOW = Date.UTC(2026, 10, 13, 10, 20, 0) / 1000;
const H = Date.UTC(2026, 10, 13, 10, 0, 0) / 1000;

function vol1h(
  db: DB,
  ts: number,
  vol: number,
  markets: number,
  listed: number,
) {
  db.prepare(
    "INSERT INTO series_vol_1h (ts, vol, markets, listed) VALUES (?, ?, ?, ?)",
  ).run(ts, vol, markets, listed);
}

function flowHour(
  db: DB,
  ts: number,
  usd: number,
  buy: number | null,
  through = ts + HOUR_SEC,
) {
  db.prepare(
    `INSERT INTO series_flow_hour (ts, through, fills, usd, updated_at, buy)
     VALUES (?, ?, 10, ?, ?, ?)`,
  ).run(ts, through, usd, through + 600, buy);
}

function global(db: DB, ts: number, oi: number) {
  db.prepare(
    "INSERT INTO series_global (ts, oi, pusd, read_at) VALUES (?, ?, NULL, ?)",
  ).run(ts, oi, ts + 30);
}

describe("readSiteTrend", () => {
  it("一样读数都没有:没有小时,三样的起点都是 null", () => {
    const db = openDb(":memory:");
    const r = readSiteTrend(db, NOW);
    expect(r.since).toEqual({ oi: null, vol: null, whale: null });
    expect(r.oi.latest).toBeNull();
    expect(r.hours).toEqual({
      t0: H + HOUR_SEC,
      vol: [],
      volPartial: [],
      buy: [],
      sell: [],
      whalePartial: [],
    });
    db.close();
  });

  it("从三样里最早的那个小时起给到现在这一小时;成交缺一大截的小时、没读全的大单小时是下限", () => {
    const db = openDb(":memory:");
    // 未平仓量从 4 小时前起。
    for (let ts = H - 4 * HOUR_SEC; ts <= NOW - 600; ts += 600) {
      global(db, ts, 440e6 + (ts - H));
    }
    // 成交:5 小时前那一小时一个都减不了(不知道);4 小时前缺一大截;3、2 小时前完整;
    // 1 小时前没卷到(缺)。
    vol1h(db, H - 5 * HOUR_SEC, 0, 0, 900);
    vol1h(db, H - 4 * HOUR_SEC, 2_000_000, 500, 1000);
    vol1h(db, H - 3 * HOUR_SEC, 4_000_000, 990, 1000);
    vol1h(db, H - 2 * HOUR_SEC, 4_500_000, 1000 * VOL_PARTIAL_BELOW, 1000);
    // 大单:3 小时前起;2 小时前没拆买卖(老行);这一小时没读全。
    flowHour(db, H - 3 * HOUR_SEC, 1_000_000, 700_000);
    flowHour(db, H - 2 * HOUR_SEC, 800_000, null);
    flowHour(db, H - HOUR_SEC, 900_000, 300_000);
    flowHour(db, H, 200_000, 150_000, NOW - 120);

    const r = readSiteTrend(db, NOW);
    expect(r.since).toEqual({
      oi: H - 4 * HOUR_SEC,
      vol: H - 4 * HOUR_SEC,
      whale: H - 3 * HOUR_SEC,
    });
    expect(r.oi.latest).toMatchObject({ value: 440e6 + 600, stale: false });
    expect(r.hours).toEqual({
      t0: H - 4 * HOUR_SEC,
      vol: [2_000_000, 4_000_000, 4_500_000, null, null],
      volPartial: [0],
      buy: [null, 700_000, null, 300_000, 150_000],
      sell: [null, 300_000, null, 600_000, 50_000],
      whalePartial: [4],
    });
    db.close();
  });

  it("还没卷的这一小时:这一小时最新一轮完整快照的累计成交减上一小时的小时线", () => {
    const db = openDb(":memory:");
    vol1h(db, H - HOUR_SEC, 3_000_000, 2, 2);
    const bar = (id: number, vol: number | null) =>
      db
        .prepare(
          "INSERT INTO series_market_1h (market_id, ts, vol, n) VALUES (?, ?, ?, 12)",
        )
        .run(id, H - HOUR_SEC, vol);
    const point = (ts: number, id: number, vol: number | null) =>
      db
        .prepare(
          "INSERT INTO series_market_5m (ts, market_id, price, vol) VALUES (?, ?, 5000, ?)",
        )
        .run(ts, id, vol);
    const sweep = (ts: number, complete: number) =>
      db
        .prepare(
          `INSERT INTO series_sweep (ts, started_at, ms, pages, listed, stored, complete, error)
           VALUES (?, ?, 4000, 10, 1000, 990, ?, NULL)`,
        )
        .run(ts, ts + 20, complete);
    bar(1, 10_000);
    bar(2, 5_000);
    bar(3, 9_000);
    // 10:05 那一轮完整;10:10 那一轮没读完,不用它。
    sweep(H + 300, 1);
    point(H + 300, 1, 12_000);
    point(H + 300, 2, 5_500);
    point(H + 300, 3, 8_000); // 往回走了:不算
    point(H + 300, 4, 1_000); // 上一小时没有:不算
    sweep(H + 600, 0);
    point(H + 600, 1, 99_000);

    const r = readSiteTrend(db, NOW);
    expect(r.hours.t0).toBe(H - HOUR_SEC);
    expect(r.hours.vol).toEqual([3_000_000, 2_500]);
    expect(r.hours.volPartial).toEqual([1]);

    // 这一小时还没有完整的一轮:不知道。
    db.prepare("DELETE FROM series_sweep").run();
    expect(readSiteTrend(db, NOW).hours.vol).toEqual([3_000_000, null]);
    db.close();
  });

  it("最多往回 31 天(页面按访客的时区分 30 天);未平仓量和 /oi 的走势图是同一份(10 分钟一格、每小时收盘)", () => {
    const db = openDb(":memory:");
    const old = H - 40 * 24 * HOUR_SEC;
    vol1h(db, old, 1, 1, 1);
    vol1h(db, H - HOUR_SEC, 5, 1, 1);
    global(db, H - HOUR_SEC, 100);
    global(db, H - 600 * 5, 110);
    global(db, H, 120);
    const r = readSiteTrend(db, NOW);
    expect(r.hours.t0).toBe(H - (SITE_TREND_HOURS - 1) * HOUR_SEC);
    expect(r.hours.vol).toHaveLength(SITE_TREND_HOURS);
    expect(r.hours.vol[SITE_TREND_HOURS - 2]).toBe(5);
    expect(r.oi.recent.step).toBe(600);
    expect(r.oi.recent.values.filter((v) => v != null)).toEqual([
      100, 110, 120,
    ]);
    expect(r.oi.hourly.step).toBe(HOUR_SEC);
    expect(r.oi.hourly.values.slice(-2)).toEqual([110, 120]);
    db.close();
  });
});
