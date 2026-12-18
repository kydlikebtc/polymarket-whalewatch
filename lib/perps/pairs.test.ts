import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import {
  computePairs,
  editPairsOverride,
  eventsForPerp,
  matchPair,
  perpsForEvent,
  readPairsOverride,
  readPairsResearch,
  type PerpsPairInstrument,
} from "./pairs";
import {
  writeInstrumentInfo,
  writeLeaderboardDay,
  writePositionsRound,
  writeTickers,
} from "./store";

// 预测盘和永续联动的配对规则（T33）：三类关键词规则、不该配上的反例、手工覆盖优先、两边的读数、调研卡。

const inst = (
  display: string,
  baseAsset: string | null = display,
  preIpo = false,
): PerpsPairInstrument => ({
  slug: `${display.toLowerCase()}-usd`,
  display,
  baseAsset,
  preIpo,
});
const BTC = inst("BTC");
const ETH = inst("ETH");
const SOL = inst("SOL");
const GOLD = inst("XAU");
const OIL = inst("WTI");
const SPX = inst("SPX");
const SPACEX = inst("SPACEX", "SPACEX", true);
const TSLA = inst("TSLA");

describe("matchPair", () => {
  it("pairs crypto price ladders and up/down markets with the same coin", () => {
    expect(matchPair("Bitcoin above ___ on December 31?", BTC)).toBe("crypto");
    expect(matchPair("What price will Bitcoin hit in 2026?", BTC)).toBe(
      "crypto",
    );
    expect(matchPair("Ethereum Up or Down - December 18, 9AM ET", ETH)).toBe(
      "crypto",
    );
    expect(matchPair("Will SOL reach $300 by March?", SOL)).toBe("crypto");
    expect(matchPair("Solana price on Friday?", SOL)).toBe("crypto");
  });

  it("does not pair crypto markets that are not about the price, or the wrong coin", () => {
    expect(matchPair("Bitcoin ETF approved by June?", BTC)).toBeNull();
    expect(
      matchPair("Will MicroStrategy sell Bitcoin in 2026?", BTC),
    ).toBeNull();
    expect(matchPair("Ethereum above $4,000 on Friday?", BTC)).toBeNull();
    expect(matchPair("Bitcoin above $100k on Friday?", ETH)).toBeNull();
    // 代号要大写、要是整词：「sol」「whether」「Solstice」都不算。
    expect(matchPair("Will the sol price of tickets rise?", SOL)).toBeNull();
    expect(
      matchPair("Will it snow on the Solstice above 5 inches?", SOL),
    ).toBeNull();
    expect(matchPair("Whether the price of eggs goes up", ETH)).toBeNull();
  });

  it("pairs oil, gold and the S&P only on price markets", () => {
    expect(matchPair("Crude Oil (CL) above $80 end of June?", OIL)).toBe(
      "macro",
    );
    expect(matchPair("WTI price on Friday?", OIL)).toBe("macro");
    expect(matchPair("Gold (GC) above $3,000 end of year?", GOLD)).toBe(
      "macro",
    );
    expect(matchPair("S&P 500 Up or Down on Monday?", SPX)).toBe("macro");
    expect(matchPair("SPX close above 6,500 on Dec 31?", SPX)).toBe("macro");
    expect(matchPair("Will USA win the most gold medals?", GOLD)).toBeNull();
    expect(matchPair("Gold Glove winner 2026: high votes?", GOLD)).toBeNull();
    expect(matchPair("Will Saudi Arabia cut oil production?", OIL)).toBeNull();
    expect(matchPair("Will the S&P downgrade US debt?", SPX)).toBeNull();
    expect(matchPair("Gold above $3,000?", OIL)).toBeNull();
  });

  it("pairs Pre-IPO perps with listing and valuation markets by company name", () => {
    expect(matchPair("SpaceX IPO before 2027?", SPACEX)).toBe("preipo");
    expect(matchPair("SpaceX valuation above $500B?", SPACEX)).toBe("preipo");
    expect(matchPair("Will SpaceX land on Mars in 2026?", SPACEX)).toBeNull();
    expect(matchPair("SpaceXYZ IPO before 2027?", SPACEX)).toBeNull();
    // 不是 Pre-IPO 的股票：「Tesla market cap」也不配（规格只配三类）。
    expect(matchPair("TSLA market cap above $2T?", TSLA)).toBeNull();
  });
});

