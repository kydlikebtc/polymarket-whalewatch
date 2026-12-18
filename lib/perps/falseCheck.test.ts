import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "../db";
import type { PerpsPortfolio } from "./client";
import {
  checkDueCloses,
  FALSE_CHECK_DELAY_SEC,
  FALSE_CHECK_GIVE_UP_SEC,
  FALSE_CHECK_PER_HOUR,
  judgeClose,
  p2Verdict,
  readFalseCheckStatus,
  sampleCloses,
} from "./falseCheck";
import { PortfolioBudget } from "./portfolioBudget";
import { hourOf } from "./store";

// 关口 P2 的误报核对（Y8 / T30）。

const NOW = hourOf(1_797_700_000) + 60;
let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

function ev(
  round: number,
  account: string,
  type = "close",
  side: "long" | "short" = "long",
) {
  db.prepare(
    `INSERT INTO perps_events (round, ts, instrument_id, symbol, account, type, side, size_before, size_after, notional, price)
     VALUES (?, ?, 1, 'BTC-USDC', ?, ?, ?, ?, 0, 100000, 100000)`,
  ).run(round, round + 5, account, type, side, side === "long" ? 1 : -1);
}

const portfolio = (
  ...positions: { id?: number | null; symbol?: string; size: number }[]
): PerpsPortfolio => ({
  equity: 1,
  atSec: NOW,
  positions: positions.map((p) => ({
    instrumentId: p.id === undefined ? 1 : p.id,
    symbol: p.symbol ?? "BTC-USDC",
    size: p.size,
    entryPrice: 1,
    unrealizedPnl: 0,
    returnOnEquity: 0,
    leverage: null,
  })),
});

describe("judgeClose", () => {
  const s = { instrumentId: 1, symbol: "BTC-USDC", side: "long" };
  it("calls it a false positive only when the same instrument is still held the same way", () => {
    expect(judgeClose(s, portfolio({ size: 2 })).outcome).toBe("false");
    expect(judgeClose(s, portfolio()).outcome).toBe("ok");
    expect(judgeClose(s, portfolio({ size: -2 })).outcome).toBe("ok");
    expect(judgeClose(s, portfolio({ id: 2, size: 5 })).outcome).toBe("ok");
    expect(
      judgeClose({ ...s, side: "short" }, portfolio({ size: -0.5 })).outcome,
    ).toBe("false");
    // 上游没给 id 时按 symbol。
    expect(
      judgeClose(s, portfolio({ id: null, symbol: "btc-usdc", size: 1 }))
        .outcome,
    ).toBe("false");
    expect(judgeClose(s, portfolio({ size: 1 }, { size: -1 }))).toEqual({
      outcome: "ok",
      sizeNow: 0,
    });
  });

  it("cannot judge when the answer says this instrument was not read (coverage, read 12-18)", () => {
    const missing = {
      ...portfolio(),
      coverage: { metadataAvailable: true, missingInstrumentIds: [1] },
    };
    expect(judgeClose(s, missing)).toEqual({
      outcome: "unknown",
      sizeNow: null,
    });
    const noMeta = {
      ...portfolio(),
      coverage: { metadataAvailable: false, missingInstrumentIds: [] },
    };
    expect(judgeClose(s, noMeta).outcome).toBe("unknown");
    // 缺的是别的品种：照常判。
    const other = {
      ...portfolio({ size: 2 }),
      coverage: { metadataAvailable: true, missingInstrumentIds: [7] },
    };
    expect(judgeClose(s, other).outcome).toBe("false");
  });
});

describe("sampleCloses", () => {
  it("starts from the newest round, takes at most 2 closes a round and 20 an hour", () => {
    ev(NOW - 600, "0xold");
    expect(sampleCloses(db, NOW)).toBe(0);
    let r = NOW;
    for (let round = 0; round < 12; round++) {
      r += 300;
      for (let i = 0; i < 4; i++) ev(r, `0x${round}-${i}`);
      ev(r, `0x${round}-open`, "open");
    }
    expect(sampleCloses(db, NOW + 120, () => 0.5)).toBe(FALSE_CHECK_PER_HOUR);
    const rows = db
      .prepare(
        "SELECT round, account, due_at, close_ts FROM perps_false_checks ORDER BY round, account",
      )
      .all() as {
      round: number;
      account: string;
      due_at: number;
      close_ts: number;
    }[];
    expect(rows).toHaveLength(20);
    expect(rows.some((x) => x.account === "0xold")).toBe(false);
    expect(rows.some((x) => x.account.endsWith("open"))).toBe(false);
    expect(new Set(rows.map((x) => x.round)).size).toBe(10);
    expect(
      rows.every((x) => x.due_at === x.close_ts + FALSE_CHECK_DELAY_SEC),
    ).toBe(true);
    // 下一小时：游标已经过了这些轮，不补。
    expect(sampleCloses(db, NOW + 3600)).toBe(0);
  });
});

