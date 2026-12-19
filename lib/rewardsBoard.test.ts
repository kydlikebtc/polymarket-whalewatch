import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { REWARDS_RUN_KEY, REWARDS_STALE_AFTER_SEC } from "./rewards";
import { REWARDS_BOOK_FRESH_SEC, REWARDS_CHECK_KEY } from "./rewardsBooks";
import {
  parseRewardsMin,
  readMarketRewardCard,
  readRewardsBoard,
} from "./rewardsBoard";
import { estimateReward } from "./rewardsEstimate";

const T0 = Date.UTC(2026, 11, 18, 18, 0, 0) / 1000;
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

interface Seed {
  rate: number;
  comp?: number | null;
  event?: string | null;
  book?: { at: number; mid: number | null; q: number | null } | null;
  rank?: number;
}

function seed(rows: Seed[]): DB {
  const db = openDb(":memory:");
  const ins = db.prepare(
    `INSERT INTO rewards_latest (condition_id, event_slug, question, group_item_title, rate, max_spread,
       min_size, competitiveness, spread, volume_24h, token0, outcome0, price0, token1, outcome1, price1,
       reward_start, market_end, rank, first_seen, seen_at, missed, book_at, book_mid, book_q)
     VALUES (?, ?, ?, NULL, ?, 3, 20, ?, 0.01, 5000, ?, 'Yes', 0.5, ?, 'No', 0.5, '2026-12-01',
       ?, ?, ?, ?, 0, ?, ?, ?)`,
  );
  rows.forEach((r, i) => {
    const n = i + 1;
    ins.run(
      cid(n),
      r.event === undefined ? `event-${n}` : r.event,
      `Market ${n}?`,
      r.rate,
      r.comp === undefined ? 10 : r.comp,
      `${n}01`,
      `${n}02`,
      T0 + 86_400,
      r.rank ?? n,
      T0 - 3600,
      T0 - 60,
      r.book?.at ?? null,
      r.book?.mid ?? null,
      r.book?.q ?? null,
    );
  });
  return db;
}

const setConfig = (db: DB, key: string, value: unknown) =>
  db
    .prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)")
    .run(key, JSON.stringify(value));

const runAt = (db: DB, at: number) =>
  setConfig(db, REWARDS_RUN_KEY, {
    startedAt: at,
    ms: 2000,
    pages: 15,
    raw: 7300,
    kept: 7222,
    complete: true,
    lastOkAt: at,
    lastCompleteAt: at,
  });

const checkAt = (db: DB, at: number, passed: boolean, rho = 0.95) =>
  setConfig(db, REWARDS_CHECK_KEY, {
    at,
    ms: 900,
    asked: 200,
    read: 200,
    scored: 198,
    noMid: 2,
    failed: 0,
    error: null,
    top: 100,
    n: 98,
    rho,
    passed,
    catAsked: 0,
    catLearned: 0,
  });

const fresh = { at: T0 - 120, mid: 0.5, q: 1000 };

describe("parseRewardsMin", () => {
  it("只认那几档", () => {
    expect(parseRewardsMin("50")).toBe(50);
    expect(parseRewardsMin(1)).toBe(1);
    expect(parseRewardsMin("7")).toBeNull();
    expect(parseRewardsMin(null)).toBeNull();
    expect(parseRewardsMin("")).toBeNull();
  });
});