const NOW = 1_797_465_600;

function seeded() {
  const db = openDb(":memory:");
  const tick = (id: number, symbol: string, mark: number) => ({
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
    fundingRate: 0.0001 * id,
    nextFundingSec: null,
    atSec: NOW,
  });
  writeTickers(
    db,
    [
      tick(1, "BTC-USDC", 95_000),
      tick(2, "XAU-USDC", 2_650),
      tick(3, "OLD-USDC", 1),
    ],
    NOW,
  );
  writeInstrumentInfo(
    db,
    [
      [1, "BTC-USDC", "BTC", "crypto", false],
      [2, "XAU-USDC", "XAU", "commodity", false],
      [3, "OLD-USDC", "BTC", "crypto", true],
    ].map(([id, symbol, base, category, settled]) => ({
      instrumentId: id as number,
      symbol: symbol as string,
      category: category as string,
      displaySymbol: base as string,
      baseAsset: base as string,
      maxLeverage: 20,
      riskTiers: [],
      fundingIntervalSec: 3600,
      isolatedOnly: false,
      closeOnly: false,
      settled: settled as boolean,
    })),
    NOW,
  );
  const ins = db.prepare(
    `INSERT INTO market_latest (condition_id, rank, seen_at, slug, title, event_slug, event_title)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  ins.run(
    "0x1",
    1,
    NOW,
    "m1",
    "Bitcoin above 100k?",
    "bitcoin-above-on-dec-31",
    "Bitcoin above ___ on December 31?",
  );
  ins.run(
    "0x2",
    2,
    NOW,
    "m2",
    "Bitcoin above 110k?",
    "bitcoin-above-on-dec-31",
    "Bitcoin above ___ on December 31?",
  );
  ins.run(
    "0x3",
    3,
    NOW,
    "m3",
    "Gold above 3k?",
    "gold-above-end-of-year",
    "Gold (GC) above ___ end of year?",
  );
  ins.run(
    "0x4",
    4,
    NOW,
    "m4",
    "Most gold medals",
    "olympics-gold-medals",
    "Which country wins the most gold medals?",
  );
  ins.run(
    "0x5",
    5,
    NOW,
    "m5",
    "Fed cut?",
    "fed-decision-january",
    "Fed decision in January?",
  );
  return db;
}

describe("Pre-IPO pairs from the upstream category", () => {
  it("pairs a pre_ipo instrument (category read 12-18) with a listing market naming the company", () => {
    const db = seeded();
    writeTickers(
      db,
      [
        {
          instrumentId: 104,
          symbol: "OPENAI-USD",
          indexPrice: 1,
          markPrice: 1,
          lastPrice: 1,
          midPrice: 1,
          openInterest: null,
          openInterestUsd: null,
          longCount: null,
          shortCount: null,
          fundingRate: null,
          nextFundingSec: null,
          atSec: NOW,
        },
      ],
      NOW,
    );
    writeInstrumentInfo(
      db,
      [
        {
          instrumentId: 104,
          symbol: "OPENAI-USD",
          category: "pre_ipo",
          displaySymbol: "OPENAI-USD",
          baseAsset: "OPENAI",
          maxLeverage: 3,
          riskTiers: [],
          fundingIntervalSec: 3600,
          isolatedOnly: true,
          closeOnly: false,
          settled: false,
        },
      ],
      NOW,
    );
    db.prepare(
      `INSERT INTO market_latest (condition_id, rank, seen_at, slug, title, event_slug, event_title)
       VALUES ('0x9', 9, ?, 'm9', 'OpenAI IPO before 2027?', 'openai-ipo-before-2027', 'OpenAI IPO before 2027?')`,
    ).run(NOW);
    expect(computePairs(db).filter((p) => p.perpSlug === "openai-usd")).toEqual(
      [
        expect.objectContaining({
          eventSlug: "openai-ipo-before-2027",
          kind: "preipo",
          source: "rule",
        }),
      ],
    );
    db.close();
  });
});

describe("computePairs and the two readers", () => {
  it("pairs from the rules, skips settled instruments, and lets manual edits win", () => {
    const db = seeded();
    const auto = computePairs(db);
    expect(auto.map((p) => [p.eventSlug, p.perpSlug, p.source])).toEqual([
      ["bitcoin-above-on-dec-31", "btc-usdc", "rule"],
      ["gold-above-end-of-year", "xau-usdc", "rule"],
    ]);
    expect(perpsForEvent(db, "bitcoin-above-on-dec-31")).toEqual([
      {
        slug: "btc-usdc",
        display: "BTC",
        markPrice: 95_000,
        fundingRate: 0.0001,
        fundingIntervalSec: 3600,
      },
    ]);
    // 没有配对：空数组（页面不出空的链接条）。
    expect(perpsForEvent(db, "fed-decision-january")).toEqual([]);
    expect(eventsForPerp(db, "xau-usdc")).toEqual([
      {
        eventSlug: "gold-above-end-of-year",
        title: "Gold (GC) above ___ end of year?",
      },
    ]);

    editPairsOverride(
      db,
      "remove",
      { eventSlug: "gold-above-end-of-year", perpSlug: "xau-usdc" },
      NOW,
    );
    editPairsOverride(
      db,
      "add",
      { eventSlug: "FED-decision-january", perpSlug: "btc-usdc" },
      NOW,
    );
    // 两边有一边不在了的手工配对不出现。
    editPairsOverride(
      db,
      "add",
      { eventSlug: "gone-event", perpSlug: "btc-usdc" },
      NOW,
    );
    const ov = readPairsOverride(db);
    expect(ov.remove).toHaveLength(1);
    expect(ov.add).toHaveLength(2);
    const after = computePairs(db);
    expect(after.map((p) => [p.eventSlug, p.perpSlug, p.source])).toEqual([
      ["bitcoin-above-on-dec-31", "btc-usdc", "rule"],
      ["fed-decision-january", "btc-usdc", "manual"],
    ]);
    expect(eventsForPerp(db, "xau-usdc")).toEqual([]);
    expect(perpsForEvent(db, "fed-decision-january")).toHaveLength(1);

    // reset 回到规则；没变就不再记 config_history。
    editPairsOverride(
      db,
      "reset",
      { eventSlug: "gold-above-end-of-year", perpSlug: "xau-usdc" },
      NOW,
    );
    expect(eventsForPerp(db, "xau-usdc")).toHaveLength(1);
    const n = (
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM config_history WHERE key = 'perps_pairs_override'",
        )
        .get() as { n: number }
    ).n;
    editPairsOverride(
      db,
      "reset",
      { eventSlug: "gold-above-end-of-year", perpSlug: "xau-usdc" },
      NOW,
    );
    expect(
      (
        db
          .prepare(
            "SELECT COUNT(*) AS n FROM config_history WHERE key = 'perps_pairs_override'",
          )
          .get() as { n: number }
      ).n,
    ).toBe(n);
    // 坏的 slug 不收。
    editPairsOverride(
      db,
      "add",
      { eventSlug: "bad slug!", perpSlug: "btc-usdc" },
      NOW,
    );
    expect(readPairsOverride(db).add).toHaveLength(2);
  });
});

describe("readPairsResearch", () => {
  it("counts perps accounts that also sit in the wallet table and the smart pool", () => {
    const db = seeded();
    const pos = (account: string) => ({
      rank: 1,
      account,
      side: "long" as const,
      size: 1,
      entryPrice: 1,
      notional: 1,
      unrealizedPnl: 0,
      leverage: 2,
    });
    writePositionsRound(db, NOW, [
      { instrumentId: 1, total: 2, rows: [pos("0xaa"), pos("0xbb")] },
    ]);
    writeLeaderboardDay(
      db,
      "2026-12-17",
      [
        {
          rank: 1,
          account: "0xBB",
          pnl: 1,
          roi: 1,
          notional: 1,
          accountValue: 1,
        },
        {
          rank: 2,
          account: "0xcc",
          pnl: 1,
          roi: 1,
          notional: 1,
          accountValue: 1,
        },
      ],
      NOW,
    );
    for (const w of ["0xaa", "0xdd"])
      db.prepare(
        "INSERT INTO wallet_stats (wallet, fetched_at) VALUES (?, ?)",
      ).run(w, NOW);
    db.prepare("INSERT INTO smart_wallets (address, score) VALUES (?, 1)").run(
      "0xCC",
    );
    expect(readPairsResearch(db)).toEqual({
      perpsAccounts: 3,
      inWallets: 1,
      inPool: 1,
      walletsTotal: 2,
      poolTotal: 1,
    });
  });
});
