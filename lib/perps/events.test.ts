import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import type { PerpsPosition, PerpsTicker } from "./client";
import {
  clearOfEdge,
  detectPerpsEvents,
  diffRounds,
  type NetPosition,
  type RoundSide,
} from "./events";
import { prunePerps, writePositionsRound, writeTickers } from "./store";

// 永续开平仓事件（T29）：五种事件、边界规则、读失败不出事件。

const R1 = 1_797_465_600;
const R2 = R1 + 300;

const side = (
  entries: [string, number, number][],
  opts: Partial<Omit<RoundSide, "positions">> = {},
): RoundSide => ({
  positions: new Map<string, NetPosition>(
    entries.map(([a, size, notional]) => [a, { size, notional }]),
  ),
  total: opts.total === undefined ? entries.length : opts.total,
  rows: opts.rows ?? entries.length,
  lastNotional: opts.lastNotional ?? 0,
});

describe("diffRounds", () => {
  it("recognises open, add, reduce, close and flip", () => {
    const prev = side([
      ["0xadd", 10, 100_000],
      ["0xred", 10, 100_000],
      ["0xclose", 5, 50_000],
      ["0xflip", 4, 40_000],
      ["0xsame", 10, 100_000],
    ]);
    const cur = side([
      ["0xadd", 11, 110_000],
      ["0xred", -0 + 9, 90_000],
      ["0xopen", -3, 30_000],
      ["0xflip", -6, 60_000],
      ["0xsame", 10.5, 105_000],
    ]);
    const ev = diffRounds(prev, cur);
    expect(ev.map((e) => [e.account, e.type, e.side])).toEqual([
      ["0xadd", "add", "long"],
      ["0xclose", "close", "long"],
      ["0xflip", "flip", "short"],
      ["0xopen", "open", "short"],
      ["0xred", "reduce", "long"],
    ]);
    // 反手只有一条：不再另出平仓和开仓。
    expect(ev.filter((e) => e.account === "0xflip")).toHaveLength(1);
    const close = ev.find((e) => e.type === "close")!;
    expect(close).toMatchObject({
      sizeBefore: 5,
      sizeAfter: 0,
      notional: 50_000,
    });
  });

  it("needs a 10% change for add and reduce", () => {
    const prev = side([
      ["a", 100, 1],
      ["b", -100, 1],
    ]);
    const cur = side([
      ["a", 109.9, 1],
      ["b", -89.9, 1],
    ]);
    expect(diffRounds(prev, cur).map((e) => [e.account, e.type])).toEqual([
      ["b", "reduce"],
    ]);
  });

  it("counts every open and close when the board was read in full", () => {
    const prev = side([["small", 1, 10]]);
    const cur = side([["tiny", 1, 5]]);
    expect(
      diffRounds(prev, cur)
        .map((e) => e.type)
        .sort(),
    ).toEqual(["close", "open"]);
  });

  it("near the top-1,000 edge, opens and closes need $50k and twice the last name", () => {
    // 上游报 5,000 仓、只存了 1,000 行：榜没读全，最后一名 $30k。
    const trunc = { total: 5000, rows: 1000, lastNotional: 30_000 };
    const prev = side(
      [
        ["gone-small", 1, 59_000], // < 2 × 30k：可能只是掉出榜
        ["gone-big", 1, 61_000],
      ],
      trunc,
    );
    const cur = side(
      [
        ["new-small", 1, 45_000], // < $50k
        ["new-big", -1, 70_000],
        ["new-mid", 1, 55_000], // ≥ 50k 但 < 2 × 30k
      ],
      trunc,
    );
    expect(diffRounds(prev, cur).map((e) => [e.account, e.type])).toEqual([
      ["gone-big", "close"],
      ["new-big", "open"],
    ]);
  });

  it("checks an open against the previous round's edge and a close against this round's", () => {
    const full = { total: 10, rows: 10, lastNotional: 1 };
    const cut = { total: 5000, rows: 1000, lastNotional: 100_000 };
    // 上一轮读全、这一轮没读全：开仓全认，平仓要过这一轮的边界。
    const ev = diffRounds(
      side([["c", 1, 150_000]], full),
      side([["o", 1, 1_000]], cut),
    );
    expect(ev.map((e) => [e.account, e.type])).toEqual([["o", "open"]]);
    expect(clearOfEdge(200_000, { ...side([]), ...cut })).toBe(true);
    // 上游没报总数：按没读全处理。
    expect(
      clearOfEdge(10_000, side([], { total: null, lastNotional: 0 })),
    ).toBe(false);
  });
});

