import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
import { readSumRows, readYieldBoard } from "./yieldBoard";
import { DAY_SEC, NEG_SUM_FRESH_SEC, TAIL_BOOK_FRESH_SEC } from "./yieldRules";
import { YIELD_RUN_KEY, YIELD_STALE_AFTER_SEC } from "./yieldSweep";

const NOW = Date.UTC(2026, 10, 11, 9, 10, 0) / 1000;
const cid = (n: number): string => `0x${n.toString(16).padStart(64, "0")}`;

interface Seed {
  n: number;
  price: number;
  price1?: number;
  bid?: number | null;
  ask?: number | null;
  endTs?: number;
  seenAt?: number;
  negRisk?: boolean;
  umaStatus?: string | null;
  category?: string | null;
  vol24?: number;
  /** 持仓奖励:undefined / null = 行里看不出来。 */
  holding?: boolean | null;
  accepting?: boolean;
  book?: {
    at: number;
    side: number;
    ask: number | null;
    askUsd: number | null;
    depthUsd: number | null;
  };
}

function seed(db: DB, rows: Seed[]): void {
  const ins = db.prepare(
    `INSERT INTO market_latest
       (condition_id, rank, seen_at, title, event_slug, event_title, category, subcategory,
        outcome0, outcome1, price, price1, bid, ask, end_ts, neg_risk, vol24, liq, uma_status,
        book_at, book_side, book_ask, book_ask_usd, book_depth_usd, holding_rewards, accepting)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Yes', 'No', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const r of rows) {
    ins.run(
      cid(r.n),
      r.n,
      r.seenAt ?? NOW - 60,
      `Market ${r.n}?`,
      `event-${r.n}`,
      `Event ${r.n}`,
      r.category === undefined ? "Politics" : r.category,
      null,
      r.price,
      r.price1 ?? 1 - r.price,
      r.bid ?? null,
      r.ask ?? null,
      r.endTs ?? NOW + 10 * DAY_SEC,
      r.negRisk ? 1 : 0,
      r.vol24 ?? 1000.4,
      5000.6,
      r.umaStatus ?? null,
      r.book?.at ?? null,
      r.book?.side ?? null,
      r.book?.ask ?? null,
      r.book?.askUsd ?? null,
      r.book?.depthUsd ?? null,
      r.holding == null ? null : r.holding ? 1 : 0,
      r.accepting === false ? 0 : 1,
    );
  }
  db.prepare(
    `INSERT INTO series_sweep (ts, started_at, ms, pages, listed, stored, complete, error)
     VALUES (?, ?, 1000, 10, 1000, 990, 1, NULL)`,
  ).run(NOW - 300, NOW - 290);
}

describe("readYieldBoard:尾盘表", () => {
  it("领先一边到了 90¢ 的市场按年化从高到低;领先的是第二个结果时写它的名字", () => {
    const db = openDb(":memory:");
    seed(db, [
      { n: 1, price: 0.95, bid: 0.94, ask: 0.96 },
      { n: 2, price: 0.04, bid: 0.03, ask: 0.05, endTs: NOW + 2 * DAY_SEC },
      { n: 3, price: 0.5, bid: 0.49, ask: 0.51 },
    ]);
    const b = readYieldBoard(db, NOW);
    expect(b).toMatchObject({
      nowSec: NOW,
      asOf: NOW - 60,
      stale: false,
      partial: false,
      tailNoQuote: 0,
      sums: [],
      passAt: null,
      passStale: false,
    });
    expect(
      b.tail.map((r) => [r.conditionId, r.side, r.outcome, r.entry]),
    ).toEqual([
      [cid(2), 1, "No", 0.97],
      [cid(1), 0, "Yes", 0.96],
    ]);
    expect(b.tail[1]).toMatchObject({
      title: "Market 1?",
      eventSlug: "event-1",
      category: "Politics",
      endTs: NOW + 10 * DAY_SEC,
      negRisk: false,
      vol24: 1000,
      liq: 5001,
      settle: null,
      book: null,
    });
    db.close();
  });

  it("没有能用的卖一的尾盘市场不列,只数个数;收益率不是正的不列", () => {
    const db = openDb(":memory:");
    seed(db, [
      { n: 1, price: 0.95, bid: 0.94, ask: null },
      { n: 2, price: 0.99, bid: 0.98, ask: 1 },
      { n: 3, price: 0.95, bid: 0.94, ask: 0.96 },
    ]);
    const b = readYieldBoard(db, NOW);
    expect(b.tail.map((r) => r.conditionId)).toEqual([cid(3)]);
    expect(b.tailNoQuote).toBe(2);
    db.close();
  });

  it("盘口:30 分钟以内读的、读的又是现在领先那一边的才给", () => {
    const db = openDb(":memory:");
    const book = (at: number, side: number) => ({
      at,
      side,
      ask: 0.97,
      askUsd: 1200,
      depthUsd: 5400,
    });
    seed(db, [
      { n: 1, price: 0.95, ask: 0.96, book: book(NOW - 300, 0) },
      {
        n: 2,
        price: 0.95,
        ask: 0.96,
        book: book(NOW - TAIL_BOOK_FRESH_SEC - 1, 0),
      },
      { n: 3, price: 0.95, ask: 0.96, book: book(NOW - 300, 1) },
    ]);
    const books = Object.fromEntries(
      readYieldBoard(db, NOW).tail.map((r) => [r.conditionId, r.book]),
    );
    expect(books[cid(1)]).toEqual({
      at: NOW - 300,
      ask: 0.97,
      askUsd: 1200,
      depthUsd: 5400,
    });
    expect(books[cid(2)]).toBeNull();
    expect(books[cid(3)]).toBeNull();
    db.close();
  });

  it("结算进度和日历同一套:本站查的优先(带那份提议),没有看 gamma 的状态", () => {
    const db = openDb(":memory:");
    seed(db, [
      { n: 1, price: 0.95, ask: 0.96, umaStatus: "proposed" },
      { n: 2, price: 0.95, ask: 0.96, umaStatus: "proposed" },
      { n: 3, price: 0.95, ask: 0.96, umaStatus: "disputed" },
    ]);
    db.prepare(
      `INSERT INTO settlement_watch (condition_id, phase, status, verdict, contested, extended_review,
         expected_at, updated_at, resolved_at, was_arbitrated, phase_since, checked_at, next_check_at)
       VALUES (?, 'proposed', 'proposed', '0', 0, 0, NULL, NULL, NULL, NULL, ?, ?, NULL)`,
    ).run(cid(1), NOW - 3600, NOW - 120);
    const settle = Object.fromEntries(
      readYieldBoard(db, NOW).tail.map((r) => [r.conditionId, r.settle]),
    );
    expect(settle[cid(1)]).toEqual({
      phase: "proposed",
      verdict: 0,
      source: "resolutions",
    });
    expect(settle[cid(2)]).toEqual({
      phase: "proposed",
      verdict: null,
      source: "gamma",
    });
    expect(settle[cid(3)]).toEqual({
      phase: "challenged",
      verdict: null,
      source: "gamma",
    });
    db.close();
  });

  it("快照停了:照给最后一轮的市场,标旧;上一轮之前就掉出去的不给", () => {
    const db = openDb(":memory:");
    seed(db, [
      { n: 1, price: 0.95, ask: 0.96, seenAt: NOW - 3 * 3600 },
      {
        n: 2,
        price: 0.95,
        ask: 0.96,
        seenAt: NOW - 3 * 3600 - LATEST_FRESH_SEC - 1,
      },
    ]);
    const b = readYieldBoard(db, NOW);
    expect(b.stale).toBe(true);
    expect(b.tail.map((r) => r.conditionId)).toEqual([cid(1)]);
    db.close();
  });

  it("那条循环:最近一次跑成的时刻;超过 40 分钟没再跑成标停了", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      YIELD_RUN_KEY,
      JSON.stringify({ startedAt: NOW - 60, lastOkAt: NOW - 60 }),
    );
    expect(readYieldBoard(db, NOW)).toMatchObject({
      asOf: null,
      passAt: NOW - 60,
      passStale: false,
      tail: [],
    });
    expect(
      readYieldBoard(db, NOW - 60 + YIELD_STALE_AFTER_SEC + 1).passStale,
    ).toBe(true);
    db.close();
  });
});

describe("readYieldBoard:持仓奖励", () => {
  it("开了奖励的在收单市场按 24h 成交从大到小;两边各算奖励年化和回本天数", () => {
    const db = openDb(":memory:");
    seed(db, [
      { n: 1, price: 0.3, bid: 0.29, ask: 0.31, holding: true, vol24: 500 },
      { n: 2, price: 0.6, bid: 0.59, ask: 0.61, holding: true, vol24: 9000 },
      { n: 3, price: 0.5, bid: 0.49, ask: 0.51, holding: false },
      { n: 4, price: 0.5, bid: 0.49, ask: 0.51 },
      { n: 5, price: 0.5, holding: true, accepting: false },
      { n: 6, price: 0.5, holding: true, bid: null, ask: 0.52, vol24: 100 },
    ]);
    const b = readYieldBoard(db, NOW);
    expect(b.rewardKnown).toBe(true);
    expect(b.rewardRate).toEqual({ rate: 0.05, since: "2026-12-09" });
    expect(b.rewards.map((r) => r.conditionId)).toEqual([
      cid(2),
      cid(1),
      cid(6),
    ]);
    const [yes, no] = b.rewards[1].sides;
    // Yes:按 31¢ 买、29¢ 卖,中间价 30¢;No:按 71¢ 买、69¢ 卖,中间价 70¢。不收费。
    expect(yes).toMatchObject({ mid: 0.3, buy: 0.31, sell: 0.29, fees: 0 });
    expect(yes!.apr).toBeCloseTo((0.05 * 0.3) / 0.31, 9);
    expect(yes!.payback).toBeCloseTo(0.02 / ((0.05 * 0.3) / 365), 6);
    expect(no).toMatchObject({ mid: 0.7, buy: 0.71, sell: 0.69, fees: 0 });
    expect(no!.payback).toBeCloseTo(0.02 / ((0.05 * 0.7) / 365), 6);
    // 缺买一:两边都算不出。
    expect(b.rewards[2].sides).toEqual([null, null]);
    db.close();
  });

  it("尾盘表的行带奖励年化:开了的按领先价 ÷ 买进价;没开、看不出来是 null", () => {
    const db = openDb(":memory:");
    seed(db, [
      { n: 1, price: 0.95, bid: 0.94, ask: 0.96, holding: true },
      { n: 2, price: 0.95, bid: 0.94, ask: 0.96, holding: false },
      { n: 3, price: 0.95, bid: 0.94, ask: 0.96 },
    ]);
    const b = readYieldBoard(db, NOW);
    const by = new Map(b.tail.map((r) => [r.conditionId, r]));
    expect(by.get(cid(1))!.holdingRewards).toBe(true);
    expect(by.get(cid(1))!.reward).toBeCloseTo((0.05 * 0.95) / 0.96, 9);
    expect(by.get(cid(2))).toMatchObject({
      holdingRewards: false,
      reward: null,
    });
    expect(by.get(cid(3))).toMatchObject({
      holdingRewards: null,
      reward: null,
    });
    db.close();
  });

  it("最近一轮快照没有一行看得出开没开:rewardKnown 是 false", () => {
    const db = openDb(":memory:");
    seed(db, [
      { n: 1, price: 0.5, bid: 0.49, ask: 0.51 },
      { n: 2, price: 0.5, holding: true, seenAt: NOW - 3 * 3600 },
    ]);
    const b = readYieldBoard(db, NOW);
    expect(b.rewardKnown).toBe(false);
    expect(b.rewards).toEqual([]);
    db.close();
  });
});

describe("readSumRows", () => {
  const ins = (
    db: DB,
    slug: string,
    over: Record<string, unknown> = {},
  ): void => {
    const row = {
      grp: "0xg",
      read_at: NOW - 120,
      title: `Event ${slug}`,
      augmented: 0,
      markets: 3,
      quoted: 3,
      inactive: 0,
      mid: 1,
      ask: 1.01,
      bid: 0.99,
      fee_ask: 0,
      fee_bid: 0,
      lead_label: "A",
      lead_price: 0.6,
      vol24: 1000,
      oi: 5000,
      end_ts: NOW + 30 * DAY_SEC,
      ...over,
    };
    db.prepare(
      `INSERT INTO neg_risk_sum (event_slug, grp, read_at, title, augmented, markets, quoted, inactive,
         mid, ask, bid, fee_ask, fee_bid, lead_label, lead_price, vol24, oi, end_ts)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      slug,
      row.grp,
      row.read_at,
      row.title,
      row.augmented,
      row.markets,
      row.quoted,
      row.inactive,
      row.mid,
      row.ask,
      row.bid,
      row.fee_ask,
      row.fee_bid,
      row.lead_label,
      row.lead_price,
      row.vol24,
      row.oi,
      row.end_ts,
    );
  };

  it("按扣费后的偏离从大到小;算不出的排后面;30 分钟以前读的不给;品类按事件现查", () => {
    const db = openDb(":memory:");
    ins(db, "cheap", { ask: 0.97, fee_ask: 0.004 });
    ins(db, "rich", { bid: 1.02, fee_bid: 0.003 });
    ins(db, "flat");
    ins(db, "unknown", { ask: null, fee_ask: null, bid: 0.5, fee_bid: null });
    ins(db, "old", { read_at: NOW - NEG_SUM_FRESH_SEC - 1, ask: 0.5 });
    db.prepare(
      "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, ?, ?)",
    ).run("cheap", "Sports", "NBA", NOW);
    const rows = readSumRows(db, NOW);
    expect(rows.map((r) => r.eventSlug)).toEqual([
      "cheap",
      "rich",
      "flat",
      "unknown",
    ]);
    expect(rows[0]).toMatchObject({
      eventSlug: "cheap",
      grp: "0xg",
      title: "Event cheap",
      category: "Sports",
      subcategory: "NBA",
      augmented: false,
      lead: { label: "A", price: 0.6 },
      readAt: NOW - 120,
    });
    expect(rows[1].category).toBeNull();
    db.close();
  });
});
