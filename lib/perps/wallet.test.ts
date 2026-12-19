import { describe, expect, it, vi } from "vitest";
import { openDb } from "../db";
import {
  PerpsRateLimited,
  type PerpsPortfolio,
  type PerpsTicker,
} from "./client";
import {
  prunePerps,
  writeInstrumentInfo,
  writeLeaderboardDay,
  writeTickers,
} from "./store";
import {
  parsePerpsAddress,
  PERPS_WALLET_CACHE_SEC,
  PerpsWalletCache,
  readPerpsWallet,
} from "./wallet";

// 永续钱包页的读层（T32）：地址格式、全站预算、5 分钟缓存、上游读不到时照样给本站已有的东西。

const NOW = 1_797_465_600;
const A = "0x" + "ab".repeat(20);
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
  atSec: NOW,
});

function seeded() {
  const db = openDb(":memory:");
  writeTickers(db, [tick(1, "BTC-USD", 100), tick(2, "ETH-USD", 10)], NOW);
  writeInstrumentInfo(
    db,
    [1, 2].map((id) => ({
      instrumentId: id,
      symbol: ["BTC-USD", "ETH-USD"][id - 1],
      category: "crypto",
      displaySymbol: ["BTC", "ETH"][id - 1],
      baseAsset: null,
      maxLeverage: 50,
      riskTiers: [],
      fundingIntervalSec: 3600,
      isolatedOnly: false,
      closeOnly: false,
      settled: false,
    })),
    NOW,
  );
  db.prepare(
    `INSERT INTO perps_events (round, ts, instrument_id, symbol, account, type, side, size_before, size_after, notional, price)
     VALUES (?, ?, 1, 'BTC-USD', ?, 'open', 'long', 0, 5, 500, 100)`,
  ).run(NOW - 600, NOW - 600, A);
  db.prepare(
    `INSERT INTO perps_events (round, ts, instrument_id, symbol, account, type, side, size_before, size_after, notional, price)
     VALUES (?, ?, 1, 'BTC-USD', ?, 'open', 'long', 0, 5, 500, 100)`,
  ).run(NOW - 100 * 86_400, NOW - 100 * 86_400, A);
  return db;
}

const portfolio: PerpsPortfolio = {
  equity: 1234,
  atSec: NOW - 5,
  positions: [
    {
      instrumentId: 2,
      symbol: "ETH-USD",
      size: -3,
      entryPrice: 11,
      unrealizedPnl: 3,
      returnOnEquity: 0.1,
      leverage: 5,
    },
    {
      instrumentId: 1,
      symbol: "BTC-USD",
      size: 2,
      entryPrice: 90,
      unrealizedPnl: 20,
      returnOnEquity: 0.2,
      leverage: 10,
    },
    {
      instrumentId: null,
      symbol: "ZZZ-USD",
      size: 1,
      entryPrice: 1,
      unrealizedPnl: null,
      returnOnEquity: null,
      leverage: null,
    },
    {
      instrumentId: 1,
      symbol: "BTC-USD",
      size: 0,
      entryPrice: null,
      unrealizedPnl: null,
      returnOnEquity: null,
      leverage: 3,
    },
  ],
};

describe("parsePerpsAddress", () => {
  it("takes 0x + 40 hex, lowercases, refuses everything else", () => {
    expect(parsePerpsAddress(" 0x" + "AB".repeat(20) + " ")).toBe(A);
    expect(parsePerpsAddress("0x" + "ab".repeat(19))).toBeNull();
    expect(parsePerpsAddress("ab".repeat(21))).toBeNull();
    expect(parsePerpsAddress("0x" + "zz".repeat(20))).toBeNull();
    expect(parsePerpsAddress(null)).toBeNull();
  });
});

describe("readPerpsWallet coverage", () => {
  it("names the instruments the answer left out, and flags missing metadata", async () => {
    const db = seeded();
    const v = await readPerpsWallet(db, A, {
      read: async () => ({
        ...portfolio,
        coverage: { metadataAvailable: true, missingInstrumentIds: [2, 99] },
      }),
      take: () => true,
      cache: new PerpsWalletCache(),
      nowSec: NOW,
    });
    expect(v.coverageGap).toEqual({
      metadata: false,
      instruments: ["ETH", "#99"],
    });
    const m = await readPerpsWallet(db, A, {
      read: async () => ({
        ...portfolio,
        coverage: { metadataAvailable: false, missingInstrumentIds: [] },
      }),
      take: () => true,
      cache: new PerpsWalletCache(),
      nowSec: NOW,
    });
    expect(m.coverageGap).toEqual({ metadata: true, instruments: [] });
  });
});