describe("checkDueCloses", () => {
  it("waits 10 minutes, reads within the budget, and keeps failures out of the denominator", async () => {
    sampleCloses(db, NOW);
    ev(NOW + 300, "0xstill");
    ev(NOW + 300, "0xgone", "close", "short");
    ev(NOW + 600, "0xfail");
    sampleCloses(db, NOW + 700);
    const reads: string[] = [];
    const read = async (a: string) => {
      reads.push(a);
      if (a === "0xfail") throw new Error("HTTP 500");
      return a === "0xstill" ? portfolio({ size: 3 }) : portfolio();
    };
    const budget = new PortfolioBudget(30, 20);
    const take = () => budget.take("check", NOW * 1000);
    // 还没到 10 分钟。
    expect((await checkDueCloses(db, NOW + 800, { read, take })).checked).toBe(
      0,
    );
    const r = await checkDueCloses(db, NOW + 305 + 600, { read, take });
    expect(r).toMatchObject({ checked: 2, falsePositives: 1, failed: 0 });
    const r2 = await checkDueCloses(db, NOW + 605 + 600, { read, take });
    expect(r2).toMatchObject({ checked: 0, failed: 1 });
    const s = readFalseCheckStatus(db, NOW + 2000);
    expect(s).toMatchObject({
      samples: 2,
      falsePositives: 1,
      rate: 0.5,
      failed: 1,
      verdict: "thin",
    });
    expect(s.recent.map((x) => x.outcome).sort()).toEqual([
      "failed",
      "false",
      "ok",
    ]);
  });

  it("keeps an answer that left out the instrument out of the denominator", async () => {
    sampleCloses(db, NOW);
    ev(NOW + 300, "0xgap");
    sampleCloses(db, NOW + 400);
    const read = async () => ({
      ...portfolio(),
      coverage: { metadataAvailable: true, missingInstrumentIds: [1] },
    });
    const r = await checkDueCloses(db, NOW + 305 + 600, {
      read,
      take: () => true,
    });
    expect(r).toMatchObject({ checked: 0, failed: 1, falsePositives: 0 });
    expect(readFalseCheckStatus(db, NOW + 2000)).toMatchObject({
      samples: 0,
      failed: 1,
    });
  });

  it("stops when the shared budget runs out and gives up an hour past due", async () => {
    sampleCloses(db, NOW);
    ev(NOW + 300, "0xa");
    ev(NOW + 300, "0xb");
    sampleCloses(db, NOW + 400);
    const budget = new PortfolioBudget(30, 20);
    const at = (NOW + 1000) * 1000;
    for (let i = 0; i < 20; i++) budget.take("page", at);
    const read = async () => portfolio();
    const r = await checkDueCloses(db, NOW + 1000, {
      read,
      take: () => budget.take("check", at),
    });
    expect(r).toMatchObject({ checked: 0, noBudget: true });
    // 钱包页还能拿到剩下的 10 次。
    expect(budget.take("page", at)).toBe(true);
    const late =
      NOW + 305 + FALSE_CHECK_DELAY_SEC + FALSE_CHECK_GIVE_UP_SEC + 1;
    const r2 = await checkDueCloses(db, late, { read, take: () => true });
    expect(r2.gaveUp).toBe(2);
    expect(readFalseCheckStatus(db, late)).toMatchObject({
      samples: 0,
      skipped: 2,
      rate: null,
    });
  });
});

describe("p2Verdict", () => {
  it("says ready at 200 samples under 2%", () => {
    expect(p2Verdict(200, 3 / 200)).toBe("ready");
    expect(p2Verdict(199, 0)).toBe("thin");
    expect(p2Verdict(200, 4 / 200)).toBe("high");
    expect(p2Verdict(0, null)).toBe("thin");
  });
});
