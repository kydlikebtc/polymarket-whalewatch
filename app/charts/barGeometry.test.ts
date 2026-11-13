import { describe, expect, it } from "vitest";
import { amountPct, dumbbellLayout, maxAbsOf, signedBar } from "./barGeometry";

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
