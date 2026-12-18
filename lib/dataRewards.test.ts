import { describe, expect, it } from "vitest";
import { DATA_REWARDS_KEEP_DAYS } from "./dataApiRules";
import { readDataRewards, readRewardHistory } from "./dataRewards";
import { openDb, type DB } from "./db";
import {
  REWARDS_DAY_KEEP_DAYS,
  REWARDS_RUN_KEY,
  REWARDS_STALE_AFTER_SEC,
  rewardDayOf,
} from "./rewards";

// 数据接口 · 流动性奖励（Z10）的读取层：列表的排序、品类回落和过期，历史的「没有读数」和 0 分开、只给过完的日子。

const NOW = 1_797_700_000;
const D = rewardDayOf(NOW);
const cid = (n: number): string => "0x" + n.toString(16).padStart(64, "0");

function addReward(
  db: DB,
  n: number,
  o: {
    rank: number;
    rate: number;
    maxSpread?: number;
    minSize?: number;
    competitiveness?: number | null;
    eventSlug?: string | null;
  },
): void {
  db.prepare(
    `INSERT INTO rewards_latest
       (condition_id, event_slug, market_slug, question, group_item_title, rate, max_spread, min_size,
        competitiveness, spread, volume_24h, token0, outcome0, price0, token1, outcome1, price1,
        market_end, rank, first_seen, seen_at)
     VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, 0.01, 52000, 't0', 'Yes', 0.42, 't1', 'No', 0.58, ?, ?, ?, ?)`,
  ).run(
    cid(n),
    o.eventSlug === undefined ? `ev-${n}` : o.eventSlug,
    `m-${n}`,
    `Will ${n}?`,
    o.rate,
    o.maxSpread ?? 4.5,
    o.minSize ?? 20,
    o.competitiveness === undefined ? 0.8 : o.competitiveness,
    NOW + 30 * 86_400,
    o.rank,
    NOW - 3 * 86_400,
    NOW - 300,
  );
}

function seed(): DB {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
    REWARDS_RUN_KEY,
    JSON.stringify({ startedAt: NOW - 320, lastOkAt: NOW - 300 }),
  );
  addReward(db, 1, { rank: 1, rate: 120.5, minSize: 50 });
  addReward(db, 2, { rank: 2, rate: 30, competitiveness: null });
  addReward(db, 3, { rank: 3, rate: 1.25, eventSlug: null });
  // 品类：先看事件的分类，没有再看行情快照。
  db.prepare(
    "INSERT INTO event_category (event_slug, category, fetched_at) VALUES ('ev-1', 'Politics', ?)",
  ).run(NOW);
  db.prepare(
    `INSERT INTO market_latest (condition_id, market_id, rank, seen_at, category)
     VALUES (?, 2, 2, ?, 'Sports')`,
  ).run(cid(2), NOW - 60);
  // 市场 1 的日行：5 天前开始记，3 天前那天没有行，今天（没过完）有一行。
  const day = db.prepare(
    "INSERT INTO rewards_day (condition_id, day, rate_c, max_spread_t, min_size) VALUES (?, ?, ?, ?, ?)",
  );
  day.run(cid(1), D - 5 * 86_400, 10_000, 45, 50);
  day.run(cid(1), D - 4 * 86_400, 11_000, 45, 50);
  day.run(cid(1), D - 2 * 86_400, 12_000, 35, 100);
  day.run(cid(1), D - 86_400, 12_050, 45, 50);
  day.run(cid(1), D, 99_900, 45, 50);
  return db;
}

describe("retention", () => {
  it("the data API cap matches what rewards_day keeps", () => {
    expect(DATA_REWARDS_KEEP_DAYS).toBe(REWARDS_DAY_KEEP_DAYS);
  });
});

