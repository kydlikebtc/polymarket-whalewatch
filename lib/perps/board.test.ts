import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import type { PerpsTicker } from "./client";
import {
  parsePerpsRange,
  PERPS_STATS_FRESH_SEC,
  readPerpsBoard,
  readPerpsInstrument,
  readPerpsUncategorized,
} from "./board";
import {
  fundingHourOf,
  rollupHour,
  writeFundingHistory,
  writeInstrumentInfo,
  writeInstrumentStats,
  writePositionsRound,
  writeStatsDay,
  writeTickers,
  writeWeekBoardAccounts,
} from "./store";
import { perpsCategoryOf } from "./categories";

const T0 = 1_797_465_600; // 2026-12-17 00:00 UTC

const tick = (
  id: number,
  symbol: string,
  mark: number,
  oi: number | null,
  extra: Partial<PerpsTicker> = {},
): PerpsTicker => ({
  instrumentId: id,
  symbol,
  indexPrice: mark,
  markPrice: mark,
  lastPrice: mark,
  midPrice: mark,
  openInterest: oi == null ? null : oi / mark,
  openInterestUsd: oi,
  longCount: 10,
  shortCount: 4,
  fundingRate: 0.0001,
  nextFundingSec: T0 + 3600,
  atSec: T0,
  ...extra,
});

const info = (
  id: number,
  symbol: string,
  category: string | null,
  more: Partial<{
    settled: boolean;
    closeOnly: boolean;
    interval: number | null;
  }> = {},
) => ({
  instrumentId: id,
  symbol,
  category,
  displaySymbol: symbol.replace("-USD", ""),
  baseAsset: symbol.split("-")[0],
  maxLeverage: 50,
  riskTiers: [{ lowerBound: 0, maxLeverage: 50 }],
  fundingIntervalSec: more.interval === undefined ? 3600 : more.interval,
  isolatedOnly: false,
  closeOnly: more.closeOnly ?? false,
  settled: more.settled ?? false,
});

function seed() {
  const db = openDb(":memory:");
  const now = T0 + 2 * 86_400;
  // 24 小时前、1 小时前、现在三分钟的行情。
  writeTickers(
    db,
    [tick(1, "BTC-USD", 80_000, 1e6), tick(2, "ETH-USD", 3_000, 5e5)],
    now - 86_400,
  );
  writeTickers(
    db,
    [tick(1, "BTC-USD", 99_000, 1.5e6), tick(2, "ETH-USD", 2_900, 5e5)],
    now - 3600,
  );
  writeTickers(
    db,
    [
      tick(1, "BTC-USD", 100_000, 2e6, { indexPrice: 99_900 }),
      tick(2, "ETH-USD", 3_000, 6e5),
      tick(3, "OLD-USD", 1, 9e9),
    ],
    now,
  );
  writeInstrumentInfo(
    db,
    [
      info(1, "BTC-USD", "crypto"),
      info(2, "ETH-USD", "Crypto", { interval: null, closeOnly: true }),
      info(3, "OLD-USD", "equity", { settled: true }),
    ],
    now,
  );
  return { db, now };
}

