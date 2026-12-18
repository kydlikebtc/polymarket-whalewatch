import { describe, expect, it } from "vitest";
import { PortfolioBudget } from "./portfolioBudget";
import { parsePortfolio } from "./client";

describe("PortfolioBudget", () => {
  it("gives the page 30 a minute and the false check only the first 20", () => {
    const b = new PortfolioBudget();
    const t = 1_800_000_000_000;
    for (let i = 0; i < 20; i++) expect(b.take("check", t)).toBe(true);
    expect(b.take("check", t)).toBe(false);
    for (let i = 0; i < 10; i++) expect(b.take("page", t)).toBe(true);
    expect(b.take("page", t)).toBe(false);
    expect(b.usedThisMinute(t)).toBe(30);
    // 下一分钟重新数。
    expect(b.take("check", t + 60_000)).toBe(true);
    expect(b.retryAfterSec(t + 15_000)).toBe(45);
  });
});

describe("parsePortfolio", () => {
  it("reads signed sizes and the ms timestamp, also under data", () => {
    const body = {
      equity: "1200.5",
      timestamp: 1_800_000_000_000,
      positions: [
        {
          instrument_id: 1,
          symbol: "BTC-USD",
          size: "-0.5",
          entry_price: "98000",
          unrealized_pnl: "12",
        },
        "junk",
      ],
    };
    const p = parsePortfolio(body);
    expect(p).toEqual({
      equity: 1200.5,
      atSec: 1_800_000_000,
      positions: [
        {
          instrumentId: 1,
          symbol: "BTC-USD",
          size: -0.5,
          entryPrice: 98000,
          unrealizedPnl: 12,
          returnOnEquity: null,
        },
      ],
    });
    expect(parsePortfolio({ data: body }).positions).toHaveLength(1);
    expect(parsePortfolio({ equity: 0 }).positions).toEqual([]);
    expect(() => parsePortfolio([])).toThrow();
  });
});
