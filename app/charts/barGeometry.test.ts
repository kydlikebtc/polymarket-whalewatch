import { describe, expect, it } from "vitest";
import {
  amountPct,
  columnScale,
  dumbbellLayout,
  maxAbsOf,
  rateBar,
  sharePct,
  signedBar,
  splitParts,
  waterfallRows,
} from "./barGeometry";

describe("amountPct", () => {
  it("按 value ÷ max;很小也给一点;没读数是 null,0 是 0", () => {
    expect(amountPct(50, 200)).toBe(25);
    expect(amountPct(1, 10_000)).toBe(1.5);
    expect(amountPct(300, 200)).toBe(100);
    expect(amountPct(null, 200)).toBeNull();
    expect(amountPct(0, 200)).toBe(0);
    expect(amountPct(5, 0)).toBe(0);
  });
});

describe("signedBar", () => {
  it("往右是正、往左是负,两边同一个刻度", () => {
    expect(signedBar(5, 10)).toEqual({ left: 50, width: 25, sign: 1 });
    expect(signedBar(-10, 10)).toEqual({ left: 0, width: 50, sign: -1 });
    expect(signedBar(-0.001, 10)).toEqual({ left: 49, width: 1, sign: -1 });
  });

  it("0 是宽 0 的灰线;没读数是 null", () => {
    expect(signedBar(0, 10)).toEqual({ left: 50, width: 0, sign: 0 });
    expect(signedBar(null, 10)).toBeNull();
  });

  it("maxAbsOf 取绝对值最大的,跳过 null", () => {
    expect(maxAbsOf([3, -7, null, 2])).toBe(7);
    expect(maxAbsOf([null])).toBe(0);
  });
});

describe("dumbbellLayout", () => {
  it("按读数撑开取整;两个点和中间那一段", () => {
    const L = dumbbellLayout([
      { a: 40, b: 50 },
      { a: 62, b: null },
    ]);
    expect(L.domain.lo).toBeLessThanOrEqual(40);
    expect(L.domain.hi).toBeGreaterThanOrEqual(62);
    const r = L.rows[0];
    expect(r.segLeft).toBe(r.a);
    expect(r.segWidth).toBeCloseTo((r.b as number) - (r.a as number));
    expect(L.rows[1]).toMatchObject({ b: null, segLeft: null, segWidth: null });
  });

  it("给死的范围照用,刻度落在里面", () => {
    const L = dumbbellLayout([{ a: 40, b: 47 }], { min: 0, max: 100 });
    expect(L.domain).toMatchObject({ lo: 0, hi: 100 });
    expect(L.rows[0]).toMatchObject({ a: 40, b: 47, segLeft: 40, segWidth: 7 });
    expect(L.ticks.map((t) => t.pct)).toEqual([0, 25, 50, 75, 100]);
  });
});

describe("sharePct", () => {
  it("0–1 的份额,刻度固定;超出夹到两头,很小也给一点,没读数是 null", () => {
    expect(sharePct(0.62)).toBe(62);
    expect(sharePct(1.2)).toBe(100);
    expect(sharePct(0.001)).toBe(1.5);
    expect(sharePct(0)).toBe(0);
    expect(sharePct(-0.1)).toBe(0);
    expect(sharePct(null)).toBeNull();
    expect(sharePct(Number.NaN)).toBeNull();
  });
});

describe("splitParts", () => {
  it("两段加起来 100", () => {
    expect(splitParts(3, 1)).toEqual({ a: 75, b: 25 });
    expect(splitParts(1, 2)).toEqual({ a: 33.3, b: 66.7 });
  });

  it("有一边是 0 就是一整段;很小的一边也给一点", () => {
    expect(splitParts(5, 0)).toEqual({ a: 100, b: 0 });
    expect(splitParts(0, 5)).toEqual({ a: 0, b: 100 });
    expect(splitParts(1, 999)).toEqual({ a: 4, b: 96 });
    expect(splitParts(999, 1)).toEqual({ a: 96, b: 4 });
  });

  it("有一边没读数、两边都是 0:判不了,不画(不是一半一半)", () => {
    expect(splitParts(null, 5)).toBeNull();
    expect(splitParts(5, undefined)).toBeNull();
    expect(splitParts(0, 0)).toBeNull();
    expect(splitParts(-3, 0)).toBeNull();
  });
});

