import { describe, expect, it } from "vitest";
import {
  cutGroups,
  groupedTreemapLayout,
  type GroupRect,
  type GroupedItemRect,
} from "./groupedTreemapLayout";

const OPTS = { header: 20, gap: 1, minHeaderW: 72, minHeaderH: 52 };
const area = (r: { w: number; h: number }): number => r.w * r.h;

/** 两块有没有叠在一起(挨着边不算)。 */
function overlaps(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): boolean {
  const eps = 1e-6;
  return (
    a.x < b.x + b.w - eps &&
    b.x < a.x + a.w - eps &&
    a.y < b.y + b.h - eps &&
    b.y < a.y + a.h - eps
  );
}

/** 组里的块都在组的里面:四边收进 gap,有标题条的再让出顶上那一条。 */
function expectInside(g: GroupRect, items: GroupedItemRect[]): void {
  const top = g.y + OPTS.gap + (g.header ? OPTS.header : 0);
  for (const it of items) {
    expect(it.x).toBeGreaterThanOrEqual(g.x + OPTS.gap - 1e-6);
    expect(it.y).toBeGreaterThanOrEqual(top - 1e-6);
    expect(it.x + it.w).toBeLessThanOrEqual(g.x + g.w - OPTS.gap + 1e-6);
    expect(it.y + it.h).toBeLessThanOrEqual(g.y + g.h - OPTS.gap + 1e-6);
  }
}

describe("groupedTreemapLayout", () => {
  it("没有可画的就是空的:不是正数的项不算,一个正数都没有的组不画", () => {
    expect(groupedTreemapLayout([], 600, 400, OPTS)).toEqual({
      groups: [],
      items: [],
    });
    const out = groupedTreemapLayout([[0, -1, Number.NaN], [5]], 600, 400, OPTS);
    expect(out.groups.map((g) => g.index)).toEqual([1]);
    expect(out.items.map((i) => [i.group, i.index])).toEqual([[1, 0]]);
    expect(groupedTreemapLayout([[1]], 0, 400, OPTS).groups).toEqual([]);
  });

  it("组按合计切整块地方,组里的块在组里面、互不重叠,和数成正比", () => {
    const groups = [
      [300, 100],
      [200, 150, 50],
      [200],
    ];
    const { groups: gr, items } = groupedTreemapLayout(groups, 800, 500, OPTS);
    expect(gr).toHaveLength(3);
    // 组铺满整块,面积和合计成正比(400 : 400 : 200)。
    expect(gr.reduce((a, g) => a + area(g), 0)).toBeCloseTo(800 * 500, 4);
    const byIndex = new Map(gr.map((g) => [g.index, g]));
    expect(area(byIndex.get(0)!) / area(byIndex.get(2)!)).toBeCloseTo(2, 4);
    expect(area(byIndex.get(1)!) / area(byIndex.get(2)!)).toBeCloseTo(2, 4);
    for (let i = 0; i < gr.length; i++) {
      for (let j = i + 1; j < gr.length; j++) {
        expect(overlaps(gr[i], gr[j])).toBe(false);
      }
    }
    // 每一组够大,都有标题条;组里的块在组里面,组内面积和数成正比。
    for (const g of gr) {
      expect(g.header).toBe(true);
      const mine = items.filter((it) => it.group === g.index);
      expect(mine).toHaveLength(groups[g.index].length);
      expectInside(g, mine);
      for (let i = 0; i < mine.length; i++) {
        for (let j = i + 1; j < mine.length; j++) {
          expect(overlaps(mine[i], mine[j])).toBe(false);
        }
      }
      const inner =
        (g.w - 2 * OPTS.gap) * (g.h - 2 * OPTS.gap - OPTS.header);
      const total = groups[g.index].reduce((a, v) => a + v, 0);
      for (const it of mine) {
        expect(area(it) / inner).toBeCloseTo(groups[g.index][it.index] / total, 4);
      }
    }
  });

  it("太窄、太矮的组不给标题条;收了边就没地方的组不收边", () => {
    // 一大一小:小的那一组只有 600 × 20 那么大。
    const { groups: gr, items } = groupedTreemapLayout(
      [[970], [30]],
      600,
      620,
      OPTS,
    );
    const small = gr.find((g) => g.index === 1)!;
    expect(small.h).toBeLessThan(OPTS.minHeaderH);
    expect(small.header).toBe(false);
    expectInside(
      small,
      items.filter((it) => it.group === 1),
    );
    // 一像素宽的组:收不了边,块就是整个组。
    const thin = groupedTreemapLayout([[1]], 1, 300, OPTS);
    expect(thin.groups[0]).toMatchObject({ x: 0, y: 0, w: 1, h: 300, header: false });
    expect(thin.items[0]).toMatchObject({ x: 0, y: 0, w: 1, h: 300 });
  });
});

describe("cutGroups", () => {
  const g = (key: string, ...values: number[]) => ({
    key,
    items: values.map((value, i) => ({ id: `${key}${i}`, value })),
  });

  it("所有组放在一起取最大的 n 块,放回各自的组,保持先后;没剩下的组去掉", () => {
    const out = cutGroups([g("a", 5, 1), g("b", 9, 4, 3), g("c", 2)], 3);
    expect(out.map((x) => [x.key, x.items.map((i) => i.id)])).toEqual([
      ["a", ["a0"]],
      ["b", ["b0", "b1"]],
    ]);
  });

  it("一样大按组的先后、组里的先后;不是正数的不算;n 不是正数一块都不留", () => {
    const out = cutGroups([g("a", 0, 2), g("b", 2, -1, 2)], 2);
    expect(out.map((x) => [x.key, x.items.map((i) => i.id)])).toEqual([
      ["a", ["a1"]],
      ["b", ["b0"]],
    ]);
    expect(cutGroups([g("a", 1)], 0)).toEqual([]);
    expect(cutGroups([g("a", 1)], -3)).toEqual([]);
  });

  it("n 比块多:全留下(不是正数的照样去掉),组里别的字段原样带着", () => {
    const groups = [{ ...g("a", 3, 0), label: "A" }];
    expect(cutGroups(groups, 10)).toEqual([
      { key: "a", label: "A", items: [{ id: "a0", value: 3 }] },
    ]);
  });
});
