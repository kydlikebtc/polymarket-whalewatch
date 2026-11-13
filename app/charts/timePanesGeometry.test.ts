import { describe, expect, it } from "vitest";
import {
  lastPointIn,
  lineRuns,
  markWidth,
  nearestSlot,
  stackCumulative,
  timePanesGeometry,
  type PaneSpec,
  type Slot,
  type TimePanesLayout,
} from "./timePanesGeometry";

const L: TimePanesLayout = {
  width: 220,
  padL: 10,
  padR: 10,
  padT: 6,
  gap: 10,
  labelH: 18,
  axisH: 20,
  fontSize: 11,
};

/** 0…100 分成 n 段等长的段。 */
const slotsOf = (
  n: number,
  extra: (i: number) => Partial<Slot> = () => ({}),
): Slot[] =>
  Array.from({ length: n }, (_, i) => ({
    t0: (i * 100) / n,
    t1: ((i + 1) * 100) / n,
    ...extra(i),
  }));

describe("timePanesGeometry 的版面", () => {
  it("几格上下排,有小标的格先让出一行;总高加上底下的时间轴", () => {
    const panes: PaneSpec[] = [
      { kind: "bars", h: 100, values: [1, 2] },
      { kind: "diverging", h: 50, label: "净买入", values: [1, -1] },
    ];
    const g = timePanesGeometry(0, 100, slotsOf(2), panes, L);
    expect(g.panes[0]).toMatchObject({ top: 6, bottom: 106, labelY: null });
    // 第二格:空 10,小标 18,再往下 50。
    expect(g.panes[1]).toMatchObject({
      labelY: 116 + 11,
      top: 134,
      bottom: 184,
    });
    expect(g.top).toBe(6);
    expect(g.bottom).toBe(184);
    expect(g.height).toBe(204);
  });

  it("窄屏用 hNarrow,没给就是 h 的四分之三", () => {
    const panes: PaneSpec[] = [
      { kind: "bars", h: 100, values: [1] },
      { kind: "bars", h: 40, hNarrow: 20, values: [1] },
    ];
    const g = timePanesGeometry(0, 100, slotsOf(1), panes, {
      ...L,
      narrow: true,
    });
    expect(g.panes[0].bottom - g.panes[0].top).toBe(75);
    expect(g.panes[1].bottom - g.panes[1].top).toBe(20);
  });

  it("每段的左右边和中线按时间算,超出范围的部分夹进来", () => {
    const g = timePanesGeometry(
      0,
      100,
      [
        { t0: -50, t1: 50 },
        { t0: 50, t1: 100 },
      ],
      [],
      L,
    );
    expect(g.x0).toBe(10);
    expect(g.x1).toBe(210);
    expect(g.slots[0]).toEqual({ left: 10, right: 110, mid: 60 });
    expect(g.slots[1]).toEqual({ left: 110, right: 210, mid: 160 });
  });
});

