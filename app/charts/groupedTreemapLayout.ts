import { treemapLayout } from "./treemapLayout";

// 分组的方块树图(热力图页):先按每组的合计把整块地方切给各组,再在每一组里摆它自己的块。
// 纯函数,有测试;画在 ./GroupedTreemap.tsx。两层用的都是 ./treemapLayout 的 squarified。
//
// 每一组四边各收进 gap 像素(组和组之间露出一道线),够大的组顶上再让出一条 header 高的
// 标题。所以块的面积在组内和数成正比,跨组大致成正比:标题和缝从每组里扣掉的那一点不按
// 比例。不是正数的项不画;一组里一个正数都没有,这一组不画。

export interface GroupRect {
  /** 这一组对应输入里的第几组。 */
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 这一组顶上有没有标题条。 */
  header: boolean;
}

export interface GroupedItemRect {
  /** 第几组、组里第几项(都是输入里的位置)。 */
  group: number;
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface GroupedLayoutOptions {
  /** 标题条多高(像素)。 */
  header: number;
  /** 每一组四边收进去多少(像素)。 */
  gap: number;
  /** 组至少这么宽、这么高才给标题条。 */
  minHeaderW: number;
  minHeaderH: number;
}

const positive = (v: number): boolean => Number.isFinite(v) && v > 0;

export function groupedTreemapLayout(
  groups: readonly (readonly number[])[],
  width: number,
  height: number,
  opts: GroupedLayoutOptions,
): { groups: GroupRect[]; items: GroupedItemRect[] } {
  const totals = groups.map((g) =>
    g.reduce((a, v) => (positive(v) ? a + v : a), 0),
  );
  const outGroups: GroupRect[] = [];
  const outItems: GroupedItemRect[] = [];
  for (const r of treemapLayout(totals, width, height)) {
    let header = r.w >= opts.minHeaderW && r.h >= opts.minHeaderH;
    let x = r.x + opts.gap;
    let y = r.y + opts.gap + (header ? opts.header : 0);
    let w = r.w - 2 * opts.gap;
    let h = r.h - 2 * opts.gap - (header ? opts.header : 0);
    // 太窄、太矮的组不收边、不给标题:收了就没地方了。
    if (!(w > 0) || !(h > 0)) {
      header = false;
      x = r.x;
      y = r.y;
      w = r.w;
      h = r.h;
    }
    outGroups.push({ index: r.index, x: r.x, y: r.y, w: r.w, h: r.h, header });
    for (const it of treemapLayout(groups[r.index], w, h)) {
      outItems.push({
        group: r.index,
        index: it.index,
        x: x + it.x,
        y: y + it.y,
        w: it.w,
        h: it.h,
      });
    }
  }
  return { groups: outGroups, items: outItems };
}

/**
 * 只画最大的 n 块:所有组的项放在一起按数从大到小(一样大按先后)取前 n 个,再放回各自的
 * 组里,保持组和组里的先后;一块都没剩的组去掉。不是正数的项不算。
 */
export function cutGroups<G extends { items: readonly { value: number }[] }>(
  groups: readonly G[],
  n: number,
): G[] {
  const all: { g: number; i: number; v: number }[] = [];
  groups.forEach((group, g) =>
    group.items.forEach((it, i) => {
      if (positive(it.value)) all.push({ g, i, v: it.value });
    }),
  );
  all.sort((a, b) => b.v - a.v || a.g - b.g || a.i - b.i);
  const keep = new Set(
    all.slice(0, Math.max(0, n)).map((x) => `${x.g}:${x.i}`),
  );
  const out: G[] = [];
  groups.forEach((group, g) => {
    const items = group.items.filter((_, i) => keep.has(`${g}:${i}`));
    if (items.length > 0) out.push({ ...group, items });
  });
  return out;
}
