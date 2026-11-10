// 方块树图(热力图)的摆法。纯函数,有测试;画在 ./Treemap.tsx。
//
// 用的是 squarified 这一种:把数从大到小排好,一条一条地切。每一条沿着剩下那块地方
// 较短的一边排,往这一条里加下一块会让最扁的那一块更扁,就收住、另起一条。这样每一块
// 都尽量接近方形,小块也放得下两行字。
//
// 面积和数成正比,所有块正好铺满整块地方,互不重叠。不是正数的项(0、负数、NaN)不画。

export interface TreemapRect {
  /** 这一块对应输入里的第几项。 */
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 这一条里最扁的那一块,长边是短边的几倍。areas 从大到小,所以只看头和尾。 */
function worstRatio(
  largest: number,
  smallest: number,
  sum: number,
  side: number,
): number {
  const s2 = side * side;
  const sum2 = sum * sum;
  return Math.max((s2 * largest) / sum2, sum2 / (s2 * smallest));
}

/**
 * 把 values 摆进 width × height。返回的块按数从大到小(一样大的按输入的先后),index 指回
 * 输入的位置。宽或高不是正数、或者没有一个正数,就是空的。
 */
export function treemapLayout(
  values: readonly number[],
  width: number,
  height: number,
): TreemapRect[] {
  if (!(width > 0) || !(height > 0)) return [];
  const items = values
    .map((v, index) => ({ v, index }))
    .filter((i) => Number.isFinite(i.v) && i.v > 0)
    .sort((a, b) => b.v - a.v || a.index - b.index);
  if (items.length === 0) return [];
  let total = 0;
  for (const i of items) total += i.v;
  const scale = (width * height) / total;
  const areas = items.map((i) => i.v * scale);

  const out: TreemapRect[] = [];
  let x = 0;
  let y = 0;
  let w = width;
  let h = height;
  let from = 0;
  while (from < items.length) {
    const side = Math.min(w, h);
    let to = from + 1;
    let sum = areas[from];
    let worst = worstRatio(areas[from], areas[from], sum, side);
    while (to < items.length) {
      const nextSum = sum + areas[to];
      const next = worstRatio(areas[from], areas[to], nextSum, side);
      if (next > worst) break;
      sum = nextSum;
      worst = next;
      to += 1;
    }
    // 最后一条吃掉剩下的全部:厚度直接取剩下的那一边,免得浮点误差留一道缝。
    const last = to === items.length;
    const wide = w >= h;
    const thick = last ? (wide ? w : h) : sum / side;
    let offset = 0;
    for (let k = from; k < to; k++) {
      const len = k === to - 1 ? side - offset : areas[k] / (sum / side);
      out.push(
        wide
          ? { index: items[k].index, x, y: y + offset, w: thick, h: len }
          : { index: items[k].index, x: x + offset, y, w: len, h: thick },
      );
      offset += len;
    }
    if (wide) {
      x += thick;
      w -= thick;
    } else {
      y += thick;
      h -= thick;
    }
    from = to;
  }
  return out;
}

// ---------------------------------------------------------------- 块里写什么

/** 块小到这个程度就不写名字 / 什么都不写(像素)。 */
const NAME_MIN_W = 72;
const NAME_MIN_H = 40;
const SUB_MIN_W = 44;
const SUB_MIN_H = 20;
/** 够高的块名字可以占两行。 */
const TWO_LINE_MIN_H = 62;
/** 块左右两边的留白,和一个字大约多宽(12px 的拉丁字母和数字;估的,只用来决定写不写)。 */
const CELL_PAD_X = 12;
const CHAR_W = 6.4;
/** 名字至少要露出这么多个字才写;整个名字比这还短,就要整个放得下。 */
const NAME_MIN_CHARS = 22;
/** 两行只在词之间断,每行末尾要空出几个字:两行按 1.8 行算。 */
const TWO_LINE_ROOM = 1.8;

export interface TreemapLabel {
  /** 名字占几行;0 = 这一块不写名字。 */
  nameLines: 0 | 1 | 2;
  /** 写不写下面那一行数。 */
  sub: boolean;
}

/**
 * 一块 w × h 的地方里写什么。名字被截得只剩头两三个词的时候(「Will the…」)等于没写,
 * 还占地方:估一下放得下几个字,不够就只留那一行数,完整的名字在悬停说明里。
 */
export function treemapLabel(name: string, w: number, h: number): TreemapLabel {
  const sub = w >= SUB_MIN_W && h >= SUB_MIN_H;
  if (w < NAME_MIN_W || h < NAME_MIN_H) return { nameLines: 0, sub };
  const lines = h >= TWO_LINE_MIN_H ? 2 : 1;
  const perLine = Math.floor((w - CELL_PAD_X) / CHAR_W);
  const room = lines === 2 ? perLine * TWO_LINE_ROOM : perLine;
  const need = Math.min([...name].length, NAME_MIN_CHARS);
  return { nameLines: room >= need ? lines : 0, sub };
}
