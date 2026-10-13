import { describe, expect, it } from "vitest";
import { simulateBookSell } from "./fill";

const FEE = {
  feesEnabled: true,
  schedule: { exponent: 1, rate: 0.07, takerOnly: true, rebateRate: 0.2 },
};

describe("simulateBookSell", () => {
  it("从买一向下逐档吃单:60 股吃 0.10×40 + 0.09×20,均价加权,费用逐档按 shares×rate×p(1−p)", () => {
    const f = simulateBookSell(
      [{ price: 0.1, size: 40 }, { price: 0.09, size: 100 }],
      60,
      FEE,
    );
    expect(f).not.toBeNull();
    expect(f!.sharesSold).toBe(60);
    expect(f!.proceeds).toBeCloseTo(4 + 1.8, 9);
    expect(f!.avgPrice).toBeCloseTo(5.8 / 60, 9);
    // 40×0.07×0.10×0.90 + 20×0.07×0.09×0.91
    expect(f!.fee).toBeCloseTo(0.252 + 0.11466, 9);
    expect(f!.levels).toBe(2);
    expect(f!.partial).toBe(false);
  });

  it("买盘不足 → 部分成交,partial=true,只卖得到的部分", () => {
    const f = simulateBookSell([{ price: 0.1, size: 15 }], 20, FEE);
    expect(f!.sharesSold).toBe(15);
    expect(f!.partial).toBe(true);
    expect(f!.proceeds).toBeCloseTo(1.5, 9);
  });

  it("不信来路顺序:升序给的买盘照样先吃最高价", () => {
    const f = simulateBookSell([{ price: 0.05, size: 100 }, { price: 0.1, size: 100 }], 20, FEE);
    expect(f!.avgPrice).toBeCloseTo(0.1, 9);
    expect(f!.levels).toBe(1);
  });

  it("费率关闭费为 0;费率未知费为 null(不是 0)", () => {
    expect(simulateBookSell([{ price: 0.1, size: 100 }], 20, { feesEnabled: false, schedule: null })!.fee).toBe(0);
    expect(simulateBookSell([{ price: 0.1, size: 100 }], 20, { feesEnabled: true, schedule: null })!.fee).toBeNull();
  });

  it("空簿或非正股数 → null", () => {
    expect(simulateBookSell([], 20, FEE)).toBeNull();
    expect(simulateBookSell([{ price: 0.1, size: 1 }], 0, FEE)).toBeNull();
  });
});
