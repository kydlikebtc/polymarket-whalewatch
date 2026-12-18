import { describe, expect, it } from "vitest";
import {
  levelGeometry,
  periodAt,
  tickEvery,
  xScale,
  type LevelLayout,
} from "./levelGeometry";

const L: LevelLayout = {
  width: 220,
  lineH: 100,
  barH: 60,
  gap: 20,
  padL: 10,
  padR: 10,
  padT: 10,
  axisH: 16,
};

describe("xScale", () => {
  it("时刻按比例落在两端之间", () => {
    const x = xScale(1000, 2000, 10, 210);
    expect(x(1000)).toBe(10);
    expect(x(1500)).toBe(110);
    expect(x(2000)).toBe(210);
  });
});

describe("levelGeometry", () => {
  it("纵轴不从 0 起,上下各留 8%;缺口把线断开,落单的点画成圆点", () => {
    const g = levelGeometry(
      0,
      100,
      [
        { t: 0, v: 100 },
        { t: 10, v: 150 },
        null,
        { t: 50, v: 200 },
        null,
        { t: 80, v: 120 },
        { t: 100, v: 100 },
      ],
      [],
      L,
    );
    expect(g.lo).toBe(92);
    expect(g.hi).toBe(208);
    expect(g.paths).toHaveLength(2);
    expect(g.paths[0].startsWith("M10,")).toBe(true);
    expect(g.paths[0]).toContain(" L30,");
    expect(g.dots).toEqual([{ x: 110, y: expect.any(Number) }]);
    // 最高的读数在上沿以下 8% 的地方。
    const top = g.lineBottom - ((200 - g.lo) / (g.hi - g.lo)) * L.lineH;
    expect(g.dots[0].y).toBeCloseTo(top, 1);
    expect(g.height).toBe(10 + 100 + 20 + 60 + 16);
  });

  it("读数都一样:上下各撑开 1%,不会除以 0", () => {
    const g = levelGeometry(
      0,
      10,
      [
        { t: 0, v: 500 },
        { t: 10, v: 500 },
      ],
      [],
      L,
    );
    expect(g.hi).toBeGreaterThan(g.lo);
    expect(g.paths[0]).not.toContain("NaN");
  });

  it("给了上限:上沿留白不超过它(价格不画到 $1 以上);线本身超过时照常留白", () => {
    const pts = [
      { t: 0, v: 0.4 },
      { t: 10, v: 0.98 },
    ];
    expect(levelGeometry(0, 10, pts, [], { ...L, maxValue: 1 }).hi).toBe(1);
    expect(levelGeometry(0, 10, pts, [], L).hi).toBeGreaterThan(1);
    const over = [
      { t: 0, v: 0.5 },
      { t: 10, v: 1.2 },
    ];
    expect(
      levelGeometry(0, 10, over, [], { ...L, maxValue: 1 }).hi,
    ).toBeGreaterThan(1.2);
  });

  it("柱:对称刻度,正的在零线上面、负的在下面,缺一头的段不画", () => {
    const g = levelGeometry(
      0,
      300,
      [],
      [
        { t0: 0, t1: 100, change: 50 },
        { t0: 100, t1: 200, change: null },
        { t0: 200, t1: 300, change: -100 },
      ],
      L,
    );
    expect(g.barMax).toBe(100);
    expect(g.bars.map((b) => [b.i, b.sign])).toEqual([
      [0, 1],
      [2, -1],
    ]);
    const [up, down] = g.bars;
    expect(up.y + up.h).toBeCloseTo(g.barMid, 1);
    expect(up.h).toBeCloseTo(15, 1); // 一半刻度 = 半格的一半
    expect(down.y).toBeCloseTo(g.barMid, 1);
    expect(down.h).toBeCloseTo(30, 1);
    // 柱宽最多 14 像素,居中在段里。
    expect(up.w).toBe(14);
    expect(up.x + up.w / 2).toBeCloseTo(10 + 200 / 6, 1);
  });

  it("净变化是 0:画一条贴着零线的细柱;一根柱都没有时刻度不是 0", () => {
    const g = levelGeometry(0, 100, [], [{ t0: 0, t1: 100, change: 0 }], L);
    expect(g.bars[0]).toMatchObject({ sign: 0, h: 1.5 });
    expect(g.barMax).toBe(1);
  });
});

describe("tickEvery", () => {
  it("挑第一个让字隔得开的步长", () => {
    expect(tickEvery(24, 600, 44, [1, 2, 3, 6, 12])).toBe(2);
    expect(tickEvery(24, 300, 44, [1, 2, 3, 6, 12])).toBe(6);
    expect(tickEvery(7, 600, 44, [1, 2, 7])).toBe(1);
    // 步长都不够:按需要的算。
    expect(tickEvery(400, 300, 44, [1, 7, 30])).toBe(59);
    expect(tickEvery(0, 300, 44, [1])).toBe(1);
  });
});

describe("periodAt", () => {
  it("找时刻所在的那一段,长短不一的段也行", () => {
    const ps = [
      { t0: 0, t1: 100 },
      { t0: 100, t1: 190 },
      { t0: 190, t1: 300 },
    ];
    expect(periodAt(ps, 0)).toBe(0);
    expect(periodAt(ps, 150)).toBe(1);
    expect(periodAt(ps, 190)).toBe(2);
    expect(periodAt(ps, 300)).toBe(-1);
  });
});