describe("readPerpsBoard", () => {
  it("computes changes against the minute an hour and a day back, sorted by OI", () => {
    const { db, now } = seed();
    const b = readPerpsBoard(db, now);
    expect(b.rows.map((r) => r.symbol)).toEqual(["BTC-USD", "ETH-USD"]); // 下架的不列
    const btc = b.rows[0];
    expect(btc.change1h).toBeCloseTo(100_000 / 99_000 - 1, 10);
    expect(btc.change24h).toBeCloseTo(0.25, 10);
    expect(btc.oiChange24h).toBeCloseTo(1, 10);
    expect(btc.markIndexGap).toBeCloseTo(100_000 / 99_900 - 1, 10);
    expect(btc.category).toBe("crypto");
    expect(btc.slug).toBe("btc-usd");
    expect(btc.display).toBe("BTC");
    expect(btc.fundingAnnual).toBeCloseTo(0.0001 * 8760, 10);
    expect(btc.fundingIntervalAssumed).toBe(false);
    const eth = b.rows[1];
    expect(eth.closeOnly).toBe(true);
    expect(eth.fundingIntervalAssumed).toBe(true); // 读不到间隔按 1 小时算
    expect(eth.fundingAnnual).toBeCloseTo(0.0001 * 8760, 10);
    expect(b.kpis.oiUsd).toBe(2.6e6);
    expect(b.stale).toBe(false);
    expect(readPerpsBoard(db, now + 11 * 60).stale).toBe(true);
  });

  it("looks back at most five minutes for the reference minute", () => {
    const db = openDb(":memory:");
    const now = T0 + 86_400 * 2;
    writeTickers(db, [tick(1, "BTC-USD", 90_000, 1e6)], now - 3600 - 4 * 60);
    writeTickers(db, [tick(1, "BTC-USD", 80_000, 1e6)], now - 86_400 - 6 * 60);
    writeTickers(db, [tick(1, "BTC-USD", 99_000, 1e6)], now);
    const r = readPerpsBoard(db, now).rows[0];
    expect(r.change1h).toBeCloseTo(0.1, 10);
    expect(r.change24h).toBeNull(); // 6 分钟以外不算
    expect(r.oiChange24h).toBeNull();
  });

  it("shows 24h volume only while the statistics read is fresh", () => {
    const { db, now } = seed();
    writeInstrumentStats(
      db,
      [{ instrumentId: 1, volume24h: 5e7, open24h: 80_000 }],
      now,
    );
    let b = readPerpsBoard(db, now);
    expect(b.rows[0].volume24h).toBe(5e7);
    expect(b.rows[1].volume24h).toBeNull(); // 这次没读到
    expect(b.kpis.volume24h).toBe(5e7);
    b = readPerpsBoard(db, now + PERPS_STATS_FRESH_SEC + 1);
    expect(b.rows[0].volume24h).toBeNull();
    expect(b.kpis.volume24h).toBeNull();
  });

  it("sums whale sides from the latest round only; no rows = null", () => {
    const { db, now } = seed();
    const p = (account: string, side: "long" | "short", notional: number) => ({
      rank: 1,
      account,
      side,
      size: 1,
      entryPrice: 1,
      notional,
      unrealizedPnl: 0,
      leverage: null,
    });
    writePositionsRound(db, now - 300, [
      { instrumentId: 1, rows: [p("0xa", "long", 999)] },
      { instrumentId: 2, rows: [p("0xa", "long", 999)] },
    ]);
    writePositionsRound(db, now, [
      {
        instrumentId: 1,
        rows: [
          p("0xa", "long", 300),
          p("0xb", "long", 200),
          p("0xc", "short", 50),
        ],
      },
    ]);
    const b = readPerpsBoard(db, now);
    expect(b.positionsRound).toBe(now);
    expect(b.rows[0].whaleLongUsd).toBe(500);
    expect(b.rows[0].whaleShortUsd).toBe(50);
    expect(b.rows[1].whaleLongUsd).toBeNull();
  });

  it("reads fees and the week board size from the latest day that has them", () => {
    const { db, now } = seed();
    writeStatsDay(
      db,
      "2026-12-18",
      { volume: 1, openInterest: 2, fees: 30, raw: null },
      now,
    );
    writeWeekBoardAccounts(db, "2026-12-19", 1234, now);
    const k = readPerpsBoard(db, now).kpis;
    expect(k).toMatchObject({
      fees: 30,
      feesDay: "2026-12-18",
      weekBoardAccounts: 1234,
      weekBoardDay: "2026-12-19",
    });
  });

  it("is all null on an empty database", () => {
    const db = openDb(":memory:");
    const b = readPerpsBoard(db, T0);
    expect(b.rows).toEqual([]);
    expect(b.asOf).toBeNull();
    expect(b.stale).toBe(true);
    expect(b.kpis).toEqual({
      volume24h: null,
      oiUsd: null,
      fees: null,
      feesDay: null,
      weekBoardAccounts: null,
      weekBoardDay: null,
    });
  });
});