const tick = (id: number, symbol: string, mark: number): PerpsTicker => ({
  instrumentId: id,
  symbol,
  indexPrice: mark,
  markPrice: mark,
  lastPrice: mark,
  midPrice: mark,
  openInterest: null,
  openInterestUsd: null,
  longCount: null,
  shortCount: null,
  fundingRate: null,
  nextFundingSec: null,
  atSec: R1,
});
const pos = (
  account: string,
  sideName: "long" | "short",
  size: number,
  notional: number,
): PerpsPosition => ({
  rank: null,
  account,
  side: sideName,
  size,
  entryPrice: 100,
  notional,
  unrealizedPnl: 0,
  leverage: 5,
});

describe("detectPerpsEvents", () => {
  function db2() {
    const db = openDb(":memory:");
    writeTickers(db, [tick(1, "BTC-USD", 100), tick(2, "ETH-USD", 10)], R1);
    return db;
  }
  const events = (db: ReturnType<typeof openDb>) =>
    db
      .prepare(
        "SELECT round, symbol, account, type, side, size_before, size_after, notional, price FROM perps_events ORDER BY symbol, account",
      )
      .all();

  it("runs two constructed rounds into the expected events", () => {
    const db = db2();
    writePositionsRound(db, R1, [
      {
        instrumentId: 1,
        total: 3,
        rows: [
          pos("0xa", "long", 10, 1000),
          pos("0xb", "short", 5, 500),
          pos("0xc", "long", 2, 200),
        ],
      },
      { instrumentId: 2, total: 1, rows: [pos("0xa", "long", 1, 10)] },
    ]);
    expect(detectPerpsEvents(db, R1).prevRound).toBeNull();
    writePositionsRound(db, R2, [
      {
        instrumentId: 1,
        total: 3,
        rows: [
          pos("0xa", "long", 12, 1200),
          pos("0xb", "long", 5, 500),
          pos("0xd", "short", 1, 100),
        ],
      },
      { instrumentId: 2, total: 1, rows: [pos("0xa", "long", 1, 10)] },
    ]);
    const r = detectPerpsEvents(db, R2);
    expect(r).toMatchObject({
      prevRound: R1,
      compared: 2,
      skipped: 0,
      events: 4,
    });
    expect(events(db)).toEqual([
      {
        round: R2,
        symbol: "BTC-USD",
        account: "0xa",
        type: "add",
        side: "long",
        size_before: 10,
        size_after: 12,
        notional: 1200,
        price: 100,
      },
      {
        round: R2,
        symbol: "BTC-USD",
        account: "0xb",
        type: "flip",
        side: "long",
        size_before: -5,
        size_after: 5,
        notional: 500,
        price: 100,
      },
      {
        round: R2,
        symbol: "BTC-USD",
        account: "0xc",
        type: "close",
        side: "long",
        size_before: 2,
        size_after: 0,
        notional: 200,
        price: 100,
      },
      {
        round: R2,
        symbol: "BTC-USD",
        account: "0xd",
        type: "open",
        side: "short",
        size_before: 0,
        size_after: -1,
        notional: 100,
        price: 100,
      },
    ]);
    // 同一轮重跑不重复。
    expect(detectPerpsEvents(db, R2).events).toBe(0);
    expect(events(db)).toHaveLength(4);
  });

  it("a failed read in either round gives no events for that instrument", () => {
    const db = db2();
    writePositionsRound(db, R1, [
      { instrumentId: 1, total: 1, rows: [pos("0xa", "long", 10, 1000)] },
      { instrumentId: 2, total: 1, rows: [pos("0xe", "long", 1, 10)] },
    ]);
    // 这一轮 BTC 读失败：它的行都没写，不能当成 0xa 平仓。
    writePositionsRound(
      db,
      R2,
      [{ instrumentId: 2, total: 1, rows: [pos("0xe", "long", 2, 20)] }],
      [1],
    );
    const r = detectPerpsEvents(db, R2);
    expect(r).toMatchObject({ compared: 1, skipped: 1, events: 1 });
    expect(events(db)).toEqual([
      expect.objectContaining({
        symbol: "ETH-USD",
        account: "0xe",
        type: "add",
      }),
    ]);
  });

  it("keeps two rounds of read records and prunes events after 90 days", () => {
    const db = db2();
    for (const r of [R1, R2, R2 + 300])
      writePositionsRound(db, r, [{ instrumentId: 1, total: 0, rows: [] }]);
    expect(
      (
        db
          .prepare(
            "SELECT DISTINCT round FROM perps_position_reads ORDER BY round",
          )
          .all() as { round: number }[]
      ).map((x) => x.round),
    ).toEqual([R2, R2 + 300]);
    db.prepare(
      "INSERT INTO perps_events (round, ts, instrument_id, symbol, account, type, side) VALUES (?, ?, 1, 'BTC-USD', '0x', 'open', 'long')",
    ).run(R1, R1);
    expect(prunePerps(db, R1 + 91 * 86_400).events).toBe(1);
  });
});