describe("line 格", () => {
  it("缺口把线断开,落单的点画成圆点;范围外的读数不画也不算缺口", () => {
    const g = timePanesGeometry(
      0,
      100,
      slotsOf(4),
      [
        {
          kind: "line",
          h: 100,
          series: [
            {
              points: [
                { t: -10, v: 999 },
                { t: 0, v: 10 },
                { t: 25, v: 20 },
                null,
                { t: 75, v: 30 },
                null,
              ],
            },
          ],
        },
      ],
      L,
    );
    const ln = g.panes[0].lines[0];
    expect(ln.paths).toHaveLength(1);
    expect(ln.paths[0].startsWith("M10,")).toBe(true);
    expect(ln.dots).toHaveLength(1);
    expect(ln.dots[0].x).toBe(160);
    expect(ln.color).toBe("var(--ww-text)");
    // 范围外的 999 没有把纵轴撑到上千。
    expect(g.panes[0].domain.hi).toBeLessThan(100);
  });

  it("参考线框进纵轴;跨零的线有零线", () => {
    const g = timePanesGeometry(
      0,
      100,
      slotsOf(2),
      [
        {
          kind: "line",
          h: 100,
          ref: 1,
          series: [
            {
              points: [
                { t: 0, v: -0.2 },
                { t: 100, v: 0.4 },
              ],
            },
          ],
        },
      ],
      L,
    );
    const p = g.panes[0];
    expect(p.domain.hi).toBeGreaterThanOrEqual(1);
    expect(p.refY).not.toBeNull();
    expect(p.zeroY).not.toBeNull();
    expect(p.refY as number).toBeLessThan(p.zeroY as number);
  });

  it("给了 min、max 就用它,不按读数撑", () => {
    const g = timePanesGeometry(
      0,
      100,
      slotsOf(1),
      [
        {
          kind: "line",
          h: 100,
          min: 0,
          max: 100,
          series: [{ points: [{ t: 50, v: 3 }] }],
        },
      ],
      L,
    );
    expect(g.panes[0].domain).toMatchObject({ lo: 0, hi: 100 });
  });

  it("右端直接标名:按名字宽度让出右边,挨着的往下推开", () => {
    const g = timePanesGeometry(
      0,
      100,
      slotsOf(2),
      [
        {
          kind: "line",
          h: 100,
          min: 0,
          max: 1,
          series: [
            {
              points: [{ t: 100, v: 0.5 }],
              label: "甲",
              color: "var(--ww-series-1)",
            },
            {
              points: [{ t: 100, v: 0.51 }],
              label: "乙",
              color: "var(--ww-series-2)",
            },
          ],
        },
      ],
      { ...L, width: 400 },
    );
    const p = g.panes[0];
    expect(g.x1).toBe(400 - (14 + 11 + 4));
    expect(p.endLabels.map((l) => l.text)).toEqual(["甲", "乙"]);
    expect(
      Math.abs(p.endLabels[0].y - p.endLabels[1].y),
    ).toBeGreaterThanOrEqual(14);
    expect(p.endLabels[0].color).toBe("var(--ww-series-1)");
  });

  it("名字太宽(超过图宽三成)就不标,右边不让", () => {
    const g = timePanesGeometry(
      0,
      100,
      slotsOf(1),
      [
        {
          kind: "line",
          h: 100,
          series: [
            { points: [{ t: 50, v: 1 }], label: "一个特别特别长的结果名字" },
          ],
        },
      ],
      { ...L, width: 300 },
    );
    expect(g.panes[0].endLabels).toEqual([]);
    expect(g.x1).toBe(290);
  });
});

describe("bars 格", () => {
  it("从 0 往上;没读数、读到 0 都不画;只读到一部分的段标出来", () => {
    const g = timePanesGeometry(
      0,
      100,
      slotsOf(4, (i) => ({ partial: i === 3 })),
      [{ kind: "bars", h: 100, values: [50, null, 0, 100] }],
      L,
    );
    const p = g.panes[0];
    expect(p.domain).toMatchObject({ lo: 0, hi: 100 });
    expect(p.zeroY).toBe(p.bottom);
    expect(p.bars.map((b) => b.i)).toEqual([0, 3]);
    expect(p.bars[0]).toMatchObject({ y: 56, h: 50, partial: false });
    expect(p.bars[1]).toMatchObject({ y: 6, h: 100, partial: true });
  });

  it("给了 max:纵轴至少到 max(几张小图同一把刻度);读数更高按读数", () => {
    const shared = timePanesGeometry(
      0,
      100,
      slotsOf(2),
      [{ kind: "bars", h: 100, values: [10, 25], max: 100 }],
      { ...L, tight: true },
    ).panes[0];
    expect(shared.domain).toMatchObject({ lo: 0, hi: 100 });
    expect(shared.bars[1]).toMatchObject({ h: 25 });
    const over = timePanesGeometry(
      0,
      100,
      slotsOf(2),
      [{ kind: "bars", h: 100, values: [10, 250], max: 100 }],
      { ...L, tight: true },
    ).panes[0];
    expect(over.domain.hi).toBe(250);
  });

  it("再少的钱也给一像素半", () => {
    const g = timePanesGeometry(
      0,
      100,
      slotsOf(2),
      [{ kind: "bars", h: 100, values: [0.001, 100] }],
      L,
    );
    expect(g.panes[0].bars[0].h).toBe(1.5);
  });
});

