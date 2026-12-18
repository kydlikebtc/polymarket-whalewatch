import { describe, expect, it } from "vitest";
import {
  ladderNumberText,
  medianText,
  perpComparable,
  rungFor,
  sumDevText,
} from "./ladderView";

// 事件页隐含分布（T35）的纯函数：门槛写法、中位数和永续现价落在哪一格。

const t = (zh: string, p?: Record<string, string | number>) =>
  zh.replace(/\{(\w+)\}/g, (_, k) => String(p?.[k] ?? ""));
const rung = (cid: string, lo: number | null, hi: number | null) => ({
  conditionId: cid,
  label: cid,
  lo,
  hi,
  price: null,
  price24: null,
  bid: null,
  ask: null,
});

describe("ladderView", () => {
  it("门槛：千以上千分位不带小数，小的最多两位", () => {
    expect(ladderNumberText(91714.29)).toBe("91,714");
    expect(ladderNumberText(3.737805)).toBe("3.74");
    expect(ladderNumberText(null)).toBe("—");
  });

  it("中位数落在一头时写低于 / 高于", () => {
    expect(medianText(90000, "below", t)).toBe("低于 90,000");
    expect(medianText(4, "above", t)).toBe("高于 4");
    expect(medianText(null, null, t)).toBe("—");
  });

  it("区间盘找 [lo, hi) 那格，开区间算无穷；阈值盘找最近的门槛", () => {
    const range = {
      kind: "range" as const,
      rungs: [
        rung("a", null, 3.5),
        rung("b", 3.5, 3.75),
        rung("c", 3.75, null),
      ],
    };
    expect(rungFor(range, 3.2)).toBe("a");
    expect(rungFor(range, 3.75)).toBe("c");
    expect(rungFor(range, null)).toBeNull();
    const up = {
      kind: "up" as const,
      rungs: [rung("x", 90_000, 90_000), rung("y", 95_000, 95_000)],
    };
    expect(rungFor(up, 94_574)).toBe("y");
    expect(rungFor(up, 91_000)).toBe("x");
  });

  it("永续现价和门槛不在一个量级时不标；加总偏离写成带符号的百分点", () => {
    const up = {
      rungs: [rung("x", 90_000, 90_000), rung("y", 120_000, 120_000)],
    };
    expect(perpComparable(up, 94_574)).toBe(true);
    expect(perpComparable(up, 3_200)).toBe(false);
    expect(perpComparable(up, null)).toBe(false);
    expect(sumDevText(0.02)).toBe("+2.0");
    expect(sumDevText(-0.015)).toBe("−1.5");
  });
});
