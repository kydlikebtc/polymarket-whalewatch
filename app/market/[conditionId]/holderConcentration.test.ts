import { describe, expect, it } from "vitest";
import {
  holderConcentration,
  rankTicks,
  TOP_K,
  type ConcHolder,
} from "./holderConcentration";

const list = (shares: number[], price = 0.5): ConcHolder[] =>
  shares.map((s, i) => ({ rank: i + 1, shares: s, valueUsd: s * price }));

describe("holderConcentration", () => {
  it("按名次累加份额;前 10 名单独给出", () => {
    // 前 10 名每人 10 份,后 20 名每人 5 份:前 10 名占 100 / 200
    const yes = list([...Array(10).fill(10), ...Array(20).fill(5)], 0.7);
    const no = list([40, 30, 20, 10], 0.3);
    const c = holderConcentration([
      { label: "Yes", holders: yes },
      { label: "No", holders: no },
    ]);
    expect(c.ranks).toBe(30);
    const [y, n] = c.curves;
    expect(y.n).toBe(30);
    expect(y.cum[0]).toBeCloseTo(10 / 200);
    expect(y.cum[TOP_K - 1]).toBeCloseTo(0.5);
    expect(y.topK).toBeCloseTo(0.5);
    expect(y.cum[29]).toBe(1);
    // 不到 11 人:前 10 名就是全部,不单独写
    expect(n.cum).toEqual([0.4, 0.7, 0.9, 1]);
    expect(n.topK).toBeNull();
  });

  it("两边对比:市值按现价、份额照加;没现价的人数单独数", () => {
    const yes = list([100, 50], 0.8);
    const no: ConcHolder[] = [
      { rank: 1, shares: 120, valueUsd: 24 },
      { rank: 2, shares: 30, valueUsd: null },
    ];
    const c = holderConcentration([
      { label: "Yes", holders: yes },
      { label: "No", holders: no },
    ]);
    expect(c.compare).not.toBeNull();
    const [a, b] = c.compare!;
    expect(a).toMatchObject({ label: "Yes", shares: 150, valueMissing: 0 });
    expect(a.valueUsd).toBeCloseTo(120);
    expect(b).toMatchObject({
      label: "No",
      shares: 150,
      valueUsd: 24,
      valueMissing: 1,
    });
  });

  it("不是正好两边、或者一边是空的,不比;零份额和乱序都收拾好", () => {
    const one = holderConcentration([{ label: "Yes", holders: list([5, 5]) }]);
    expect(one.compare).toBeNull();
    expect(one.curves).toHaveLength(1);
    const empty = holderConcentration([
      { label: "Yes", holders: list([5]) },
      { label: "No", holders: [{ rank: 1, shares: 0, valueUsd: 0 }] },
    ]);
    expect(empty.compare).toBeNull();
    expect(empty.curves.map((c) => c.label)).toEqual(["Yes"]);
    const noFirst = holderConcentration([
      { label: "Yes", holders: [] },
      { label: "No", holders: list([5]) },
    ]);
    // 颜色跟着它在两边里的位置走,不跟着画出来的顺序
    expect(noFirst.curves.map((c) => c.side)).toEqual([1]);
    const shuffled = holderConcentration([
      {
        label: "Yes",
        holders: [
          { rank: 2, shares: 1, valueUsd: 1 },
          { rank: 1, shares: 3, valueUsd: 3 },
        ],
      },
    ]);
    expect(shuffled.curves[0].cum).toEqual([0.75, 1]);
  });

  it("横轴写第 1、10、25、50、100 名,画不到的不写", () => {
    expect(rankTicks(100)).toEqual([0, 9, 24, 49, 99]);
    expect(rankTicks(30)).toEqual([0, 9, 24]);
    expect(rankTicks(4)).toEqual([0]);
  });
});