describe("readDataRewards", () => {
  it("lists markets by daily rate with totals and the category fallback", () => {
    const db = seed();
    const out = readDataRewards(db, NOW, { limit: 100, minRatePerDay: 0 });
    expect(out).toMatchObject({
      readAt: NOW - 300,
      stale: false,
      markets: 3,
      totalRatePerDay: 151.75,
      minRatePerDay: 0,
      matched: 3,
    });
    expect(out.rows.map((r) => r.conditionId)).toEqual([
      cid(1),
      cid(2),
      cid(3),
    ]);
    expect(out.rows[0]).toEqual({
      conditionId: cid(1),
      rank: 1,
      question: "Will 1?",
      groupItemTitle: null,
      marketSlug: "m-1",
      eventSlug: "ev-1",
      category: "Politics",
      ratePerDay: 120.5,
      maxSpreadCents: 4.5,
      minSize: 50,
      competitiveness: 0.8,
      spread: 0.01,
      volume24h: 52_000,
      price: 0.42,
      outcome0: "Yes",
      outcome1: "No",
      marketEnd: NOW + 30 * 86_400,
      firstSeen: NOW - 3 * 86_400,
      seenAt: NOW - 300,
    });
    expect(out.rows[1]).toMatchObject({
      category: "Sports",
      competitiveness: null,
    });
    expect(out.rows[2]).toMatchObject({ category: null, eventSlug: null });
  });

  it("minRatePerDay narrows the rows and matched; limit only cuts the rows", () => {
    const db = seed();
    const out = readDataRewards(db, NOW, { limit: 1, minRatePerDay: 10 });
    expect(out.matched).toBe(2);
    expect(out.markets).toBe(3);
    expect(out.rows.map((r) => r.conditionId)).toEqual([cid(1)]);
  });

  it("goes stale after 100 minutes without a good read, and when never read", () => {
    const db = seed();
    expect(
      readDataRewards(db, NOW - 300 + REWARDS_STALE_AFTER_SEC + 1, {
        limit: 1,
        minRatePerDay: 0,
      }).stale,
    ).toBe(true);
    const empty = readDataRewards(openDb(":memory:"), NOW, {
      limit: 10,
      minRatePerDay: 0,
    });
    expect(empty).toEqual({
      readAt: null,
      stale: true,
      markets: 0,
      totalRatePerDay: 0,
      minRatePerDay: 0,
      matched: 0,
      rows: [],
    });
  });
});

describe("readRewardHistory", () => {
  it("one point a finished day from the first record; a day without a row is null", () => {
    const db = seed();
    const out = readRewardHistory(
      db,
      cid(1).toUpperCase().replace("0X", "0x"),
      {
        days: 7,
        nowSec: NOW,
      },
    );
    expect(out.conditionId).toBe(cid(1));
    expect(out.current).toEqual({
      question: "Will 1?",
      groupItemTitle: null,
      marketSlug: "m-1",
      eventSlug: "ev-1",
      rank: 1,
      ratePerDay: 120.5,
    });
    expect(out.window).toEqual({ from: D - 7 * 86_400, to: D });
    expect(out.recordedSince).toBe(D - 5 * 86_400);
    expect(out.points.map((p) => p.ratePerDay)).toEqual([
      100,
      110,
      null,
      120,
      120.5,
    ]);
    expect(out.points[0]).toEqual({
      ts: D - 5 * 86_400,
      day: new Date((D - 5 * 86_400) * 1000).toISOString().slice(0, 10),
      ratePerDay: 100,
      maxSpreadCents: 4.5,
      minSize: 50,
    });
    expect(out.points[2]).toMatchObject({
      maxSpreadCents: null,
      minSize: null,
    });
    expect(out.points[3]).toMatchObject({ maxSpreadCents: 3.5, minSize: 100 });
  });

  it("a shorter window starts later; days before the first record have no point", () => {
    const db = seed();
    const out = readRewardHistory(db, cid(1), { days: 3, nowSec: NOW });
    expect(out.points.map((p) => p.ts)).toEqual([
      D - 3 * 86_400,
      D - 2 * 86_400,
      D - 86_400,
    ]);
    expect(out.points[0].ratePerDay).toBeNull();
  });

  it("never recorded: no window and no points; current shows whether it pays now", () => {
    const db = seed();
    expect(readRewardHistory(db, cid(9), { days: 7, nowSec: NOW })).toEqual({
      conditionId: cid(9),
      current: null,
      window: null,
      recordedSince: null,
      points: [],
    });
    const listed = readRewardHistory(db, cid(2), { days: 7, nowSec: NOW });
    expect(listed.current).toMatchObject({ rank: 2, ratePerDay: 30 });
    expect(listed.points).toEqual([]);
  });
});
