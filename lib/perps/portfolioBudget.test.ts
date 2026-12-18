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
          leverage: null,
        },
      ],
      coverage: null,
    });
    expect(parsePortfolio({ data: body }).positions).toHaveLength(1);
    expect(parsePortfolio({ equity: 0 }).positions).toEqual([]);
    expect(() => parsePortfolio([])).toThrow();
  });

  it("reads the live 12-18 shape: per-position leverage and the coverage object", () => {
    // 12-18 用网页读取工具读的一个真地址（数字截短）：文档没写 leverage 和 coverage。
    const live = {
      positions: [
        {
          instrument_id: 7,
          symbol: "ETH-USD",
          size: "29.9801",
          entry_price: "1433.70870599",
          leverage: 50,
          unrealized_pnl: "1178.2567246",
          return_on_equity: "1.3340470876",
        },
      ],
      equity: "393766.69618728817532618945966",
      coverage: {
        metadata_available: true,
        missing_instrument_ids: [],
        collateral: "configured",
      },
      timestamp: 1797608296558,
    };
    const p = parsePortfolio(live);
    expect(p.positions[0]).toMatchObject({
      instrumentId: 7,
      size: 29.9801,
      leverage: 50,
      returnOnEquity: 1.3340470876,
    });
    expect(p.coverage).toEqual({
      metadataAvailable: true,
      missingInstrumentIds: [],
    });
    expect(p.atSec).toBe(1797608296);
    const gap = parsePortfolio({
      ...live,
      coverage: {
        metadata_available: false,
        missing_instrument_ids: [3, "4", "x"],
      },
    });
    expect(gap.coverage).toEqual({
      metadataAvailable: false,
      missingInstrumentIds: [3, 4],
    });
  });
});