describe("readPerpsWallet", () => {
  it("reads once, shapes positions with the site's mark, and serves the cache for 5 minutes", async () => {
    const db = seeded();
    const cache = new PerpsWalletCache();
    const read = vi.fn(async () => portfolio);
    const take = vi.fn(() => true);
    const v = await readPerpsWallet(db, A, { read, take, cache, nowSec: NOW });
    expect(read).toHaveBeenCalledWith(A);
    expect(v.unavailable).toBeNull();
    expect(v.equity).toBe(1234);
    expect(v.cached).toBe(false);
    expect(v.positions).toEqual([
      expect.objectContaining({
        display: "BTC",
        slug: "btc-usd",
        side: "long",
        size: 2,
        markPrice: 100,
        notional: 200,
        leverage: 10,
      }),
      expect.objectContaining({
        display: "ETH",
        side: "short",
        size: 3,
        notional: 30,
        leverage: 5,
      }),
      // 本站不认识的品种：没有标记价就没有名义价值，排最后；数量 0 的不列。
      expect.objectContaining({
        display: "ZZZ-USD",
        slug: null,
        notional: null,
        leverage: null,
        liqPrice: null,
      }),
    ]);
    // 估算清算价（T31 的公式，品种最高 50 倍 → 维持保证金率 1%）：多头 90 × (1 − 1/10 + 0.01)，空头 11 × (1 + 1/5 − 0.01)。
    expect(v.positions![0].liqPrice).toBeCloseTo(90 * 0.91, 9);
    expect(v.positions![1].liqPrice).toBeCloseTo(11 * 1.19, 9);
    expect(v.coverageGap).toBeNull();
    // 只给 90 天内的事件。
    expect(v.events).toHaveLength(1);
    expect(v.events[0]).toMatchObject({ display: "BTC", type: "open" });

    const again = await readPerpsWallet(db, A, {
      read,
      take,
      cache,
      nowSec: NOW + PERPS_WALLET_CACHE_SEC - 1,
    });
    expect(again.cached).toBe(true);
    expect(again.readAt).toBe(NOW);
    expect(read).toHaveBeenCalledTimes(1);
    expect(take).toHaveBeenCalledTimes(1);

    await readPerpsWallet(db, A, {
      read,
      take,
      cache,
      nowSec: NOW + PERPS_WALLET_CACHE_SEC,
    });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("does not read when the budget is spent, and still gives the local events", async () => {
    const db = seeded();
    const read = vi.fn(async () => portfolio);
    const v = await readPerpsWallet(db, A, {
      read,
      take: () => false,
      retryAfterSec: () => 17,
      cache: new PerpsWalletCache(),
      nowSec: NOW,
    });
    expect(read).not.toHaveBeenCalled();
    expect(v.unavailable).toBe("budget");
    expect(v.retryAfterSec).toBe(17);
    expect(v.positions).toBeNull();
    expect(v.events).toHaveLength(1);
  });

  it("says upstream when the read fails, and backs off after a 429", async () => {
    const db = seeded();
    const cache = new PerpsWalletCache();
    const take = vi.fn(() => true);
    const bad = await readPerpsWallet(db, A, {
      read: async () => {
        throw new Error("perps portfolio 500");
      },
      take,
      cache,
      nowSec: NOW,
    });
    expect(bad.unavailable).toBe("upstream");
    expect(bad.error).toContain("500");
    expect(bad.events).toHaveLength(1);

    const limited = await readPerpsWallet(db, A, {
      read: async () => {
        throw new PerpsRateLimited("portfolio", 5);
      },
      take,
      cache,
      nowSec: NOW,
    });
    expect(limited.unavailable).toBe("backoff");
    expect(limited.retryAfterSec).toBe(60);
    const read = vi.fn(async () => portfolio);
    const paused = await readPerpsWallet(db, A, {
      read,
      take,
      cache,
      nowSec: NOW + 30,
    });
    expect(paused.unavailable).toBe("backoff");
    expect(read).not.toHaveBeenCalled();
    expect(take).toHaveBeenCalledTimes(2);
    // 引擎在退避时也不读。
    const engine = await readPerpsWallet(db, A, {
      read,
      take,
      cache: new PerpsWalletCache(),
      nowSec: NOW,
      engineNextAllowedAt: NOW + 90,
    });
    expect(engine).toMatchObject({ unavailable: "backoff", retryAfterSec: 90 });
    expect(read).not.toHaveBeenCalled();
  });

  it("gives the latest weekly-board rank, the rank history and the prediction link", async () => {
    const db = seeded();
    const row = (account: string, rank: number) => ({
      rank,
      account,
      pnl: 10,
      roi: 0.1,
      notional: 100,
      accountValue: 1000,
    });
    writeLeaderboardDay(db, "2026-12-10", [row(A, 9)], NOW);
    writeLeaderboardDay(db, "2026-12-11", [row(A, 4), row("0xb", 5)], NOW);
    writeLeaderboardDay(db, "2026-12-12", [row("0xb", 1)], NOW);
    db.prepare(
      "INSERT INTO wallet_stats (wallet, fetched_at) VALUES (?, ?)",
    ).run(A, NOW);
    const v = await readPerpsWallet(db, A, {
      read: async () => portfolio,
      take: () => true,
      cache: new PerpsWalletCache(),
      nowSec: Date.parse("2026-12-12T12:00:00Z") / 1000,
    });
    // 最近一天没上榜：board 是 null，但历史还在。
    expect(v.boardDay).toBe("2026-12-12");
    expect(v.board).toBeNull();
    expect(v.rankHistory).toEqual([
      { day: "2026-12-10", rank: 9 },
      { day: "2026-12-11", rank: 4 },
    ]);
    expect(v.inPrediction).toBe(true);
  });
});

describe("writeLeaderboardDay / prune", () => {
  it("replaces a whole day and keeps 400 days", () => {
    const db = openDb(":memory:");
    const r = (account: string, rank: number | null) => ({
      rank,
      account,
      pnl: null,
      roi: null,
      notional: null,
      accountValue: null,
    });
    writeLeaderboardDay(db, "2025-01-01", [r("0xold", 1)], NOW);
    writeLeaderboardDay(db, "2026-12-01", [r("0xA", null), r("0xb", 7)], NOW);
    writeLeaderboardDay(db, "2026-12-01", [r("0xc", null)], NOW);
    const rows = db
      .prepare(
        "SELECT day, account, rank FROM perps_leaderboard_day ORDER BY day",
      )
      .all();
    expect(rows).toEqual([
      { day: "2025-01-01", account: "0xold", rank: 1 },
      { day: "2026-12-01", account: "0xc", rank: 1 },
    ]);
    const pruned = prunePerps(db, Date.parse("2026-12-18T00:00:00Z") / 1000);
    expect(pruned.board).toBe(1);
  });
});
