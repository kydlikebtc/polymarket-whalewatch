import { describe, expect, it } from "vitest";
import { sparkGeometry } from "./sparkGeometry";

const BOX = { width: 104, height: 24, pad: 2 };

describe("sparkGeometry", () => {
  it("没有点:什么都不画", () => {
    expect(sparkGeometry([], BOX)).toEqual({
      paths: [],
      dots: [],
      last: null,
      firstValue: null,
      lastValue: null,
    });
    expect(sparkGeometry([null, null], BOX).paths).toEqual([]);
  });

  it("连续的点连成一条线:最高的读数在上沿,最低的在下沿", () => {
    const g = sparkGeometry([10, 20, 30], BOX);
    expect(g.paths).toEqual(["M2 22L52 12L102 2"]);
    expect(g.dots).toEqual([]);
    expect(g.last).toEqual({ x: 102, y: 2 });
    expect(g.firstValue).toBe(10);
    expect(g.lastValue).toBe(30);
  });

  it("缺口把线断开;落单的点画成圆点", () => {
    const g = sparkGeometry([10, 20, null, 30, null, 10, 20], {
      ...BOX,
      width: 64,
    });
    expect(g.paths).toEqual(["M2 22L12 12", "M52 22L62 12"]);
    expect(g.dots).toEqual([{ x: 32, y: 2 }]);
    expect(g.last).toEqual({ x: 62, y: 12 });
  });

  it("横轴是整个窗口:记录晚开始的线只占右边", () => {
    const g = sparkGeometry([10, 30], { ...BOX, from: 8, total: 11 });
    expect(g.paths).toEqual(["M82 22L92 2"]);
    // 最后一格(第 10 格)留给还没有的点。
    expect(g.last).toEqual({ x: 92, y: 2 });
  });

  it("读数全一样:画在正中,不除以 0", () => {
    const g = sparkGeometry([50, 50, 50], BOX);
    expect(g.paths).toEqual(["M2 12L52 12L102 12"]);
  });

  it("minRange:小幅抖动不被放大到满格", () => {
    const g = sparkGeometry([100, 102], { ...BOX, minRange: 200 });
    // 中点 101,范围 [1, 201]:两个点都贴着中线。
    expect(g.paths).toEqual(["M2 12.1L102 11.9"]);
    const wide = sparkGeometry([100, 400], { ...BOX, minRange: 200 });
    expect(wide.paths).toEqual(["M2 22L102 2"]);
  });

  it("只有一个点:一个圆点,没有线", () => {
    const g = sparkGeometry([null, 40, null], BOX);
    expect(g.paths).toEqual([]);
    expect(g.dots).toEqual([{ x: 52, y: 12 }]);
    expect(g.firstValue).toBe(40);
    expect(g.lastValue).toBe(40);
  });
});