describe("readPerpsInstrument", () => {
  it("returns hourly points in range and the top positions by notional", () => {
    const { db, now } = seed();
    rollupHour(db, Math.floor((now - 86_400) / 3600) * 3600);
    rollupHour(db, Math.floor((now - 3600) / 3600) * 3600);
    writePositionsRound(db, now, [
      {
        instrumentId: 1,
        rows: [
          {
            rank: 2,
            account: "0xb",
            side: "short",
            size: 1,
            entryPrice: 1,
            notional: 10,
            unrealizedPnl: 0,
            leverage: null,
          },
          {
            rank: 1,
            account: "0xa",
            side: "long",
            size: 1,
            entryPrice: 1,
            notional: 20,
            unrealizedPnl: 0,
            leverage: null,
          },
        ],
      },
    ]);
    const v = readPerpsInstrument(db, "BTC-usd", "7d", now)!;
    expect(v.row.symbol).toBe("BTC-USD");
    expect(v.points.map((p) => p.markClose)).toEqual([80_000, 99_000]);
    expect(v.recordedSince).toBe(Math.floor((now - 86_400) / 3600) * 3600);
    expect(v.positions.map((p) => p.account)).toEqual(["0xa", "0xb"]);
    // 还没读到这个品种的成交：实际爆仓一块写「还没有记录」（Z6），不是一串 0。
    expect(v.actualLiq).toMatchObject({ since: null, hours: [], latest: [] });
    expect(
      readPerpsInstrument(db, "btc-usd", "7d", now + 8 * 86_400)!.points,
    ).toEqual([]);
    expect(
      readPerpsInstrument(db, "btc-usd", "all", now + 8 * 86_400)!.points,
    ).toHaveLength(2);
  });

  it("is null for unknown and delisted symbols", () => {
    const { db, now } = seed();
    expect(readPerpsInstrument(db, "nope", "7d", now)).toBeNull();
    expect(readPerpsInstrument(db, "old-usd", "7d", now)).toBeNull();
  });

  it("parses the range with 7d as default", () => {
    expect(parsePerpsRange("30d")).toBe("30d");
    expect(parsePerpsRange("1y")).toBe("7d");
    expect(parsePerpsRange(null)).toBe("7d");
  });
});

describe("delisting", () => {
  it("marks an instrument gone from a full instruments list and stale in tickers as delisted", () => {
    const db = openDb(":memory:");
    const now = T0 + 2 * 86_400;
    const ids = Array.from({ length: 12 }, (_, i) => i + 1);
    // 12 个品种两小时前都有行情；现在只有前 11 个还有。
    writeTickers(
      db,
      ids.map((id) => tick(id, `S${id}-USD`, 10, 1e5)),
      now - 7200,
    );
    writeTickers(
      db,
      ids.slice(0, 11).map((id) => tick(id, `S${id}-USD`, 10, 1e5)),
      now,
    );
    // 品种信息只给 10 个：#11 还在行情里（不算下架），#12 两边都没有了（下架）。
    writeInstrumentInfo(
      db,
      ids.slice(0, 10).map((id) => info(id, `S${id}-USD`, "crypto")),
      now,
    );
    const settled = (id: number) =>
      (
        db
          .prepare(
            "SELECT settled FROM perps_instruments WHERE instrument_id = ?",
          )
          .get(id) as { settled: number | null }
      ).settled ?? 0;
    expect(settled(11)).toBe(0);
    expect(settled(12)).toBe(1);
    expect(readPerpsBoard(db, now).rows.map((r) => r.symbol)).not.toContain(
      "S12-USD",
    );
    // 又出现在单子里：照常更新，回到在架。
    writeInstrumentInfo(
      db,
      ids.map((id) => info(id, `S${id}-USD`, "crypto")),
      now + 86_400,
    );
    expect(settled(12)).toBe(0);
    db.close();
  });

  it("does not delist anything from a short list", () => {
    const db = openDb(":memory:");
    const now = T0 + 2 * 86_400;
    const ids = Array.from({ length: 30 }, (_, i) => i + 1);
    writeTickers(
      db,
      ids.map((id) => tick(id, `S${id}-USD`, 10, 1e5)),
      now - 7200,
    );
    // 只回了 12 行（不到在架的一半）：不拿它判下架。
    writeInstrumentInfo(
      db,
      ids.slice(0, 12).map((id) => info(id, `S${id}-USD`, "crypto")),
      now,
    );
    const n = (
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM perps_instruments WHERE COALESCE(settled, 0) = 1",
        )
        .get() as { n: number }
    ).n;
    expect(n).toBe(0);
    db.close();
  });
});

describe("categories", () => {
  it("maps upstream categories and lists the uncategorized", () => {
    expect(perpsCategoryOf("Equity", "NVDA")).toBe("equity");
    // 上游 12-18 实读的五种之一：pre_ipo（OpenAI、Stripe 这类）。
    expect(perpsCategoryOf("pre_ipo", "OPENAI")).toBe("preipo");
    expect(perpsCategoryOf("Pre-IPO", "STRIPE")).toBe("preipo");
    expect(perpsCategoryOf("rates", "X")).toBe("other");
    expect(perpsCategoryOf(null, null)).toBe("other");
    const { db, now } = seed();
    writeTickers(db, [tick(4, "NEW-USD", 1, 1)], now);
    expect(readPerpsUncategorized(db)).toEqual(["NEW-USD"]);
  });
});