describe("columnScale", () => {
  it("金额取最大的正数,正负取绝对值最大的;跳过没读数的", () => {
    expect(columnScale("amount", [3, null, 9, -20])).toBe(9);
    expect(columnScale("amount", [null, -1])).toBe(0);
    expect(columnScale("signed", [3, null, -20])).toBe(20);
  });
});

describe("rateBar", () => {
  it("刻度固定 0–100%,条从 0 画起;区间和基准换成百分数", () => {
    expect(rateBar({ value: 0.58, lo: 0.52, hi: 0.641, mark: 0.5 })).toEqual({
      width: 58,
      lo: 52,
      hi: 64.1,
      mark: 50,
    });
  });
  it("没读数是 null;超出 0–1 夹回去;区间不全或倒过来不画须线", () => {
    expect(rateBar({ value: null })).toBeNull();
    expect(rateBar({ value: Number.NaN })).toBeNull();
    expect(rateBar({ value: 1.2, lo: -0.1, hi: 1.5 })).toEqual({
      width: 100,
      lo: 0,
      hi: 100,
      mark: null,
    });
    expect(rateBar({ value: 0.4, lo: 0.3 })).toMatchObject({
      lo: null,
      hi: null,
    });
    expect(rateBar({ value: 0.4, lo: 0.5, hi: 0.3 })).toMatchObject({
      lo: null,
      hi: null,
    });
  });
});

describe("waterfallRows", () => {
  it("steps start where the last one ended, totals start from zero", () => {
    const { rows, zero } = waterfallRows([
      { key: "a", value: 100 },
      { key: "b", value: -40 },
      { key: "sub", value: 60, total: true },
      { key: "c", value: 20 },
      { key: "all", value: 80, total: true },
    ]);
    expect(zero).toBe(0);
    expect(rows.map((r) => [r.from, r.to])).toEqual([
      [0, 100],
      [100, 60],
      [0, 60],
      [60, 80],
      [0, 80],
    ]);
    expect(rows.map((r) => [r.left, r.width])).toEqual([
      [0, 100],
      [60, 40],
      [0, 60],
      [60, 20],
      [0, 80],
    ]);
    expect(rows.map((r) => r.sign)).toEqual([1, -1, 1, 1, 1]);
  });

  it("a total resets the running sum even when the steps do not add up to it", () => {
    const { rows } = waterfallRows([
      { key: "a", value: 50 },
      { key: "sub", value: 30, total: true },
      { key: "b", value: 10 },
    ]);
    expect(rows[2].from).toBe(30);
    expect(rows[2].to).toBe(40);
  });

  it("negative totals put zero inside the scale", () => {
    const { rows, zero } = waterfallRows([
      { key: "a", value: 100 },
      { key: "b", value: -300 },
      { key: "all", value: -200, total: true },
    ]);
    expect(zero).toBe(66.7);
    expect(rows[1]).toMatchObject({ left: 0, width: 100, sign: -1 });
    expect(rows[2]).toMatchObject({ left: 0, width: 66.7, sign: -1 });
  });

  it("a missing step draws nothing and leaves the sum alone", () => {
    const { rows } = waterfallRows([
      { key: "a", value: 10 },
      { key: "gap", value: null },
      { key: "b", value: 5 },
    ]);
    expect(rows[1]).toMatchObject({ missing: true, width: 0 });
    expect(rows[2].from).toBe(10);
  });

  it("all zero still has a scale", () => {
    const { rows, zero } = waterfallRows([{ key: "a", value: 0 }]);
    expect(zero).toBe(0);
    expect(rows[0]).toMatchObject({ width: 0, sign: 0 });
  });
});
