import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { buildOiHistory } from "./oiHistory";

// 一个市场的未平仓量走势:真库(内存),只灌 market_oi、market_daily 和
// market_meta 三张表。

const CID = `0x${"a".repeat(64)}`;
const OTHER = `0x${"b".repeat(64)}`;
const DAY = 86_400;
const t0 = (day: string) => Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000);
const shift = (day: string, n: number) =>
  new Date((t0(day) + n * DAY) * 1000).toISOString().slice(0, 10);

/** 全站最近一次快照是 11-20:区间的终点。 */
const LATEST = "2026-11-20";
const NOW = t0(LATEST) + 10 * 3600;

function snap(
  db: DB,
  day: string,
  cid: string,
  value: number,
  negRisk: boolean | null = false,
  readAfterMidnight = 900,
) {
  db.prepare(
    "INSERT INTO market_oi (snap_day, condition_id, value, read_at, neg_risk) VALUES (?, ?, ?, ?, ?)",
  ).run(
    day,
    cid,
    value,
    t0(day) + readAfterMidnight,
    negRisk == null ? null : negRisk ? 1 : 0,
  );
}

function daily(
  db: DB,
  day: string,
  cid: string,
  volume: number,
  top: string | null,
  first: number | null,
  last: number | null,
  title = "Lakers vs Celtics",
) {
  db.prepare(
    `INSERT INTO market_daily (day, condition_id, title, slug, event_slug, category, subcategory,
       trades, volume_usd, wallet_count, top_outcome, price_first, price_last)
     VALUES (?, ?, ?, 'lal-bos', 'nba-lal-bos', 'Sports', NULL, 3, ?, 2, ?, ?, ?)`,
  ).run(day, cid, title, volume, top, first, last);
}

const meta = (db: DB, cid: string, outcomes: string[]) =>
  db
    .prepare(
      "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, 1)",
    )
    .run(cid, JSON.stringify({ conditionId: cid, outcomes }));

/** 11-14 … 11-20 每天一次读数,另一个市场把全站的最近一次快照撑到 11-20。 */
function world(): DB {
  const db = openDb(":memory:");
  const values = [
    100_000, 150_000, 160_000, 158_000, 200_000, 260_000, 300_000,
  ];
  values.forEach((v, i) => snap(db, shift("2026-11-14", i), CID, v));
  snap(db, LATEST, OTHER, 1);
  return db;
}