describe("readRewardsBoard", () => {
  it("按每日奖励从高到低列出 ≥ 门槛的市场；合计按全部算", () => {
    const db = seed([
      { rate: 500, comp: 0 },
      { rate: 120 },
      { rate: 40, comp: 0 },
      { rate: 9 },
      { rate: 2 },
    ]);
    runAt(db, T0 - 300);
    const b = readRewardsBoard(db, T0);
    expect(b.min).toBe(10);
    expect(b.rows.map((r) => r.rate)).toEqual([500, 120, 40]);
    expect(b.matched).toBe(3);
    expect(b.markets).toBe(5);
    expect(b.totalRate).toBe(671);
    expect(b.big).toBe(2);
    expect(b.bigRate).toBe(620);
    expect(b.zeroComp).toBe(2);
    expect(b.zeroCompRate).toBe(540);
    expect(b.readAt).toBe(T0 - 300);
    expect(b.stale).toBe(false);
    expect(readRewardsBoard(db, T0, { min: 1 }).rows).toHaveLength(5);
    expect(readRewardsBoard(db, T0, { min: 100 }).rows).toHaveLength(2);
  });

  it("品类先看事件的分类缓存，没有再看行情快照；持仓奖励来自行情快照", () => {
    const db = seed([
      { rate: 50, event: "ev-a" },
      { rate: 40, event: "ev-b" },
      { rate: 30, event: null },
    ]);
    db.prepare(
      "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, ?, ?)",
    ).run("ev-a", "Politics", "", T0);
    db.prepare(
      "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, ?, ?)",
    ).run("ev-b", "", "", T0);
    const ml = db.prepare(
      "INSERT INTO market_latest (condition_id, rank, seen_at, category, holding_rewards) VALUES (?, ?, ?, ?, ?)",
    );
    ml.run(cid(1), 1, T0, "Sports", 1);
    ml.run(cid(2), 2, T0, "Crypto", 0);
    const rows = readRewardsBoard(db, T0).rows;
    expect(rows.map((r) => r.category)).toEqual(["Politics", "Crypto", null]);
    expect(rows.map((r) => r.holding)).toEqual([true, false, false]);
  });

  it("没读到过、或最近一次读到太旧：stale", () => {
    const db = seed([{ rate: 50 }]);
    expect(readRewardsBoard(db, T0).stale).toBe(true);
    expect(readRewardsBoard(db, T0).readAt).toBeNull();
    runAt(db, T0 - REWARDS_STALE_AFTER_SEC - 1);
    expect(readRewardsBoard(db, T0).stale).toBe(true);
  });

  it("门槛开着、盘口读数新鲜才有估算；数和 estimateReward 一致", () => {
    const db = seed([
      { rate: 300, book: fresh },
      { rate: 200, book: { ...fresh, at: T0 - REWARDS_BOOK_FRESH_SEC - 1 } },
      { rate: 100, book: { at: T0 - 120, mid: null, q: null } },
      { rate: 50, book: null },
    ]);
    runAt(db, T0 - 300);
    checkAt(db, T0 - 120, true);
    const b = readRewardsBoard(db, T0);
    expect(b.estimate).toBe(true);
    expect(b.check).toEqual({
      at: T0 - 120,
      top: 100,
      n: 98,
      rho: 0.95,
      passed: true,
    });
    const want = estimateReward({
      rate: 300,
      mid: 0.5,
      maxSpread: 3,
      minSize: 20,
      bookQ: 1000,
    })!;
    expect(b.rows[0].est).toEqual({
      daily: Math.round(want.daily * 100) / 100,
      apr: Math.round(want.apr * 10_000) / 10_000,
      oneSided: false,
      share: Math.round(want.share * 10_000) / 10_000,
      bookAt: T0 - 120,
    });
    expect(b.rows.slice(1).map((r) => r.est)).toEqual([null, null, null]);
  });

  it("门槛没过、或这一轮太旧：一行估算都不给", () => {
    const db = seed([{ rate: 300, book: fresh }]);
    checkAt(db, T0 - 120, false, 0.41);
    let b = readRewardsBoard(db, T0);
    expect(b.estimate).toBe(false);
    expect(b.check?.rho).toBe(0.41);
    expect(b.rows[0].est).toBeNull();
    checkAt(db, T0 - REWARDS_STALE_AFTER_SEC - 1, true);
    b = readRewardsBoard(db, T0);
    expect(b.estimate).toBe(false);
    expect(b.rows[0].est).toBeNull();
  });
});

describe("readMarketRewardCard", () => {
  it("没有奖励的市场是 null；大小写不敏感", () => {
    const db = seed([{ rate: 50 }]);
    expect(readMarketRewardCard(db, cid(9), T0)).toBeNull();
    expect(
      readMarketRewardCard(db, cid(1).toUpperCase().replace("0X", "0x"), T0)
        ?.rate,
    ).toBe(50);
  });

  it("名次、总数、开始日；估算 shown / unread / closed", () => {
    const db = seed([
      { rate: 300, book: fresh },
      { rate: 200, book: null },
    ]);
    runAt(db, T0 - 300);
    checkAt(db, T0 - 120, true);
    const a = readMarketRewardCard(db, cid(1), T0)!;
    expect(a.rank).toBe(1);
    expect(a.markets).toBe(2);
    expect(a.rewardStart).toBe("2026-12-01");
    expect(a.estimateState).toBe("shown");
    expect(a.est?.daily).toBeGreaterThan(0);
    const b = readMarketRewardCard(db, cid(2), T0)!;
    expect(b.estimateState).toBe("unread");
    expect(b.est).toBeNull();
    checkAt(db, T0 - 120, false, 0.3);
    const c = readMarketRewardCard(db, cid(1), T0)!;
    expect(c.estimateState).toBe("closed");
    expect(c.est).toBeNull();
    expect(c.check?.rho).toBe(0.3);
  });
});