describe("diverging 格", () => {
  it("以 0 为轴,上下同一个刻度;正好是 0 画一根灰的矮柱,没读数不画", () => {
    const g = timePanesGeometry(
      0,
      100,
      slotsOf(4),
      [{ kind: "diverging", h: 100, values: [10, -5, 0, null] }],
      L,
    );
    const p = g.panes[0];
    expect(p.domain.ticks).toEqual([-10, 0, 10]);
    expect(p.zeroY).toBe(56);
    expect(p.bars.map((b) => [b.i, b.sign])).toEqual([
      [0, 1],
      [1, -1],
      [2, 0],
    ]);
    expect(p.bars[0]).toMatchObject({ y: 6, h: 50 });
    expect(p.bars[1]).toMatchObject({ y: 56, h: 25 });
    expect(p.bars[2].h).toBe(1.5);
  });
});

describe("tight(小走势)", () => {
  const T: TimePanesLayout = { ...L, tight: true };

  it("线占满整格高(上下各留一成),不按刻度取整", () => {
    const panes: PaneSpec[] = [
      {
        kind: "line",
        h: 100,
        series: [
          {
            points: [
              { t: 10, v: 1_010 },
              { t: 90, v: 1_090 },
            ],
          },
        ],
      },
    ];
    const g = timePanesGeometry(0, 100, slotsOf(2), panes, T);
    expect(g.panes[0].domain).toMatchObject({ lo: 1_002, hi: 1_098 });
    expect(g.panes[0].ticks).toEqual([]);
  });

  it("线给了 min、max:就用这个范围,不取整;读数更高按读数", () => {
    const line = (v: number): PaneSpec[] => [
      {
        kind: "line",
        h: 100,
        min: 0,
        max: 5_000,
        series: [{ points: [{ t: 10, v }] }],
      },
    ];
    const g = timePanesGeometry(0, 100, slotsOf(2), line(1_234), T);
    expect(g.panes[0].domain).toMatchObject({ lo: 0, hi: 5_000 });
    const over = timePanesGeometry(0, 100, slotsOf(2), line(6_000), T);
    expect(over.panes[0].domain).toMatchObject({ lo: 0, hi: 6_000 });
  });

  it("柱子最高那根顶到上沿;正负柱最长那根顶到上沿或下沿", () => {
    const bars = timePanesGeometry(
      0,
      100,
      slotsOf(2),
      [{ kind: "bars", h: 100, values: [3, 7] }],
      T,
    ).panes[0];
    expect(bars.bars[1]).toMatchObject({ y: bars.top, h: 100 });
    const div = timePanesGeometry(
      0,
      100,
      slotsOf(2),
      [{ kind: "diverging", h: 100, values: [2, -8] }],
      T,
    ).panes[0];
    expect(div.bars[1]).toMatchObject({ y: div.top + 50, h: 50 });
    expect(div.bars[0].h).toBe(12.5);
  });
});

describe("stackCumulative", () => {
  it("从下往上累计;某个系列缺读数当 0;整段没读数是 null", () => {
    const series = [
      { values: [1, null, null], color: "a" },
      { values: [3, 2, null], color: "b" },
    ];
    expect(stackCumulative(series, 3, false)).toEqual([[1, 4], [0, 2], null]);
  });

  it("percent 换成占比;合计是 0 的段断开", () => {
    const series = [
      { values: [1, 0], color: "a" },
      { values: [3, 0], color: "b" },
    ];
    expect(stackCumulative(series, 2, true)).toEqual([[0.25, 1], null]);
  });
});

