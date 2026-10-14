import { describe, expect, it } from "vitest";
import {
  EMPTY_BOOK,
  applyLastTrade,
  applyPriceChange,
  fromSnapshot,
} from "./bookState";

describe("bookState", () => {
  it("快照:上游最优档在数组末尾,解析后 bids 降序、asks 升序,best 取首档", () => {
    const b = fromSnapshot({
      bids: [{ price: "0.01", size: "7968.9" }, { price: "0.1", size: "798.4" }, { price: "0.14", size: "638" }],
      asks: [{ price: "0.99", size: "100" }, { price: "0.15", size: "50" }],
      timestamp: "1791878513249",
    });
    expect(b.bids.map((l) => l.price)).toEqual([0.14, 0.1, 0.01]);
    expect(b.asks.map((l) => l.price)).toEqual([0.15, 0.99]);
    expect(b.bestBid).toBe(0.14);
    expect(b.bestAsk).toBe(0.15);
    expect(b.tsMs).toBe(1791878513249);
    expect(b.lastTrade).toBeNull();
  });

  it("快照丢弃非法档(NaN / 非正),空簿 best 为 null,保留上一次 lastTrade", () => {
    const prev = applyLastTrade(EMPTY_BOOK, "0.12", 5);
    const b = fromSnapshot({ bids: [{ price: "x", size: "1" }, { price: "0.1", size: "0" }], asks: [] }, prev);
    expect(b.bids).toEqual([]);
    expect(b.bestBid).toBeNull();
    expect(b.lastTrade).toBe(0.12);
  });

  it("price_change:BUY 侧按新总量改档,size 0 删档,best_bid/best_ask 字段优先", () => {
    const b0 = fromSnapshot({ bids: [{ price: "0.1", size: "100" }, { price: "0.09", size: "50" }], asks: [] });
    const b1 = applyPriceChange(b0, { price: "0.1", size: "40", side: "BUY", best_bid: "0.1", best_ask: "0.11" }, 10);
    expect(b1.bids).toEqual([{ price: 0.1, size: 40 }, { price: 0.09, size: 50 }]);
    expect(b1.bestAsk).toBe(0.11);
    const b2 = applyPriceChange(b1, { price: "0.1", size: "0", side: "BUY", best_bid: "0.09", best_ask: "0.11" }, 11);
    expect(b2.bids).toEqual([{ price: 0.09, size: 50 }]);
    expect(b2.bestBid).toBe(0.09);
    expect(b2.tsMs).toBe(11);
  });

  it("best_bid 低于本地首档时,高于 best_bid 的陈旧买档被丢弃(宁可少档,不可多档)", () => {
    const b0 = fromSnapshot({ bids: [{ price: "0.12", size: "100" }, { price: "0.08", size: "50" }], asks: [] });
    const b1 = applyPriceChange(b0, { price: "0.05", size: "10", side: "BUY", best_bid: "0.08", best_ask: "0.1" }, 1);
    expect(b1.bids.map((l) => l.price)).toEqual([0.08, 0.05]);
    expect(b1.bestBid).toBe(0.08);
  });

  it("best_bid 显式为 0 = 买盘为空:买档清空、bestBid null;缺失则不动买档;best_ask 为 1 = 空卖盘", () => {
    const b0 = fromSnapshot({ bids: [{ price: "0.35", size: "100" }, { price: "0.18", size: "50" }], asks: [{ price: "0.4", size: "1" }] });
    const empty = applyPriceChange(b0, { price: "0.5", size: "0", side: "BUY", best_bid: "0", best_ask: "1" }, 1);
    expect(empty.bids).toEqual([]);
    expect(empty.bestBid).toBeNull();
    expect(empty.asks).toEqual([]);
    expect(empty.bestAsk).toBeNull();
    const missing = applyPriceChange(b0, { price: "0.2", size: "5", side: "BUY" }, 2);
    expect(missing.bids.map((l) => l.price)).toEqual([0.35, 0.2, 0.18]);
    expect(missing.bestBid).toBe(0.35);
  });

  it("SELL 侧改 asks,不碰 bids;非法 price_change 原样返回", () => {
    const b0 = fromSnapshot({ bids: [{ price: "0.1", size: "1" }], asks: [{ price: "0.2", size: "1" }] });
    const b1 = applyPriceChange(b0, { price: "0.15", size: "3", side: "SELL" }, 1);
    expect(b1.asks.map((l) => l.price)).toEqual([0.15, 0.2]);
    expect(b1.bids).toEqual(b0.bids);
    expect(applyPriceChange(b0, { price: "nope", size: "1", side: "BUY" }, 2)).toBe(b0);
  });

  it("last_trade_price 只改 lastTrade 与 tsMs", () => {
    const b = applyLastTrade(EMPTY_BOOK, "0.999", 7);
    expect(b.lastTrade).toBe(0.999);
    expect(b.tsMs).toBe(7);
    expect(applyLastTrade(b, "0", 8)).toBe(b);
  });
});
