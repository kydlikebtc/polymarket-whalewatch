import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import type { PerpsPosition, PerpsTicker } from "./client";
import { detectPerpsEvents } from "./events";
import {
  writeInstrumentInfo,
  writePositionsRound,
  writeTickers,
} from "./store";
import {
  parsePerpsWhalesFilter,
  PERPS_EVENTS_WINDOW_SEC,
  perpsWhalesKey,
  readPerpsWhales,
} from "./whales";

// 永续大户仓位榜和事件的读层（T29）。

const R1 = 1_797_465_600;
const R2 = R1 + 300;
const NOW = R2 + 60;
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
  side: "long" | "short",
  notional: number,
  leverage: number | null,
): PerpsPosition => ({
  rank: 1,
  account,
  side,
  size: notional / 100,
  entryPrice: 99,
  notional,
  unrealizedPnl: 5,
  leverage,
});

function seeded() {
  const db = openDb(":memory:");
  writeTickers(
    db,
    [tick(1, "BTC-USD", 100), tick(2, "ETH-USD", 10), tick(3, "OLD-USD", 1)],
    R1,
  );
  writeInstrumentInfo(
    db,
    [1, 2, 3].map((id) => ({
      instrumentId: id,
      symbol: ["BTC-USD", "ETH-USD", "OLD-USD"][id - 1],
      category: "crypto",
      displaySymbol: ["BTC", "ETH", "OLD"][id - 1],
      baseAsset: null,
      maxLeverage: 50,
      riskTiers: [],
      fundingIntervalSec: 3600,
      isolatedOnly: false,
      closeOnly: false,
      settled: id === 3,
    })),
    R1,
  );
  writePositionsRound(db, R1, [
    { instrumentId: 1, total: 1, rows: [pos("0xa", "long", 1_000, 10)] },
    { instrumentId: 2, total: 1, rows: [pos("0xb", "short", 500, 3)] },
  ]);
  writePositionsRound(
    db,
    R2,
    [
      {
        instrumentId: 1,
        total: 2,
        rows: [pos("0xa", "long", 2_000, 10), pos("0xc", "short", 800, null)],
      },
      { instrumentId: 3, total: 1, rows: [pos("0xz", "long", 9e9, 50)] },
    ],
    [2],
  );
  detectPerpsEvents(db, R2);
  return db;
}
const all = { instrument: null, side: null, minLeverage: null };

describe("readPerpsWhales", () => {
  it("lists the latest round by notional, without settled instruments", () => {
    const v = readPerpsWhales(seeded(), NOW, all);
    expect(v.round).toBe(R2);
    expect(v.rows.map((r) => [r.display, r.account, r.side])).toEqual([
      ["BTC", "0xa", "long"],
      ["BTC", "0xc", "short"],
    ]);
    expect(v.rows[0]).toMatchObject({ slug: "btc-usd", markPrice: 100 });
    expect(v).toMatchObject({ matched: 2, longUsd: 2000, shortUsd: 800 });
    // 这一轮 BTC、OLD 读全，ETH 读失败。
    expect([v.readsOk, v.readsTotal]).toEqual([2, 3]);
    expect(v.instruments.map((i) => i.slug)).toEqual(["btc-usd", "eth-usd"]);
    expect(v.stale).toBe(false);
  });

  it("filters by instrument, side and leverage (unknown leverage is left out)", () => {
    const db = seeded();
    expect(
      readPerpsWhales(db, NOW, { ...all, side: "short" }).rows.map(
        (r) => r.account,
      ),
    ).toEqual(["0xc"]);
    expect(
      readPerpsWhales(db, NOW, { ...all, minLeverage: 5 }).rows.map(
        (r) => r.account,
      ),
    ).toEqual(["0xa"]);
    expect(
      readPerpsWhales(db, NOW, { ...all, instrument: "eth-usd" }).matched,
    ).toBe(0);
    expect(
      readPerpsWhales(db, NOW, { ...all, instrument: "nope" }).matched,
    ).toBe(0);
  });

  it("shows the last 24 hours of events, filtered like the board", () => {
    const db = seeded();
    const v = readPerpsWhales(db, NOW, all);
    // ETH 这一轮没读全：0xb 不算平仓。
    expect(v.events.map((e) => [e.account, e.type, e.display])).toEqual([
      ["0xa", "add", "BTC"],
      ["0xc", "open", "BTC"],
    ]);
    expect(v.eventsSince).toBe(R2);
    expect(
      readPerpsWhales(db, NOW, { ...all, side: "long" }).events,
    ).toHaveLength(1);
    expect(
      readPerpsWhales(db, R2 + PERPS_EVENTS_WINDOW_SEC + 1, all).events,
    ).toHaveLength(0);
  });

  it("is empty before the first round", () => {
    const v = readPerpsWhales(openDb(":memory:"), NOW, all);
    expect(v).toMatchObject({
      round: null,
      stale: true,
      readsOk: null,
      rows: [],
      events: [],
      matched: 0,
    });
  });
});

describe("parsePerpsWhalesFilter", () => {
  it("accepts only known values", () => {
    const f = parsePerpsWhalesFilter(
      new URLSearchParams("instrument=BTC-USD&side=short&lev=10"),
    );
    expect(f).toEqual({
      instrument: "btc-usd",
      side: "short",
      minLeverage: 10,
    });
    expect(
      parsePerpsWhalesFilter(
        new URLSearchParams("instrument=a b&side=x&lev=7"),
      ),
    ).toEqual(all);
    expect(perpsWhalesKey(f)).toBe("btc-usd|short|10");
  });
});
