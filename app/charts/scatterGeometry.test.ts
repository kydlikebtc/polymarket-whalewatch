import { describe, expect, it } from "vitest";
import {
  bubbleRadius,
  logTicks,
  nearestPoint,
  pointLabelBox,
  pointLabels,
  quadLabels,
  scatterGeometry,
  symlogTicks,
  transform,
  type ScatterLayout,
} from "./scatterGeometry";

const L: ScatterLayout = {
  width: 220,
  height: 120,
  padL: 10,
  padR: 10,
  padT: 10,
  padB: 10,
  rMin: 2,
  rMax: 20,
};

describe("transform", () => {
  it("线性是自己;对数只认正数;symlog 零附近线性、往外对数、正负对称", () => {
    expect(transform("linear")(-3)).toBe(-3);
    expect(transform("log")(100)).toBe(2);
    expect(transform("log")(0)).toBeNaN();
    const s = transform("symlog", 10);
    expect(s(0)).toBe(0);
    expect(s(90)).toBeCloseTo(1);
    expect(s(-90)).toBeCloseTo(-1);
  });
});

describe("logTicks / symlogTicks", () => {
  it("窄的对数轴补 2 和 5,跨三个数量级以上只写 10 的幂", () => {
    expect(logTicks(1, 100)).toEqual([1, 2, 5, 10, 20, 50, 100]);
    expect(logTicks(1e3, 1e7)).toEqual([1e3, 1e4, 1e5, 1e6, 1e7]);
    expect(logTicks(0, 10)).toEqual([]);
  });

  it("symlog:0 和两边每个数量级一个,从 c 起", () => {
    expect(symlogTicks(-2e4, 3e5, 1e4)).toEqual([-1e4, 0, 1e4, 1e5]);
    expect(symlogTicks(0, 1e3, 10)).toEqual([0, 10, 100, 1000]);
  });
});

describe("bubbleRadius", () => {
  it("面积和数成正比,夹在两头;没给数是最小的", () => {
    expect(bubbleRadius(100, 100, 2, 20)).toBe(20);
    expect(bubbleRadius(25, 100, 2, 20)).toBe(10);
    expect(bubbleRadius(0.0001, 100, 2, 20)).toBe(2);
    expect(bubbleRadius(undefined, 100, 2, 20)).toBe(2);
  });
});

