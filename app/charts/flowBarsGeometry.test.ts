import { describe, expect, it } from "vitest";
import {
  flowBarsGeometry,
  stackSegs,
  thinTicks,
  type FlowBarsLayout,
} from "./flowBarsGeometry";

const L: FlowBarsLayout = {
  width: 220,
  plotH: 100,
  padL: 10,
  padR: 10,
  padT: 10,
  axisH: 16,
};

describe("flowBarsGeometry", () => {
  it("买入从零线往上、卖出往下,两边同一个刻度", () => {
    const g = flowBarsGeometry(
      0,
      100,
      [
        { t0: 0, t1: 50, buy: 200, sell: 100 },
        { t0: 50, t1: 100, buy: 50, sell: 400 },
      ],
      L,
    );
    expect(g.top).toBe(10);
    expect(g.bottom).toBe(110);
    expect(g.mid).toBe(60);
    expect(g.max).toBe(400);
    expect(g.height).toBe(126);
    expect(g.bars).toHaveLength(2);
    const [a, b] = g.bars;
    // 一段 100 像素宽,柱子最宽 14。
    expect(a).toEqual({
      i: 0,
      x: 53,
      w: 14,
      buyY: 35,
      buyH: 25,
      sellH: 12.5,
      partial: false,
    });
    expect(b).toMatchObject({ i: 1, buyH: 6.3, sellH: 50 });
    expect(b.buyY).toBeCloseTo(60 - 6.25, 0);
  });

  it("没读数的段不画;读到了但是 0 的那一边也不画,再少的钱也给一像素半", () => {
    const g = flowBarsGeometry(
      0,
      300,
      [
        { t0: 0, t1: 100, buy: null, sell: null },
        { t0: 100, t1: 200, buy: 0, sell: 1 },
        { t0: 200, t1: 300, buy: 10_000, sell: 0 },
      ],
      L,
    );
    expect(g.bars.map((b) => b.i)).toEqual([1, 2]);
    expect(g.bars[0]).toMatchObject({ buyH: 0, sellH: 1.5 });
    expect(g.bars[1]).toMatchObject({ buyH: 50, sellH: 0, buyY: 10 });
  });

  it("一根柱都没有:刻度是 1,不会除以 0", () => {
    const g = flowBarsGeometry(0, 100, [], L);
    expect(g.max).toBe(1);
    expect(g.bars).toEqual([]);
  });

  it("一段很窄时柱子至少一像素半宽;范围外的段不画", () => {
    const periods = Array.from({ length: 400 }, (_, i) => ({
      t0: i,
      t1: i + 1,
      buy: 1,
      sell: 1,
    }));
    const g = flowBarsGeometry(100, 400, periods, L);
    expect(g.bars[0].i).toBe(100);
    expect(g.bars).toHaveLength(300);
    expect(Math.min(...g.bars.map((b) => b.w))).toBe(1.5);
  });

  it("只读到一部分的段照画,标成 partial", () => {
    const g = flowBarsGeometry(
      0,
      200,
      [
        { t0: 0, t1: 100, buy: 10, sell: 5, partial: true },
        { t0: 100, t1: 200, buy: 10, sell: 5 },
      ],
      L,
    );
    expect(g.bars.map((b) => b.partial)).toEqual([true, false]);
  });

  it("oneSided:零线在最底下,柱子用满整格,sell 不看;buy 是 null 照样断开", () => {
    const g = flowBarsGeometry(
      0,
      300,
      [
        { t0: 0, t1: 100, buy: 400, sell: null },
        { t0: 100, t1: 200, buy: 100, sell: 9_999 },
        { t0: 200, t1: 300, buy: null, sell: null },
      ],
      { ...L, width: 320, oneSided: true },
    );
    expect(g.mid).toBe(g.bottom);
    expect(g.max).toBe(400);
    expect(g.bars).toHaveLength(2);
    const [a, b] = g.bars;
    expect(a.buyH).toBe(100);
    expect(a.buyY).toBe(10);
    expect(b.buyH).toBe(25);
    expect(b.buyY).toBe(85);
    expect(a.sellH).toBe(0);
    expect(b.sellH).toBe(0);
  });

  it("oneSided 加 stack:一根柱从下往上按金额切成几截;对开柱不看 stack", () => {
    const g = flowBarsGeometry(
      0,
      200,
      [
        { t0: 0, t1: 100, buy: 100, sell: null, stack: [50, 30, 20] },
        { t0: 100, t1: 200, buy: 50, sell: null },
      ],
      { ...L, oneSided: true },
    );
    expect(g.bars[0].segs).toEqual([
      { y: 61, h: 49 },
      { y: 31, h: 29 },
      { y: 10, h: 20 },
    ]);
    // 没给 stack 的段还是一整根。
    expect(g.bars[1].segs).toBeUndefined();
    const two = flowBarsGeometry(
      0,
      100,
      [{ t0: 0, t1: 100, buy: 100, sell: 50, stack: [50, 50] }],
      L,
    );
    expect(two.bars[0].segs).toBeUndefined();
  });
});

describe("stackSegs", () => {
  it("最上面那一截以外,每截顶上让一像素当缝", () => {
    expect(stackSegs([50, 30, 20], 110, 100)).toEqual([
      { y: 61, h: 49 },
      { y: 31, h: 29 },
      { y: 10, h: 20 },
    ]);
  });

  it("是 0 的那一截高 0,落在下面那截的顶上;最上面的 0 不算「最上面那一截」", () => {
    expect(stackSegs([50, 0, 50], 110, 100)).toEqual([
      { y: 61, h: 49 },
      { y: 60, h: 0 },
      { y: 10, h: 50 },
    ]);
    expect(stackSegs([50, 50, 0], 110, 100)).toEqual([
      { y: 61, h: 49 },
      { y: 10, h: 50 },
      { y: 10, h: 0 },
    ]);
  });

  it("两像素以内的一截不留缝,免得缝把它吃掉", () => {
    expect(stackSegs([1, 99], 110, 100)).toEqual([
      { y: 109, h: 1 },
      { y: 10, h: 99 },
    ]);
  });

  it("全是 0 或者柱子没有高度:每截都是 0", () => {
    expect(stackSegs([0, 0, 0], 110, 100)).toEqual([
      { y: 110, h: 0 },
      { y: 110, h: 0 },
      { y: 110, h: 0 },
    ]);
    expect(stackSegs([5, 5], 110, 0)).toEqual([
      { y: 110, h: 0 },
      { y: 110, h: 0 },
    ]);
  });
});

describe("thinTicks", () => {
  it("从最后一个往前挑,挤的跳过", () => {
    // 一段 2 像素:隔 24 段是 48 像素,刚好够;隔 12 段的不够。
    expect(thinTicks([0, 12, 24, 36, 48], 2, 48)).toEqual([0, 24, 48]);
    expect(thinTicks([0, 24, 48, 72], 1.9, 48)).toEqual([24, 72]);
    expect(thinTicks([], 2, 48)).toEqual([]);
    expect(thinTicks([5], 2, 48)).toEqual([5]);
  });
});
