import { describe, expect, it } from "vitest";
import {
  OI_MIN_CHANGE_USD,
  OI_MIN_VOLUME_USD,
  OI_NEW_MONEY_RATIO,
  OI_TURNOVER_RATIO,
  oiReading,
} from "./oiRules";

describe("oiReading", () => {
  const V = 100_000; // 成交够大,按比值判

  it("splits on the ratio when the day's volume is big enough", () => {
    expect(oiReading(V * OI_NEW_MONEY_RATIO, V)).toBe("new_money");
    expect(oiReading(V * 1.6, V)).toBe("new_money"); // 比值可以超过 100%
    expect(oiReading(V * 0.49, V)).toBe("mixed");
    expect(oiReading(V * OI_TURNOVER_RATIO, V)).toBe("mixed");
    expect(oiReading(V * 0.09, V)).toBe("turnover");
    expect(oiReading(0, V)).toBe("turnover");
    expect(oiReading(-V * 0.09, V)).toBe("turnover");
    expect(oiReading(-V * OI_TURNOVER_RATIO, V)).toBe("mixed");
    expect(oiReading(-V * 0.49, V)).toBe("mixed");
    expect(oiReading(-V * OI_NEW_MONEY_RATIO, V)).toBe("outflow");
  });

  it("the volume floor is inclusive", () => {
    expect(oiReading(OI_MIN_VOLUME_USD, OI_MIN_VOLUME_USD)).toBe("new_money");
    expect(oiReading(0, OI_MIN_VOLUME_USD)).toBe("turnover");
  });

  it("below the volume floor only a big enough change is read, by its direction", () => {
    const thin = OI_MIN_VOLUME_USD - 1;
    expect(oiReading(OI_MIN_CHANGE_USD, thin)).toBe("new_money");
    expect(oiReading(-OI_MIN_CHANGE_USD, thin)).toBe("outflow");
    expect(oiReading(OI_MIN_CHANGE_USD - 1, thin)).toBeNull();
    expect(oiReading(0, thin)).toBeNull();
    // 那天没有单笔 ≥$2k 的成交(市场日聚合里没有行)
    expect(oiReading(50_000, null)).toBe("new_money");
    expect(oiReading(-50_000, null)).toBe("outflow");
    expect(oiReading(5_000, null)).toBeNull();
  });
});