describe("buildOiHistory", () => {
  it("none:全站还没拍过,或这个市场一次读数都没有", () => {
    const empty = openDb(":memory:");
    expect(buildOiHistory(empty, CID, { nowSec: NOW })).toMatchObject({
      conditionId: CID,
      status: "none",
      latestSnapDay: null,
      stale: false,
      firstSnapDay: null,
      points: [],
      days: [],
      ranges: [],
    });
    const db = openDb(":memory:");
    snap(db, LATEST, OTHER, 1);
    expect(buildOiHistory(db, CID, { nowSec: NOW })).toMatchObject({
      status: "none",
      latestSnapDay: LATEST,
      firstSnapDay: null,
      ranges: [],
    });
  });

  it("ok:读数、逐日增减、三档汇总,终点是全站最近一次快照", () => {
    const db = world();
    const h = buildOiHistory(db, CID.toUpperCase().replace("0X", "0x"), {
      nowSec: NOW,
    });
    expect(h).toMatchObject({
      conditionId: CID,
      status: "ok",
      negRisk: false,
      latestSnapDay: LATEST,
      stale: false,
      firstSnapDay: "2026-11-14",
      lastSnapDay: "2026-11-20",
    });
    expect(h.points.map((p) => [p.day, p.value])).toEqual([
      ["2026-11-14", 100_000],
      ["2026-11-15", 150_000],
      ["2026-11-16", 160_000],
      ["2026-11-17", 158_000],
      ["2026-11-18", 200_000],
      ["2026-11-19", 260_000],
      ["2026-11-20", 300_000],
    ]);
    expect(h.points[0].readAt).toBe(t0("2026-11-14") + 900);
    expect(h.days.map((d) => [d.day, d.change, d.direction])).toEqual([
      ["2026-11-14", 50_000, "up"],
      ["2026-11-15", 10_000, "up"],
      ["2026-11-16", -2_000, "down"],
      ["2026-11-17", 42_000, "up"],
      ["2026-11-18", 60_000, "up"],
      ["2026-11-19", 40_000, "up"],
    ]);
    expect(h.days[0]).toMatchObject({
      oiStart: 100_000,
      oiEnd: 150_000,
      changePct: 0.5,
      windowHours: 24,
      windowOff: false,
    });
    expect(h.ranges.map((r) => [r.range, r.fromDay, r.toDay])).toEqual([
      [7, "2026-11-13", "2026-11-19"],
      [14, "2026-11-06", "2026-11-19"],
      [30, "2026-10-21", "2026-11-19"],
    ]);
    expect(h.ranges[0]).toMatchObject({
      firstSnapDay: "2026-11-14",
      lastSnapDay: "2026-11-20",
      change: 200_000,
      changePct: 2,
      measuredDays: 6,
      upDays: 5,
      downDays: 1,
      streak: 3,
      streakDir: "up",
      topDay: { day: "2026-11-18", change: 60_000 },
    });
    expect(h.ranges[0].topDay?.share).toBeCloseTo(60_000 / 202_000, 9);
  });

  it("成交:那天聚合过、这个市场没有行是 0;那天还没聚合是 null。读法只给二元盘", () => {
    const db = world();
    daily(db, "2026-11-18", CID, 80_000, "Yes", 0.4, 0.45);
    // 11-19 聚合过(有别的市场的行),这个市场没有 ≥$2k 的成交
    daily(db, "2026-11-19", OTHER, 5_000, "Yes", 0.5, 0.5);
    const h = buildOiHistory(db, CID, { nowSec: NOW });
    const by = new Map(h.days.map((d) => [d.day, d]));
    expect(by.get("2026-11-18")).toMatchObject({
      volumeUsd: 80_000,
      ratio: 0.75,
      reading: "new_money",
    });
    expect(by.get("2026-11-19")).toMatchObject({
      volumeUsd: 0,
      ratio: null,
      // 成交不到门槛,增减 ≥$10k:按方向记
      reading: "new_money",
    });
    expect(by.get("2026-11-17")).toMatchObject({
      volumeUsd: null,
      ratio: null,
      reading: null,
    });
    expect(h.title).toBe("Lakers vs Celtics");
  });

  it("价格折到第一个结果名那一边;成交最多的是另一边就按 1 − 价", () => {
    const db = world();
    meta(db, CID, ["Lakers", "Celtics"]);
    daily(db, "2026-11-18", CID, 80_000, "Lakers", 0.4, 0.45);
    daily(db, "2026-11-19", CID, 90_000, "Celtics", 0.55, 0.6);
    daily(db, "2026-11-17", CID, 20_000, "Draw", 0.3, 0.3); // 对不上两个结果名
    const h = buildOiHistory(db, CID, { nowSec: NOW });
    const by = new Map(h.days.map((d) => [d.day, d]));
    expect(h.outcome).toBe("Lakers");
    expect(by.get("2026-11-18")).toMatchObject({
      priceFirst: 0.4,
      priceLast: 0.45,
    });
    expect(by.get("2026-11-19")?.priceFirst).toBeCloseTo(0.45, 9);
    expect(by.get("2026-11-19")?.priceLast).toBeCloseTo(0.4, 9);
    expect(by.get("2026-11-17")).toMatchObject({
      priceFirst: null,
      priceLast: null,
    });
  });

  it("没缓存结果名:取最近一天成交最多的那边,另一边按 1 − 价", () => {
    const db = world();
    daily(db, "2026-11-18", CID, 80_000, "No", 0.6, 0.55);
    daily(db, "2026-11-19", CID, 90_000, "Yes", 0.42, 0.47);
    const h = buildOiHistory(db, CID, { nowSec: NOW });
    const by = new Map(h.days.map((d) => [d.day, d]));
    expect(h.outcome).toBe("Yes");
    expect(by.get("2026-11-19")).toMatchObject({
      priceFirst: 0.42,
      priceLast: 0.47,
    });
    expect(by.get("2026-11-18")?.priceFirst).toBeCloseTo(0.4, 9);
    expect(by.get("2026-11-18")?.priceLast).toBeCloseTo(0.45, 9);
  });

  it("负风险盘:照画,读法一律不给;标记取最近查到的那一行", () => {
    const db = openDb(":memory:");
    snap(db, "2026-11-18", CID, 1_000_000, null);
    snap(db, "2026-11-19", CID, 1_200_000, true);
    snap(db, "2026-11-20", CID, 1_300_000, null);
    daily(db, "2026-11-18", CID, 500_000, "Yes", 0.3, 0.35);
    const h = buildOiHistory(db, CID, { nowSec: NOW });
    expect(h.negRisk).toBe(true);
    expect(h.days.map((d) => d.reading)).toEqual([null, null]);
    expect(h.days[0]).toMatchObject({ change: 200_000, volumeUsd: 500_000 });
    // 还没查到标记:也不给
    const unk = openDb(":memory:");
    snap(unk, "2026-11-19", CID, 1_000_000, null);
    snap(unk, "2026-11-20", CID, 1_200_000, null);
    daily(unk, "2026-11-19", CID, 500_000, "Yes", 0.3, 0.35);
    const u = buildOiHistory(unk, CID, { nowSec: NOW });
    expect(u.negRisk).toBeNull();
    expect(u.days[0].reading).toBeNull();
  });

  it("读数时刻漂了:windowOff", () => {
    const db = openDb(":memory:");
    snap(db, "2026-11-19", CID, 100_000, false, 900);
    snap(db, "2026-11-20", CID, 120_000, false, 6 * 3600 + 900);
    const d = buildOiHistory(db, CID, { nowSec: NOW }).days[0];
    expect(d.windowHours).toBeCloseTo(30, 9);
    expect(d.windowOff).toBe(true);
  });

  it("只给近 30 天的读数;最早一次读数照实写(快照留 35 天)", () => {
    const db = openDb(":memory:");
    snap(db, shift(LATEST, -33), CID, 1);
    snap(db, shift(LATEST, -30), CID, 50_000);
    snap(db, shift(LATEST, -29), CID, 60_000);
    snap(db, LATEST, OTHER, 1);
    const h = buildOiHistory(db, CID, { nowSec: NOW });
    expect(h.firstSnapDay).toBe(shift(LATEST, -33));
    expect(h.lastSnapDay).toBe(shift(LATEST, -29));
    expect(h.points.map((p) => p.day)).toEqual([
      shift(LATEST, -30),
      shift(LATEST, -29),
    ]);
    // 7 天档一次读数都没有;掉出集合以后,最后一天没有增减,连涨是 0
    expect(h.ranges[0]).toMatchObject({
      range: 7,
      firstSnapDay: null,
      change: null,
      streak: 0,
    });
    expect(h.ranges[2]).toMatchObject({
      range: 30,
      change: 10_000,
      measuredDays: 1,
      streak: 0,
    });
  });

  it("stale:最近一次快照比预期旧(与脉搏榜同一个时刻)", () => {
    const db = world();
    // 11-21 02:00:今天的快照还没到时候
    expect(
      buildOiHistory(db, CID, { nowSec: t0("2026-11-21") + 2 * 3600 }).stale,
    ).toBe(false);
    // 11-21 05:00:该拍了还没拍
    expect(
      buildOiHistory(db, CID, { nowSec: t0("2026-11-21") + 5 * 3600 }).stale,
    ).toBe(true);
  });
});