describe("scatterGeometry", () => {
  it("线性轴按读数撑开取整;大的先画;方向键按横坐标从左到右", () => {
    const g = scatterGeometry(
      [
        { x: 5, y: 5, size: 1 },
        { x: 1, y: 1, size: 100 },
        { x: 9, y: 9 },
      ],
      {},
      {},
      L,
    );
    expect(g.xTicks[0].v).toBeLessThanOrEqual(1);
    expect(g.xTicks[g.xTicks.length - 1].v).toBeGreaterThanOrEqual(9);
    expect(g.points.map((p) => p.i)).toEqual([1, 0, 2]);
    expect(g.points[0].r).toBe(20);
    // 从左到右:x=1(画的第 0 个)、x=5(第 1 个)、x=9(第 2 个)。
    expect(g.order).toEqual([0, 1, 2]);
    // 纵轴往下长:大的 y 在上面。
    const byI = new Map(g.points.map((p) => [p.i, p]));
    expect(byI.get(2)!.cy).toBeLessThan(byI.get(1)!.cy);
  });

  it("给了 sizeRef 是固定刻度:换一批点泡泡大小不变,比它大的也只画 rMax", () => {
    const radii = (sizes: number[]) =>
      new Map(
        scatterGeometry(
          sizes.map((s, k) => ({ x: k, y: k, size: s })),
          {},
          {},
          { ...L, sizeRef: 100 },
        ).points.map((p) => [p.i, p.r]),
      );
    // 一批里最大的是 25:不撑到 rMax,还是 100 那把尺子上的一半。
    expect(radii([25, 1]).get(0)).toBe(10);
    expect(radii([25, 400]).get(0)).toBe(10);
    expect(radii([25, 400]).get(1)).toBe(20);
    // 不给(或给 0)还按这一批里最大的那个。
    const rel = scatterGeometry(
      [{ x: 0, y: 0, size: 25 }],
      {},
      {},
      { ...L, sizeRef: 0 },
    );
    expect(rel.points[0].r).toBe(20);
  });

  it("给死的范围照用;对数轴上的 0 和负数不画", () => {
    const g = scatterGeometry(
      [
        { x: 10, y: 50 },
        { x: 0, y: 50 },
        { x: 1000, y: 70 },
      ],
      { kind: "log" },
      { min: 30, max: 90 },
      L,
    );
    expect(g.points.map((p) => p.i).sort()).toEqual([0, 2]);
    expect(g.yLo).toBe(30);
    expect(g.yHi).toBe(90);
    expect(g.xLo).toBe(10);
    expect(g.xHi).toBe(1000);
    expect(g.zeroX).toBeNull();
  });

  it("轴跨过 0 才有零线", () => {
    const g = scatterGeometry(
      [
        { x: -5, y: -1 },
        { x: 5, y: 3 },
      ],
      {},
      {},
      L,
    );
    expect(g.zeroX).not.toBeNull();
    expect(g.zeroY).not.toBeNull();
    const pos = scatterGeometry(
      [
        { x: 1, y: 1 },
        { x: 5, y: 3 },
      ],
      { min: 1, max: 5 },
      { min: 1, max: 3 },
      L,
    );
    expect(pos.zeroX).toBeNull();
    expect(pos.zeroY).toBeNull();
  });

  it("须线的两头换成像素;出了范围的那头截在图边上", () => {
    const g = scatterGeometry(
      [
        { x: 0.5, y: 0.5, yLo: 0.4, yHi: 0.7 },
        { x: 0.1, y: 0.05, yLo: -0.2, yHi: 0.2 },
      ],
      { min: 0, max: 1 },
      { min: 0, max: 1 },
      L,
    );
    const byI = new Map(g.points.map((p) => [p.i, p]));
    const p = byI.get(0)!;
    expect(p.wTop).toBeLessThan(p.cy);
    expect(p.wBottom).toBeGreaterThan(p.cy);
    expect(byI.get(1)!.wBottom).toBe(g.bottom);
  });

  it("时间轴:范围就是给的那几个小时,刻度落在整点、半点上", () => {
    const h = 3600;
    const g = scatterGeometry(
      [
        { x: 10 * h + 700, y: 5e3 },
        { x: 12 * h + 1200, y: 2e5 },
      ],
      { kind: "time", min: 10 * h + 300, max: 13 * h + 300 },
      { kind: "log" },
      L,
    );
    expect(g.xLo).toBe(10 * h + 300);
    expect(g.xHi).toBe(13 * h + 300);
    // 200 像素宽最多两段:一小时一个;都落在整点上。
    expect(g.xTicks.map((t) => t.v)).toEqual([11 * h, 12 * h, 13 * h]);
    expect(g.zeroX).toBeNull();
    expect(g.points).toHaveLength(2);
  });

  it("symlog 轴:正负两边都放得下,刻度落在数量级上", () => {
    const g = scatterGeometry(
      [
        { x: -8e5, y: 40 },
        { x: 3e6, y: 70 },
        { x: 0, y: 50 },
      ],
      { kind: "symlog", c: 1e4 },
      { min: 30, max: 90 },
      L,
    );
    expect(g.points).toHaveLength(3);
    expect(g.xTicks.map((t) => t.v)).toContain(0);
    expect(g.xTicks.map((t) => t.v)).toContain(1e6);
    expect(g.xTicks.map((t) => t.v)).toContain(-1e5);
    const zero = g.points.find((p) => p.i === 2)!;
    expect(zero.cx).toBe(g.zeroX);
  });
});

describe("nearestPoint", () => {
  const pts = [
    {
      i: 0,
      cx: 10,
      cy: 10,
      r: 8,
      color: "",
      labelSide: "r" as const,
      wTop: null,
      wBottom: null,
    },
    {
      i: 1,
      cx: 14,
      cy: 10,
      r: 3,
      color: "",
      labelSide: "r" as const,
      wTop: null,
      wBottom: null,
    },
    {
      i: 2,
      cx: 100,
      cy: 100,
      r: 3,
      color: "",
      labelSide: "r" as const,
      wTop: null,
      wBottom: null,
    },
  ];

  it("按到泡泡边的距离;都在里面时取小的那个(画在上面)", () => {
    expect(nearestPoint(pts, 14, 10, 12)).toBe(1);
    expect(nearestPoint(pts, 3, 10, 12)).toBe(0);
  });

  it("太远不选", () => {
    expect(nearestPoint(pts, 60, 60, 12)).toBe(-1);
    expect(nearestPoint([], 0, 0, 12)).toBe(-1);
  });
});