describe("updown 格", () => {
  it("每段两根:买入往上、卖出往下,同一个刻度;没读数不画,两边都是 0 画灰的矮柱", () => {
    const g = timePanesGeometry(
      0,
      100,
      slotsOf(4, (i) => ({ partial: i === 0 })),
      [
        {
          kind: "updown",
          h: 100,
          up: [40, null, 0, 10],
          down: [20, null, 0, 0],
        },
      ],
      L,
    );
    const p = g.panes[0];
    expect(p.domain.lo).toBe(-p.domain.hi);
    expect(p.domain.hi).toBeGreaterThanOrEqual(40);
    expect(p.bars.map((b) => [b.i, b.sign])).toEqual([
      [0, 1],
      [0, -1],
      [2, 0],
      [3, 1],
    ]);
    const [up, down] = p.bars;
    // 往上那根的底、往下那根的顶都在零线上;买入 40 是卖出 20 的两倍高。
    expect(up.y + up.h).toBeCloseTo(p.zeroY as number, 0);
    expect(down.y).toBe(p.zeroY);
    expect(up.h / down.h).toBeCloseTo(2, 1);
    expect(up.partial).toBe(true);
    expect(p.bars[3].partial).toBe(false);
  });
});

describe("stack 格", () => {
  const series = [
    { values: [10, 10, null, 10], color: "var(--ww-series-1)" },
    { values: [30, 30, null, 30], color: "var(--ww-series-2)" },
  ];

  it("面积:每层连续的一段一个闭合 path,缺口断开;单独一段画成一根柱那么宽", () => {
    const g = timePanesGeometry(
      0,
      100,
      slotsOf(4),
      [{ kind: "stack", h: 100, shape: "area", series }],
      L,
    );
    const p = g.panes[0];
    expect(p.domain).toMatchObject({ lo: 0, hi: 40 });
    // 两层 × 两段(0–1 一段,3 单独一段)。
    expect(p.areas).toHaveLength(4);
    expect(p.areas.every((a) => a.d.endsWith("Z"))).toBe(true);
    // 单独那一段(第 4 段,中线 185)画成一根柱那么宽:左右两个点各离中线 7。
    const lone = p.areas.filter((a) => a.layer === 0)[1];
    expect(lone.edge.startsWith("M178,")).toBe(true);
    expect(lone.edge).toContain(" L192,");
    // 底下那一层从 0 线起。
    expect(p.areas[0].d).toContain(`,${p.bottom}`);
  });

  it("100%:纵轴 0…1,每段堆满", () => {
    const g = timePanesGeometry(
      0,
      100,
      slotsOf(4),
      [{ kind: "stack", h: 100, shape: "area", percent: true, series }],
      L,
    );
    const p = g.panes[0];
    expect(p.domain).toMatchObject({ lo: 0, hi: 1 });
    const topLayer = p.areas.filter((a) => a.layer === 1);
    expect(topLayer.every((a) => a.edge.includes(`,${p.top}`))).toBe(true);
  });

  it("面积右端直接标名:最后一段,每层写在自己那一截的中间;一点厚度都没有的层不标", () => {
    const labelled = [
      { values: [10, 10, null, 10], color: "a", label: "Sports" },
      { values: [30, 30, null, 0], color: "b", label: "Other" },
      { values: [5, 5, null, 30], color: "c", label: "Crypto" },
    ];
    const g = timePanesGeometry(
      0,
      100,
      slotsOf(4),
      [{ kind: "stack", h: 100, shape: "area", series: labelled }],
      { ...L, width: 400 },
    );
    const p = g.panes[0];
    // 右边让出名字的宽度。
    expect(g.x1).toBeLessThan(400 - 10);
    expect(p.endLabels.map((l) => l.text)).toEqual(["Sports", "Crypto"]);
    for (const l of p.endLabels) expect(l.x).toBeCloseTo(g.x1 + 6, 0);
    // Sports 在下面(0–10),Crypto 在上面(10–40):纵坐标 Sports 更大。
    expect(p.endLabels[0].y).toBeGreaterThan(p.endLabels[1].y);
    // 柱子不标。
    const bars = timePanesGeometry(
      0,
      100,
      slotsOf(4),
      [{ kind: "stack", h: 100, shape: "bars", series: labelled }],
      { ...L, width: 400 },
    );
    expect(bars.panes[0].endLabels).toEqual([]);
    expect(bars.x1).toBe(400 - 10);
  });

  it("柱子:每段一根,按截分颜色,只读到一部分的段标出来", () => {
    const g = timePanesGeometry(
      0,
      100,
      slotsOf(4, (i) => ({ partial: i === 3 })),
      [{ kind: "stack", h: 100, shape: "bars", series }],
      L,
    );
    const p = g.panes[0];
    expect(p.stacks.map((s) => s.i)).toEqual([0, 1, 3]);
    expect(p.stacks[0].segs.map((s) => s.color)).toEqual([
      "var(--ww-series-1)",
      "var(--ww-series-2)",
    ]);
    // 两截加起来是整根(含一像素的缝)。
    const total = p.stacks[0].segs.reduce((a, s) => a + s.h, 0);
    expect(total).toBeCloseTo(99, 0);
    expect(p.stacks[2].partial).toBe(true);
  });
});

