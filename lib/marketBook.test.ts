import { describe, expect, it } from "vitest";
import { openDb } from "./db";
import {
  BOOK_MAX_LEVELS,
  buildMarketBook,
  parseBook,
  type ParsedBook,
} from "./marketBook";

const NOW = 1_800_000_000;

function dbWithMeta(cid: string, meta: Record<string, unknown>) {
  const db = openDb(":memory:");
  db.prepare(
    "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
  ).run(
    cid,
    JSON.stringify({
      conditionId: cid,
      volume24hr: null,
      liquidity: null,
      endDate: null,
      category: null,
      outcomePrices: [0.6, 0.4],
      feesEnabled: false,
      feeType: null,
      v: 4,
      ...meta,
    }),
    NOW - 10,
  );
  return db;
}

describe("parseBook", () => {
  it("不信来路顺序:买单从高到低、卖单从低到高,最优在前;同价合并", () => {
    // CLOB 实际是由外向内排(最优在末尾)
    const b = parseBook({
      bids: [
        { price: "0.01", size: "500" },
        { price: "0.55", size: "100" },
        { price: "0.58", size: "40" },
        { price: "0.58", size: "10" },
      ],
      asks: [
        { price: "0.99", size: "800" },
        { price: "0.62", size: "70" },
        { price: "0.60", size: "25" },
      ],
      tick_size: "0.01",
      last_trade_price: "0.59",
    });
    expect(b).not.toBeNull();
    expect(b!.bids).toEqual([
      { price: 0.58, size: 50 },
      { price: 0.55, size: 100 },
      { price: 0.01, size: 500 },
    ]);
    expect(b!.asks.map((l) => l.price)).toEqual([0.6, 0.62, 0.99]);
    expect(b!.tickSize).toBe(0.01);
    expect(b!.lastTradePrice).toBe(0.59);
  });

  it("剔掉读不懂的档;一边是空数组照样保留;形状不对是 null", () => {
    const b = parseBook({
      bids: [
        { price: "abc", size: "1" },
        { price: "0.5", size: "0" },
        { price: "1", size: "5" },
        null,
      ],
      asks: [],
    });
    expect(b).toEqual({
      bids: [],
      asks: [],
      tickSize: null,
      lastTradePrice: null,
    });
    expect(parseBook({ bids: [] })).toBeNull();
    expect(parseBook(null)).toBeNull();
    expect(parseBook("x")).toBeNull();
  });

  it("每边最多回 BOOK_MAX_LEVELS 档,留最优的那些", () => {
    const asks = Array.from({ length: BOOK_MAX_LEVELS + 50 }, (_, i) => ({
      price: String(0.5 + i / 10_000),
      size: "1",
    }));
    const b = parseBook({ bids: [], asks });
    expect(b!.asks).toHaveLength(BOOK_MAX_LEVELS);
    expect(b!.asks[0].price).toBe(0.5);
  });
});

describe("buildMarketBook", () => {
  const book: ParsedBook = {
    bids: [{ price: 0.58, size: 10 }],
    asks: [{ price: 0.6, size: 20 }],
    tickSize: 0.01,
    lastTradePrice: 0.59,
  };

  it("按结果下标取 token,读一次盘口;带回结果名", async () => {
    const cid = "0x" + "a1".repeat(32);
    const db = dbWithMeta(cid, {
      closed: false,
      outcomes: ["Yes", "No"],
      clobTokenIds: ["tok-yes-a1", "tok-no-a1"],
    });
    const asked: string[] = [];
    const out = await buildMarketBook(db, cid, 1, {
      nowSec: NOW,
      fetch: async (t) => {
        asked.push(t);
        return book;
      },
    });
    expect(asked).toEqual(["tok-no-a1"]);
    expect(out).toMatchObject({
      conditionId: cid,
      outcomeIndex: 1,
      outcome: "No",
      outcomes: ["Yes", "No"],
      closed: false,
      bids: book.bids,
      asks: book.asks,
      fetchedAt: NOW,
    });
    db.close();
  });

  it("已结算的不读上游;没有这个结果是 400", async () => {
    const cid = "0x" + "b2".repeat(32);
    const db = dbWithMeta(cid, {
      closed: true,
      outcomes: ["Yes", "No"],
      clobTokenIds: ["tok-yes-b2", "tok-no-b2"],
    });
    let calls = 0;
    const fetch = async () => {
      calls++;
      return book;
    };
    const out = await buildMarketBook(db, cid, 0, { nowSec: NOW, fetch });
    expect(calls).toBe(0);
    expect(out).toMatchObject({ closed: true, bids: [], asks: [] });
    expect(await buildMarketBook(db, cid, 3, { nowSec: NOW, fetch })).toEqual({
      error: "no such outcome",
      status: 400,
    });
    db.close();
  });
});
