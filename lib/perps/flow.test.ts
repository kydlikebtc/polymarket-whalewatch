import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "../db";
import {
  parsePerpsFlowFilter,
  PERPS_FLOW_PAGE,
  perpsFlowKey,
  readPerpsFlow,
  type PerpsFlowFilter,
} from "./flow";
import { setPerpsWhaleAlerts } from "./whaleAlerts";

// 永续大户开平仓流的读层（Y8 / T30）。

const NOW = 1_797_800_000;
let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
  db.prepare(
    "INSERT INTO perps_instruments (instrument_id, symbol, updated_at) VALUES (1, 'BTC-USDC', ?), (2, 'ETH-USDC', ?)",
  ).run(NOW, NOW);
});
afterEach(() => db.close());

function ev(
  ts: number,
  account: string,
  type: string,
  side: "long" | "short",
  usd: number | null,
  inst = 1,
) {
  db.prepare(
    `INSERT INTO perps_events (round, ts, instrument_id, symbol, account, type, side, size_before, size_after, notional, price)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, ?, 1)`,
  ).run(
    ts - 5,
    ts,
    inst,
    inst === 1 ? "BTC-USDC" : "ETH-USDC",
    account,
    type,
    side,
    usd,
  );
}

const all: PerpsFlowFilter = parsePerpsFlowFilter(new URLSearchParams());

describe("parsePerpsFlowFilter", () => {
  it("keeps known values and drops the rest", () => {
    const f = parsePerpsFlowFilter(
      new URLSearchParams(
        "instrument=BTC-USDC&side=short&type=flip&min=1000000&account=0xABC&window=168&page=3",
      ),
    );
    expect(f).toEqual({
      instrument: "btc-usdc",
      side: "short",
      type: "flip",
      minUsd: 1_000_000,
      account: "0xabc",
      hours: 168,
      page: 3,
    });
    expect(
      parsePerpsFlowFilter(
        new URLSearchParams(
          "side=up&type=x&min=5&account=bob&window=3&page=-1",
        ),
      ),
    ).toEqual(all);
    expect(perpsFlowKey(f)).not.toBe(perpsFlowKey(all));
    expect(parsePerpsFlowFilter(new URLSearchParams("page=999")).page).toBe(49);
  });
});

describe("readPerpsFlow", () => {
  it("sums by move and side without the move filter, and lists with every filter", () => {
    ev(NOW - 100, "0xa", "open", "long", 300_000);
    ev(NOW - 200, "0xb", "close", "short", 100_000);
    ev(NOW - 300, "0xc", "add", "short", 2_000_000, 2);
    ev(NOW - 400, "0xd", "flip", "long", null);
    ev(NOW - 25 * 3600, "0xe", "open", "long", 500_000);
    const v = readPerpsFlow(db, NOW, all);
    expect(v.matched).toBe(4);
    expect(v.byType.find((r) => r.type === "open")).toEqual({
      type: "open",
      count: 1,
      longUsd: 300_000,
      shortUsd: 0,
    });
    expect(v.upUsd).toBe(2_300_000);
    expect(v.downUsd).toBe(100_000);
    expect(v.events.map((e) => e.account)).toEqual([
      "0xa",
      "0xb",
      "0xc",
      "0xd",
    ]);
    expect(v.events[2]).toMatchObject({
      slug: "eth-usdc",
      display: "ETH-USDC",
    });
    expect(v.pushOpen).toBe(false);
    expect(v.eventsSince).toBe(NOW - 25 * 3600);

    const week = readPerpsFlow(db, NOW, { ...all, hours: 168 });
    expect(week.matched).toBe(5);

    const typed = readPerpsFlow(db, NOW, { ...all, type: "close" });
    expect(typed.matched).toBe(1);
    expect(typed.byType.find((r) => r.type === "open")?.count).toBe(1);

    expect(
      readPerpsFlow(db, NOW, { ...all, minUsd: 1_000_000 }).events.map(
        (e) => e.account,
      ),
    ).toEqual(["0xc"]);
    expect(
      readPerpsFlow(db, NOW, { ...all, instrument: "eth-usdc" }).matched,
    ).toBe(1);
    expect(readPerpsFlow(db, NOW, { ...all, instrument: "nope" }).matched).toBe(
      0,
    );
    expect(readPerpsFlow(db, NOW, { ...all, side: "short" }).matched).toBe(2);
    expect(
      readPerpsFlow(db, NOW, { ...all, account: "0xd" }).events,
    ).toHaveLength(1);
    setPerpsWhaleAlerts(db, true, NOW);
    expect(readPerpsFlow(db, NOW, all).pushOpen).toBe(true);
  });

  it("pages 100 at a time, newest first", () => {
    for (let i = 0; i < PERPS_FLOW_PAGE + 5; i++)
      ev(NOW - i, `0x${i}`, "open", "long", 60_000);
    const p0 = readPerpsFlow(db, NOW, all);
    expect(p0.matched).toBe(PERPS_FLOW_PAGE + 5);
    expect(p0.events).toHaveLength(PERPS_FLOW_PAGE);
    expect(p0.events[0].account).toBe("0x0");
    const p1 = readPerpsFlow(db, NOW, { ...all, page: 1 });
    expect(p1.events.map((e) => e.account)).toEqual([
      "0x100",
      "0x101",
      "0x102",
      "0x103",
      "0x104",
    ]);
  });
});