describe("stack 格 signed", () => {
  it("正的从 0 往上堆、负的从 0 往下堆;同一边第二截让出 1px;全没读数的段不画", () => {
    const g = timePanesGeometry(
      0,
      100,
      slotsOf(3),
      [
        {
          kind: "stack",
          h: 100,
          shape: "bars",
          signed: true,
          series: [
            { values: [30, -20, null], color: "a" },
            { values: [10, -20, null], color: "b" },
            { values: [-10, 0, null], color: "c" },
          ],
        },
      ],
      L,
    );
    const p = g.panes[0];
    expect(p.domain.lo).toBeLessThanOrEqual(-40);
    expect(p.domain.hi).toBeGreaterThanOrEqual(40);
    expect(p.stacks.map((b) => b.i)).toEqual([0, 1]);
    const zy = p.zeroY as number;
    expect(zy).toBeGreaterThan(p.top);
    expect(zy).toBeLessThan(p.bottom);
    const [a0, b0, c0] = p.stacks[0].segs;
    // 第一截贴着 0 往上,第二截叠在它上面,中间 1px 缝。
    expect(a0.y + a0.h).toBeCloseTo(zy, 0);
    expect(b0.y + b0.h).toBeCloseTo(a0.y - 1, 0);
    // 负的从 0 往下。
    expect(c0.y).toBeCloseTo(zy, 0);
    expect(c0.h).toBeGreaterThan(0);
    // 第二段两截都往下,读到 0 的那一层没有高度。
    const [a1, b1, c1] = p.stacks[1].segs;
    expect(a1.y).toBeCloseTo(zy, 0);
    expect(b1.y).toBeCloseTo(a1.y + a1.h + 1, 0);
    expect(c1.h).toBe(0);
    // 往上 40 和往下 40 一样长。
    expect(a1.h + b1.h + 1).toBeCloseTo(a0.h + b0.h + 1, 0);
  });
});

