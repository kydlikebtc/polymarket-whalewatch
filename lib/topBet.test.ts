import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  readTopBet,
  TOP_BET_MIN_USD,
  TOP_BET_PRICE_MAX_AGE_SEC,
  TOP_BET_WINDOW_SEC,
} from "./topBet";

const NOW = 1_800_000_000;
const HOUR = 3_600;

let db: DB;
let seq = 0;
beforeEach(() => {
  db = openDb(":memory:");
  seq = 0;
});

interface Fill {
  wallet?: string;
  cid?: string;
  outcome?: string;
  side?: "BUY" | "SELL";
  usd: number;
  price?: number;
  ts?: number;
  type?: "large" | "smart";
  title?: string;
}

/** 告警表里的一笔大额成交;返回行号。 */
function fill(f: Fill): number {
  seq += 1;
  const price = f.price ?? 0.5;
  const outcome = f.outcome ?? "Yes";
  const cid = f.cid ?? "0xc1";
  const r = db
    .prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
    )
    .run(
      f.type ?? "large",
      `k${seq}`,
      JSON.stringify({
        proxyWallet: f.wallet ?? "0xAAA",
        asset: `${cid}:${outcome}`,
        side: f.side ?? "BUY",
        size: f.usd / price,
        price,
        title: f.title ?? `Market ${cid}`,
        outcome,
        conditionId: cid,
        eventSlug: "ev",
      }),
      f.ts ?? NOW - HOUR,
    );
  return Number(r.lastInsertRowid);
}

function quote(
  cid: string,
  price: number | null,
  opts: { seenAt?: number; o0?: string; o1?: string; p1?: number | null } = {},
): void {
  db.prepare(
    `INSERT INTO market_latest (condition_id, rank, seen_at, outcome0, outcome1, price, price1)
     VALUES (?, 1, ?, ?, ?, ?, ?)`,
  ).run(
    cid,
    opts.seenAt ?? NOW - 60,
    opts.o0 ?? "Yes",
    opts.o1 ?? "No",
    price,
    opts.p1 === undefined ? (price == null ? null : 1 - price) : opts.p1,
  );
}

function resolve(alertId: number, won: 0 | 1, px: number | null): void {
  db.prepare(
    `INSERT INTO alert_outcomes (alert_id, resolved, won, resolution_price, checked_at)
     VALUES (?, 1, ?, ?, ?)`,
  ).run(alertId, won, px, NOW);
}

const top = () => readTopBet(db, NOW).bet;