describe("Z2 即将开盘", () => {
  it("opens_at 还没到的品种不进总表、不计入合计，单列在 upcoming；过了开盘时刻回到总表", () => {
    const { db, now } = seed();
    writeTickers(
      db,
      [
        tick(1, "BTC-USD", 100_000, 2e6),
        tick(2, "ETH-USD", 3_000, 6e5),
        tick(4, "H200-USD", 5, 1e5),
        tick(5, "RAMP-USD", 7, null),
      ],
      now,
    );
    writeInstrumentInfo(
      db,
      [
        info(1, "BTC-USD", "crypto"),
        info(2, "ETH-USD", "crypto"),
        { ...info(4, "H200-USD", "equity"), opensAt: now + 3600 },
        { ...info(5, "RAMP-USD", "pre_ipo"), opensAt: now + 600 },
      ],
      now,
    );
    const b = readPerpsBoard(db, now);
    expect(b.rows.map((r) => r.symbol)).toEqual(["BTC-USD", "ETH-USD"]);
    // 开盘早的在前
    expect(b.upcoming.map((r) => [r.symbol, r.opensAt])).toEqual([
      ["RAMP-USD", now + 600],
      ["H200-USD", now + 3600],
    ]);
    expect(b.upcoming[0].category).toBe("preipo");
    expect(b.kpis.oiUsd).toBe(2e6 + 6e5);
    expect(b.rows.every((r) => r.opensAt == null)).toBe(true);
    // 品种页照样能开，带开盘时刻。
    expect(readPerpsInstrument(db, "h200-usd", "7d", now)!.row.opensAt).toBe(
      now + 3600,
    );
    // RAMP 到点了：回到总表，H200 还在 upcoming。
    const later = readPerpsBoard(db, now + 600);
    expect(later.upcoming.map((r) => r.symbol)).toEqual(["H200-USD"]);
    expect(later.rows.map((r) => r.symbol)).toContain("RAMP-USD");
    expect(later.rows.find((r) => r.symbol === "RAMP-USD")!.opensAt).toBeNull();
  });
});

describe("Z2 资金费率补历史", () => {
  it("结算时刻 → 刚结束的那一期的整点小时；整点前几十毫秒也算同一期", () => {
    expect(fundingHourOf(1797609600022)).toBe(1797606000);
    expect(fundingHourOf(1797609599980)).toBe(1797606000);
  });

  it("品种页曲线：本站有费率的小时用本站的，没有的用上游结算记录补，早于本站记录的小时也补出来", () => {
    const db = openDb(":memory:");
    const h1 = T0 + 10 * 3600;
    const h0 = h1 - 3600;
    const h2 = h1 + 3600;
    writeTickers(
      db,
      [tick(1, "BTC-USD", 100, 1e6, { fundingRate: 0.0002 })],
      h1 + 60,
    );
    rollupHour(db, h1);
    writeTickers(
      db,
      [tick(1, "BTC-USD", 101, 1e6, { fundingRate: null })],
      h2 + 60,
    );
    rollupHour(db, h2);
    const at = (h: number) => (h + 3600) * 1000 + 22;
    expect(
      writeFundingHistory(db, 1, [
        { atMs: at(h0), rate: 0.0003 },
        { atMs: at(h1), rate: 0.0009 },
        { atMs: at(h2), rate: 0.0004 },
      ]),
    ).toBe(3);
    const v = readPerpsInstrument(db, "btc-usd", "7d", h2 + 3600)!;
    expect(v.points.map((p) => [p.hour, p.markClose, p.fundingRate])).toEqual([
      [h0, null, 0.0003],
      [h1, 100, 0.0002],
      [h2, 101, 0.0004],
    ]);
    expect(v.recordedSince).toBe(h1);
    expect(v.fundingHistorySince).toBe(h0);
    // 没补过的品种：fundingHistorySince 是 null，点和以前一样。
    writeTickers(db, [tick(2, "ETH-USD", 10, 1e5)], h1 + 60);
    rollupHour(db, h1);
    const eth = readPerpsInstrument(db, "eth-usd", "7d", h2 + 3600)!;
    expect(eth.fundingHistorySince).toBeNull();
    expect(eth.points).toHaveLength(1);
  });
});
