import { describe, expect, it } from "vitest";
import {
  densePricePoints,
  recapCents,
  recapLead,
  recapPct,
  recapUsd,
  wonText,
} from "./recapView";

// 事件复盘页（Y28 / T18）的写法。

describe("recapView", () => {
  it("金额、价格、占比", () => {
    expect(recapUsd(48_215_000)).toBe("$48.22M");
    expect(recapUsd(-820_000)).toBe("−$820k");
    expect(recapUsd(45_600)).toBe("$45.6k");
    expect(recapUsd(950)).toBe("$950");
    expect(recapUsd(null)).toBe("—");
    expect(recapCents(0.255)).toBe("25.5¢");
    expect(recapCents(0.99)).toBe("99¢");
    expect(recapPct(0.7249)).toBe("72%");
    expect(recapPct(null)).toBe("—");
  });

  it("提前多久：72 小时以上写天", () => {
    expect(recapLead(72, "zh")).toBe("提前 3 天");
    expect(recapLead(30.4, "zh")).toBe("提前 30 小时");
    expect(recapLead(100, "en")).toBe("4d before");
  });

  it("日线补成连续的天，没有读数的天是 null", () => {
    const d0 = Date.UTC(2026, 11, 1) / 1000;
    expect(
      densePricePoints([
        { ts: d0, price: 0.3 },
        { ts: d0 + 2 * 86_400, price: 0.5 },
      ]),
    ).toEqual([
      { day: "2026-12-01", value: 0.3 },
      { day: "2026-12-02", value: null },
      { day: "2026-12-03", value: 0.5 },
    ]);
    expect(densePricePoints([])).toEqual([]);
  });

  it("赢输", () => {
    expect([wonText(1), wonText(0), wonText(null)]).toEqual(["赢", "输", "—"]);
  });
});