describe("candles 格", () => {
  it("实体从开到收,影线从低到高;收高是绿、收低是红、一样是灰", () => {
    const g = timePanesGeometry(
      0,
      100,
      slotsOf(3),
      [
        {
          kind: "candles",
          h: 100,
          candles: [
            { o: 40, h: 60, l: 30, c: 50 },
            { o: 50, h: 55, l: 35, c: 40 },
            null,
          ],
        },
      ],
      L,
    );
    const p = g.panes[0];
    expect(p.candles.map((c) => c.sign)).toEqual([1, -1]);
    const up = p.candles[0];
    expect(up.wickTop).toBeLessThan(up.bodyY);
    expect(up.wickBottom).toBeGreaterThan(up.bodyY + up.bodyH);
    expect(p.domain.lo).toBeLessThanOrEqual(30);
    expect(p.domain.hi).toBeGreaterThanOrEqual(60);
  });

  it("开收一样的实体至少一像素", () => {
    const g = timePanesGeometry(
      0,
      100,
      slotsOf(1),
      [{ kind: "candles", h: 100, candles: [{ o: 50, h: 52, l: 48, c: 50 }] }],
      L,
    );
    expect(g.panes[0].candles[0]).toMatchObject({ sign: 0, bodyH: 1 });
  });

  it("叠的点和竖虚线:点让纵轴框进来,横轴范围外的都不画;max 管留白", () => {
    const g = timePanesGeometry(
      0,
      100,
      slotsOf(2),
      [
        {
          kind: "candles",
          h: 100,
          max: 100,
          candles: [
            { o: 40, h: 60, l: 30, c: 50 },
            { o: 50, h: 55, l: 35, c: 40 },
          ],
          marks: [
            { t: 25, v: 97, color: "a", r: 4 },
            { t: 150, v: -50, color: "b", r: 4 },
          ],
          flags: [
            { t: 50, color: "f" },
            { t: -10, color: "g" },
          ],
        },
      ],
      L,
    );
    const p = g.panes[0];
    expect(p.marks).toHaveLength(1);
    expect(p.marks[0]).toMatchObject({ color: "a", r: 4 });
    expect(p.domain.hi).toBe(100);
    expect(p.domain.lo).toBeGreaterThanOrEqual(0);
    expect(p.marks[0].y).toBeCloseTo(p.yOf(97), 0);
    // 竖虚线也只画横轴范围里的。
    expect(p.flags).toEqual([{ x: (g.x0 + g.x1) / 2, color: "f" }]);
  });
});

describe("小工具", () => {
  it("lineRuns:null 断开", () => {
    const r = lineRuns(
      [{ t: 0, v: 0 }, { t: 1, v: 1 }, null, { t: 3, v: 3 }],
      (t) => t * 10,
      (v) => v,
    );
    expect(r.paths).toEqual(["M0,0 L10,1"]);
    expect(r.dots).toEqual([{ x: 30, y: 3 }]);
    expect(r.areas).toEqual([]);
  });

  it("lineRuns:给了底就每段连续的线一块面积,落单的点没有", () => {
    const r = lineRuns(
      [{ t: 0, v: 0 }, { t: 1, v: 1 }, null, { t: 3, v: 3 }],
      (t) => t * 10,
      (v) => v,
      20,
    );
    expect(r.areas).toEqual(["M0,0 L10,1 L10,20 L0,20 Z"]);
  });

  it("lastPointIn:这一段里的最后一个读数", () => {
    const pts = [{ t: 0, v: 1 }, { t: 5, v: 2 }, null, { t: 10, v: 3 }];
    expect(lastPointIn(pts, 0, 10)).toEqual({ t: 5, v: 2 });
    expect(lastPointIn(pts, 6, 9)).toBeNull();
  });

  it("nearestSlot:落在段里就是那一段,在段外取最近的", () => {
    const s = [
      { left: 0, right: 10, mid: 5 },
      { left: 20, right: 30, mid: 25 },
    ];
    expect(nearestSlot(s, 3)).toBe(0);
    expect(nearestSlot(s, 16)).toBe(1);
    expect(nearestSlot(s, 99)).toBe(1);
    expect(nearestSlot([], 3)).toBe(-1);
  });

  it("markWidth:段宽的七成,夹在两头", () => {
    expect(markWidth(10, 1.5, 14)).toBe(7);
    expect(markWidth(1, 1.5, 14)).toBe(1.5);
    expect(markWidth(100, 1.5, 14)).toBe(14);
  });
});