describe("pointLabelBox / quadLabels", () => {
  const base = { i: 0, color: "", wTop: null, wBottom: null };

  it("名字放在给的那一边,离泡泡边 4 像素", () => {
    const r = pointLabelBox(
      { ...base, cx: 100, cy: 50, r: 6, label: "Fed", labelSide: "r" },
      11,
    )!;
    expect(r).toMatchObject({ x: 110, anchor: "start", l: 110 });
    const l = pointLabelBox(
      { ...base, cx: 100, cy: 50, r: 6, label: "Fed", labelSide: "l" },
      11,
    )!;
    expect(l).toMatchObject({ x: 90, anchor: "end", r: 90 });
    expect(
      pointLabelBox({ ...base, cx: 1, cy: 1, r: 2, labelSide: "r" }, 11),
    ).toBeNull();
  });

  it("名字压着先放下的那个就换到另一边,还压着就不写;按给点的顺序放", () => {
    const pts = [
      // 后给的(i = 2)排在前面:按 i 放,不按数组顺序。
      {
        ...base,
        i: 2,
        cx: 104,
        cy: 52,
        r: 4,
        label: "Third",
        labelSide: "r" as const,
      },
      {
        ...base,
        i: 0,
        cx: 100,
        cy: 50,
        r: 4,
        label: "First",
        labelSide: "r" as const,
      },
      {
        ...base,
        i: 1,
        cx: 102,
        cy: 51,
        r: 4,
        label: "Second",
        labelSide: "r" as const,
      },
    ];
    const out = pointLabels(pts, 11);
    expect(out.map((b) => b.text)).toEqual(["First", "Second"]);
    expect(out[0].anchor).toBe("start");
    // 第二个换到了左边。
    expect(out[1].anchor).toBe("end");
    // 出了图的左边:换到右边;两边都放不下就不写。
    const edge = pointLabels(
      [{ ...base, cx: 10, cy: 50, r: 4, label: "Edge", labelSide: "l" }],
      11,
      0,
      400,
    );
    expect(edge.map((b) => b.anchor)).toEqual(["start"]);
    expect(
      pointLabels(
        [{ ...base, cx: 10, cy: 50, r: 4, label: "Edge", labelSide: "l" }],
        11,
        0,
        30,
      ),
    ).toEqual([]);
  });

  it("四个角都写;和点的名字压在一起的那个角不写", () => {
    const g = { x0: 50, x1: 450, top: 20, bottom: 300 };
    const q = {
      tl: "新钱推跌",
      tr: "新钱推涨",
      bl: "撤钱推跌",
      br: "撤钱推涨",
    };
    expect(quadLabels(g, q, 11, null, []).map((b) => b.text)).toEqual([
      "新钱推跌",
      "新钱推涨",
      "撤钱推跌",
      "撤钱推涨",
    ]);
    const name = pointLabelBox(
      {
        ...base,
        cx: 60,
        cy: 36,
        r: 4,
        label: "Fed 50+ bps cut",
        labelSide: "r",
      },
      11,
    )!;
    expect(quadLabels(g, q, 11, "价格", [name]).map((b) => b.text)).toEqual([
      "新钱推涨",
      "撤钱推跌",
      "撤钱推涨",
    ]);
    // 右下角写着横轴名:往上让一行。
    const [br] = quadLabels(g, { br: "撤钱推涨" }, 11, "价格", []);
    expect(br.y).toBe(300 - 8 - 15);
  });

  it("窄图上左右两个角碰头、左下角碰到横轴名:后放的那个不写", () => {
    const g = { x0: 50, x1: 200, top: 20, bottom: 300 };
    const q = {
      tl: "New money, price down",
      tr: "New money, price up",
      bl: "Money out, price down",
      br: "撤钱",
    };
    expect(
      quadLabels(g, q, 11, "24h price change (first outcome)", []).map(
        (b) => b.text,
      ),
    ).toEqual(["New money, price down", "撤钱"]);
  });
});
