import { describe, expect, it } from "vitest";
import { agoText, firstTradeText, pathSummary } from "./newView";

const t = (zh: string, p: Record<string, string | number> = {}) =>
  zh.replace(/\{(\w+)\}/g, (_, k) => String(p[k] ?? ""));

describe("newView", () => {
  it("agoText", () => {
    expect(agoText(20, t)).toBe("1 分钟前");
    expect(agoText(1500, t)).toBe("25 分钟前");
    expect(agoText(5 * 3600 + 100, t)).toBe("5 小时前");
  });

  it("firstTradeText", () => {
    expect(
      firstTradeText(
        {
          ts: 1300,
          usd: 25_000,
          wallet: "0x1",
          side: "BUY",
          outcome: "Yes",
          price: 0.425,
          smart: false,
          fresh: true,
        },
        1000,
        t,
      ),
    ).toBe("上线 5 分钟 · 买 Yes $25K @ 42.5¢");
    expect(
      firstTradeText(
        {
          ts: 1000 + 7300,
          usd: 1_200_000,
          wallet: null,
          side: "SELL",
          outcome: null,
          price: null,
          smart: true,
          fresh: false,
        },
        1000,
        t,
      ),
    ).toBe("上线 2 小时 · 卖 $1.2M");
  });

  it("pathSummary", () => {
    expect(pathSummary(null)).toBeNull();
    expect(pathSummary([null, null])).toBeNull();
    expect(pathSummary([null, 0.4, 0.41, null, 0.455])).toEqual({
      from: "40¢",
      to: "45.5¢",
    });
  });
});
