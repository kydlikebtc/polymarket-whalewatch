import { describe, expect, it } from "vitest";
import { treemapLabel, treemapLayout, type TreemapRect } from "./treemapLayout";

const area = (r: TreemapRect): number => r.w * r.h;
const ratio = (r: TreemapRect): number =>
  Math.max(r.w, r.h) / Math.min(r.w, r.h);

/** 两块有没有叠在一起(挨着边不算)。 */
function overlaps(a: TreemapRect, b: TreemapRect): boolean {
  const eps = 1e-6;
  return (
    a.x < b.x + b.w - eps &&
    b.x < a.x + a.w - eps &&
    a.y < b.y + b.h - eps &&
    b.y < a.y + a.h - eps
  );
}

function expectTiling(rects: TreemapRect[], w: number, h: number): void {
  let sum = 0;
  for (const r of rects) {
    sum += area(r);
    expect(r.w).toBeGreaterThan(0);
    expect(r.h).toBeGreaterThan(0);
    expect(r.x).toBeGreaterThanOrEqual(-1e-6);
    expect(r.y).toBeGreaterThanOrEqual(-1e-6);
    expect(r.x + r.w).toBeLessThanOrEqual(w + 1e-6);
    expect(r.y + r.h).toBeLessThanOrEqual(h + 1e-6);
  }
  expect(sum).toBeCloseTo(w * h, 4);
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      expect(overlaps(rects[i], rects[j]), `${i} × ${j}`).toBe(false);
    }
  }
}

describe("treemapLayout", () => {
  it("没有可画的就是空的", () => {
    expect(treemapLayout([], 600, 400)).toEqual([]);
    expect(treemapLayout([0, -5, Number.NaN, Infinity], 600, 400)).toEqual([]);
    expect(treemapLayout([1, 2], 0, 400)).toEqual([]);
    expect(treemapLayout([1, 2], 600, -1)).toEqual([]);
  });

  it("只有一项:占满整块", () => {
    expect(treemapLayout([42], 600, 400)).toEqual([
      { index: 0, x: 0, y: 0, w: 600, h: 400 },
    ]);
  });

  it("教科书上的例子:6×4 里摆 6、6、4、3、2、2、1", () => {
    const rects = treemapLayout([6, 6, 4, 3, 2, 2, 1], 6, 4);
    expectTiling(rects, 6, 4);
    // 第一条沿短边(高 4)竖着放两个 6:各 3 宽 2 高。
    expect(rects[0]).toMatchObject({ index: 0, x: 0, y: 0 });
    expect(rects[0].w).toBeCloseTo(3);
    expect(rects[0].h).toBeCloseTo(2);
    expect(rects[1]).toMatchObject({ index: 1, x: 0 });
    expect(rects[1].y).toBeCloseTo(2);
    expect(rects[1].w).toBeCloseTo(3);
    // 剩下 3×4:沿短边(宽 3)横着放 4 和 3。
    expect(rects[2].x).toBeCloseTo(3);
    expect(rects[2].y).toBeCloseTo(0);
    expect(rects[2].w).toBeCloseTo(12 / 7);
    expect(rects[2].h).toBeCloseTo(7 / 3);
    expect(rects[3].y).toBeCloseTo(0);
    expect(rects[3].x + rects[3].w).toBeCloseTo(6);
  });

  it("面积和数成正比,铺满、不重叠", () => {
    const values = [900, 420, 300, 300, 120, 80, 77, 40, 12, 5, 5, 1];
    const total = values.reduce((s, v) => s + v, 0);
    for (const [w, h] of [
      [760, 360],
      [320, 480],
      [500, 500],
    ]) {
      const rects = treemapLayout(values, w, h);
      expect(rects).toHaveLength(values.length);
      expectTiling(rects, w, h);
      for (const r of rects) {
        expect(area(r)).toBeCloseTo((values[r.index] / total) * w * h, 4);
      }
    }
  });

  it("从大到小摆,index 指回输入的位置;不是正数的不画", () => {
    const rects = treemapLayout([5, 0, 40, -3, 40, 12, Number.NaN], 400, 300);
    expect(rects.map((r) => r.index)).toEqual([2, 4, 5, 0]);
    expectTiling(rects, 400, 300);
  });

  it("差得不悬殊的一组数:每一块都不会太扁", () => {
    const values = Array.from({ length: 40 }, (_, i) => 1000 / (i + 3));
    const rects = treemapLayout(values, 760, 360);
    expectTiling(rects, 760, 360);
    expect(Math.max(...rects.map(ratio))).toBeLessThan(3);
  });

  it("一项远大于其余:小的照样有地方,不出负数、不出 NaN", () => {
    const rects = treemapLayout([1e9, 1, 1, 1], 600, 400);
    expectTiling(rects, 600, 400);
    for (const r of rects) {
      for (const v of [r.x, r.y, r.w, r.h])
        expect(Number.isFinite(v)).toBe(true);
    }
  });
});

describe("treemapLabel", () => {
  it("太小的块什么都不写,小一点的只写那一行数", () => {
    expect(treemapLabel("Bills vs. 49ers", 30, 14)).toEqual({
      nameLines: 0,
      sub: false,
    });
    expect(treemapLabel("Bills vs. 49ers", 60, 30)).toEqual({
      nameLines: 0,
      sub: true,
    });
  });

  it("放得下整个名字就写:矮的一行,够高的两行", () => {
    expect(treemapLabel("Bills vs. 49ers", 160, 50)).toEqual({
      nameLines: 1,
      sub: true,
    });
    expect(treemapLabel("Raptors vs. Suns", 85, 90)).toEqual({
      nameLines: 2,
      sub: true,
    });
  });

  it("短名字放不下整个就不写,不留「Seahawks vs.…」这种半截", () => {
    expect(treemapLabel("Seahawks vs. Cowboys", 81, 95).nameLines).toBe(0);
    expect(treemapLabel("Nuggets vs. Cavaliers", 85, 90).nameLines).toBe(0);
  });

  it("长名字露得出头二十来个字才写", () => {
    const long = "Will the price of Solana be in the high band on November 14?";
    expect(treemapLabel(long, 95, 45).nameLines).toBe(0);
    expect(treemapLabel(long, 150, 80).nameLines).toBe(2);
    expect(treemapLabel(long, 420, 50).nameLines).toBe(1);
  });
});
