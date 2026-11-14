import { describe, expect, it } from "vitest";
import {
  depthGeometry,
  depthWindow,
  nearestDepthPoint,
  type DepthBook,
} from "./depthGeometry";

const L = { width: 500, height: 220, padL: 50, padR: 10, padT: 10, padB: 20 };

const book: DepthBook = {
  bids: [
    { price: 0.58, size: 100 },
    { price: 0.57, size: 200 },
    { price: 0.5, size: 1000 },
    { price: 0.2, size: 5000 },
  ],
  asks: [
    { price: 0.6, size: 50 },
    { price: 0.62, size: 300 },
    { price: 0.9, size: 1000 },
  ],
};

describe("depthWindow", () => {
  it("以中间价为中心;价差太宽就撑到两边最优价外 1¢;夹在 0–1", () => {
    expect(depthWindow(book, 5)).toMatchObject({ mid: 0.59 });
    expect(depthWindow(book, 5)!.lo).toBeCloseTo(0.54);
    expect(depthWindow(book, 5)!.hi).toBeCloseTo(0.64);
    const wide: DepthBook = {
      bids: [{ price: 0.2, size: 1 }],
      asks: [{ price: 0.8, size: 1 }],
    };
    const w = depthWindow(wide, 5)!;
    expect(w.lo).toBeCloseTo(0.19);
    expect(w.hi).toBeCloseTo(0.81);
    const edge = depthWindow(
      { bids: [{ price: 0.02, size: 1 }], asks: [] },
      10,
    )!;
    expect(edge).toMatchObject({ lo: 0, mid: 0.02 });
    expect(depthWindow(book, "all")).toMatchObject({ lo: 0, hi: 1 });
    expect(depthWindow({ bids: [], asks: [] }, 5)).toBeNull();
  });
});

describe("depthGeometry", () => {
  it("累计金额从最优档往外加;窗口外的档不画、数出来", () => {
    const g = depthGeometry(book, 5, L)!;
    // 窗口 0.54–0.64:买单留 0.58、0.57,卖单留 0.60、0.62
    expect(g.hidden).toEqual({ bids: 2, asks: 1 });
    expect(g.points.map((p) => [p.side, p.price])).toEqual([
      ["bid", 0.57],
      ["bid", 0.58],
      ["ask", 0.6],
      ["ask", 0.62],
    ]);
    const b57 = g.points[0];
    expect(b57.cumUsd).toBeCloseTo(0.58 * 100 + 0.57 * 200);
    expect(b57.cumShares).toBe(300);
    expect(b57.level).toBe(1);
    const a62 = g.points[3];
    expect(a62.cumUsd).toBeCloseTo(0.6 * 50 + 0.62 * 300);
    // 纵轴到最高的那一边往上取整
    expect(g.yTicks[0].v).toBe(0);
    expect(g.yTicks[g.yTicks.length - 1].v).toBeGreaterThanOrEqual(a62.cumUsd);
    expect(g.spread).toBeCloseTo(0.02);
    expect(g.bestBid).toBe(0.58);
    expect(g.bestAsk).toBe(0.6);
  });

  it("台阶从最优价的 0 竖着起步,走到窗口边上;买单往左、卖单往右", () => {
    const g = depthGeometry(book, 5, L)!;
    expect(g.bidLine!.startsWith(`M${g.xOf(0.58)} ${g.yOf(0)} V`)).toBe(true);
    expect(g.bidLine!.endsWith(`H${g.xOf(g.lo)}`)).toBe(true);
    expect(g.askLine!.endsWith(`H${g.xOf(g.hi)}`)).toBe(true);
    expect(g.bidArea!.endsWith(`V${g.yOf(0)} Z`)).toBe(true);
    expect(g.xOf(g.lo)).toBe(L.padL);
    expect(g.xOf(g.hi)).toBe(L.width - L.padR);
  });

  it("横轴刻度落在整美分上;一边没挂单只画另一边", () => {
    const g = depthGeometry(book, 10, L)!;
    for (const tk of g.xTicks) {
      expect(Math.abs(tk.v * 100 - Math.round(tk.v * 100))).toBeLessThan(1e-9);
      expect(tk.v).toBeGreaterThanOrEqual(g.lo - 1e-9);
      expect(tk.v).toBeLessThanOrEqual(g.hi + 1e-9);
    }
    const one = depthGeometry({ bids: book.bids, asks: [] }, 5, L)!;
    expect(one.askLine).toBeNull();
    expect(one.spread).toBeNull();
    expect(one.mid).toBe(0.58);
    expect(depthGeometry({ bids: [], asks: [] }, 5, L)).toBeNull();
  });

  it("最近的一档按横坐标找", () => {
    const g = depthGeometry(book, 5, L)!;
    expect(nearestDepthPoint(g.points, g.xOf(0.605))).toBe(2);
    expect(nearestDepthPoint(g.points, 0)).toBe(0);
    expect(nearestDepthPoint([], 10)).toBe(-1);
  });
});
