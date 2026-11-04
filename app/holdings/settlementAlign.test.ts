import { describe, expect, it } from "vitest";
import { majorSideIndex } from "./settlementAlign";

describe("majorSideIndex", () => {
  it("一边有人持仓:就是那一边", () => {
    expect(majorSideIndex([{ outcomeIndex: 1, walletCount: 3 }])).toBe(1);
  });

  it("两边都有人:人多的那一边", () => {
    expect(
      majorSideIndex([
        { outcomeIndex: 0, walletCount: 5 },
        { outcomeIndex: 1, walletCount: 2 },
      ]),
    ).toBe(0);
  });

  it("两边人数一样多:没有人多的一边,不比", () => {
    // 排序时人数相同按市值排,排在上面的不等于人多。
    expect(
      majorSideIndex([
        { outcomeIndex: 1, walletCount: 3 },
        { outcomeIndex: 0, walletCount: 3 },
      ]),
    ).toBeNull();
  });

  it("没有任何一边:不比", () => {
    expect(majorSideIndex([])).toBeNull();
  });
});