describe("readTopBet", () => {
  it("一笔够格的都没有就是 null", () => {
    expect(top()).toBeNull();
    fill({ usd: TOP_BET_MIN_USD - 1 });
    expect(top()).toBeNull();
  });

  it("挑合计最大的买入,连续几笔合成一笔,盈亏按现价算", () => {
    fill({ wallet: "0xAAA", cid: "0xc1", usd: 30_000, price: 0.5 });
    fill({
      wallet: "0xAAA",
      cid: "0xc1",
      usd: 20_000,
      price: 0.5,
      ts: NOW - HOUR + 30,
      type: "smart",
    });
    fill({ wallet: "0xBBB", cid: "0xc2", usd: 45_000, price: 0.4 });
    quote("0xc1", 0.6);
    expect(top()).toEqual({
      wallet: "0xaaa",
      smart: true,
      title: "Market 0xc1",
      outcome: "Yes",
      conditionId: "0xc1",
      eventSlug: "ev",
      usd: 50_000,
      atLeast: true,
      price: 0.5,
      fills: 2,
      ts: NOW - HOUR + 30,
      state: "open",
      now: 0.6,
      pnlUsd: expect.closeTo(10_000, 4),
      pnlPct: expect.closeTo(0.2, 6),
    });
  });

  it("买的是第二个结果时用第二个结果的价格;没给就用 1 减", () => {
    fill({ usd: 50_000, price: 0.5, outcome: "Raptors", cid: "0xc1" });
    quote("0xc1", 0.7, { o0: "Grizzlies", o1: "Raptors", p1: null });
    expect(top()?.now).toBeCloseTo(0.3, 9);
    expect(top()?.pnlUsd).toBeCloseTo(-20_000, 4);
  });

  it("卖出、5¢ 到 95¢ 之外的、24 小时以前的都不算", () => {
    fill({ wallet: "0x1", cid: "0xa", usd: 90_000, side: "SELL" });
    fill({ wallet: "0x2", cid: "0xb", usd: 80_000, price: 0.97 });
    fill({ wallet: "0x3", cid: "0xc", usd: 70_000, price: 0.03 });
    fill({
      wallet: "0x4",
      cid: "0xd",
      usd: 60_000,
      ts: NOW - TOP_BET_WINDOW_SEC - 1,
    });
    fill({ wallet: "0x5", cid: "0xe", usd: 12_000 });
    expect(top()?.conditionId).toBe("0xe");
  });

  it("做市商的不算", () => {
    fill({ wallet: "0xMM", cid: "0xa", usd: 90_000 });
    fill({ wallet: "0xok", cid: "0xb", usd: 20_000 });
    const stat = db.prepare(
      "INSERT INTO wallet_stats (wallet, markets_traded, fetched_at) VALUES (?, ?, ?)",
    );
    stat.run("0xmm", 1_000, NOW);
    stat.run("0xok", 999, NOW);
    expect(top()?.wallet).toBe("0xok");
  });

  it("同一个市场里另一边也买了一半以上的不算;不到一半的照算", () => {
    fill({ wallet: "0x1", cid: "0xa", usd: 90_000, outcome: "Yes" });
    fill({ wallet: "0x1", cid: "0xa", usd: 50_000, outcome: "No" });
    fill({ wallet: "0x2", cid: "0xb", usd: 40_000, outcome: "Yes" });
    fill({ wallet: "0x2", cid: "0xb", usd: 15_000, outcome: "No" });
    // 别的钱包买了另一边不相干。
    fill({ wallet: "0x3", cid: "0xb", usd: 30_000, outcome: "No" });
    expect(top()?.wallet).toBe("0x2");
  });

  it("买了以后卖掉一半以上的不算;买之前卖的不管", () => {
    fill({ wallet: "0x1", cid: "0xa", usd: 90_000, ts: NOW - 2 * HOUR });
    fill({
      wallet: "0x1",
      cid: "0xa",
      usd: 60_000,
      price: 0.6,
      side: "SELL",
      ts: NOW - HOUR,
    });
    fill({
      wallet: "0x2",
      cid: "0xb",
      usd: 40_000,
      side: "SELL",
      ts: NOW - 3 * HOUR,
    });
    fill({ wallet: "0x2", cid: "0xb", usd: 40_000, ts: NOW - 2 * HOUR });
    expect(top()?.wallet).toBe("0x2");
  });

  it("结算了按结算价,不看行情快照", () => {
    const id = fill({ usd: 50_000, price: 0.5, cid: "0xc1" });
    quote("0xc1", 0.6);
    resolve(id, 1, 1);
    expect(top()).toMatchObject({ state: "won", now: 1 });
    expect(top()?.pnlUsd).toBeCloseTo(50_000, 4);
    db.prepare(
      "UPDATE alert_outcomes SET won = 0, resolution_price = NULL",
    ).run();
    expect(top()).toMatchObject({ state: "lost", now: 0 });
    expect(top()?.pnlUsd).toBeCloseTo(-50_000, 4);
    db.prepare(
      "UPDATE alert_outcomes SET won = NULL, resolution_price = 0.5",
    ).run();
    expect(top()).toMatchObject({ state: "split", now: 0.5 });
  });

  it("没结算、快照也没有或者太旧:不猜", () => {
    fill({ usd: 50_000, cid: "0xc1" });
    expect(top()).toMatchObject({ state: "unknown", now: null, pnlUsd: null });
    quote("0xc1", 0.6, { seenAt: NOW - TOP_BET_PRICE_MAX_AGE_SEC - 1 });
    expect(top()).toMatchObject({ state: "unknown", now: null, pnlPct: null });
  });

  it("结果名对不上时不拿另一边的价格凑", () => {
    fill({ usd: 50_000, cid: "0xc1", outcome: "Raptors" });
    quote("0xc1", 0.6);
    expect(top()?.state).toBe("unknown");
  });
});
