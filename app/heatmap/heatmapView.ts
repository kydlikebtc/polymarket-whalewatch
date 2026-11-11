import {
  HEATGRID_BIG_FLOORS,
  HEATGRID_REST,
  HEATMAP_TILES,
  OI_CHANGE_INDEX,
  OI_FLAT_CHANGE,
  OI_HEAT_CAP,
  PRICE_CHANGE_INDEX,
  type HeatCover,
  type HeatGrid,
  type HeatTile,
} from "../../lib/heatmapRules";
import {
  FILTER_DIMS,
  type FilterDim,
  type FilterMinUsd,
  type FilterWindow,
} from "../../lib/siteFilterRules";
import type { Tone } from "../format";
import { HEAT_CAP, heatTone } from "../home/overviewView";

// 热力图页(/heatmap)的页面逻辑:纯函数,有测试。数是 lib/heatmap.ts 算好的(「只看自选」
// 时是页面拿 /api/markets 的整张表转的),这里只管:画哪些块、怎么分组、块是什么颜色;
// 格子的行怎么排、每一格多深、哪几列没有读数。
// 从 lib 只拿类型和不带依赖的常数:这个文件会打进浏览器的包。

/** 这一页读全局筛选的全部四样。 */
export const HEATMAP_DIMS: readonly FilterDim[] = FILTER_DIMS;

/** 面积按什么:24h 成交,或未平仓量。 */
export type HeatArea = "vol" | "oi";
/** 颜色按什么:价格变化,或未平仓量变化。 */
export type HeatColor = "price" | "oi";
/** 格子:最近 48 小时(按小时)或最近 30 天(按天)。 */
export type GridSpan = "hours" | "days";
/** 格子里是什么:成交,或大单(买卖合计)。 */
export type GridMeasure = "vol" | "big";

// ---------------------------------------------------------------- 市场热力图

/** 一块平均至少要这么大(像素²):地方小就少画几块,手机上不会挤成一道道颜色。 */
export const TILE_AREA_PX = 4_000;
/** 再小的地方也至少画这么多块。 */
export const TILE_MIN = 12;

/** w × h 的地方最多画几块。 */
export function tileBudget(w: number, h: number): number {
  if (!(w > 0) || !(h > 0)) return 0;
  return Math.max(
    TILE_MIN,
    Math.min(HEATMAP_TILES, Math.floor((w * h) / TILE_AREA_PX)),
  );
}

/** 一块的面积;没有就是 null(这种面积下不画)。 */
export const tileArea = (x: HeatTile, area: HeatArea): number | null =>
  area === "vol" ? x.vol24 : x.oi;

/** 按面积从大到小;没有这种面积的不要。最多 HEATMAP_TILES 块(页面再按地方大小少画)。 */
export function tilesFor(
  tiles: readonly HeatTile[],
  area: HeatArea,
): HeatTile[] {
  return tiles
    .filter((x) => (tileArea(x, area) ?? 0) > 0)
    .sort((a, b) => (tileArea(b, area) ?? 0) - (tileArea(a, area) ?? 0))
    .slice(0, HEATMAP_TILES);
}

export interface TileGroup {
  /** 品类名(筛选里的叫法),或二级品类名(没有二级品类是 '')。 */
  key: string;
  /** 这一组的面积合计。 */
  total: number;
  tiles: HeatTile[];
}

/**
 * 分组:全部品类时一组一个品类,选了品类时一组一个二级品类。组按合计从大到小(一样大按
 * 名字),组里保持 tiles 的先后(已经按面积排好)。
 */
export function groupTiles(
  tiles: readonly HeatTile[],
  by: "cat" | "sub",
  area: HeatArea,
): TileGroup[] {
  const groups = new Map<string, TileGroup>();
  for (const x of tiles) {
    const key = by === "cat" ? x.cat : (x.subcategory ?? "");
    let g = groups.get(key);
    if (!g) {
      g = { key, total: 0, tiles: [] };
      groups.set(key, g);
    }
    g.total += tileArea(x, area) ?? 0;
    g.tiles.push(x);
  }
  return [...groups.values()].sort(
    (a, b) =>
      b.total - a.total || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
}

/** 这个时间窗、这种颜色的读数:价格差,或未平仓量变化(7 日用 24 小时的)。 */
export function tileChange(
  x: HeatTile,
  color: HeatColor,
  win: FilterWindow,
): number | null {
  return color === "price"
    ? x.ch[PRICE_CHANGE_INDEX[win]]
    : x.oiCh[OI_CHANGE_INDEX[win]];
}

/** 一块的颜色和深浅(和首页那张同一个算法,封顶值、持平的死区按颜色换)。 */
export function tileTone(
  x: HeatTile,
  color: HeatColor,
  win: FilterWindow,
): { tone: Tone; pct: number } {
  const ch = tileChange(x, color, win);
  return color === "price"
    ? heatTone(ch, HEAT_CAP[win])
    : heatTone(ch, OI_HEAT_CAP[win], OI_FLAT_CHANGE);
}

/** 图例两端写多少:价格是 ±几美分,未平仓量是 ±百分之几。 */
export function legendCap(color: HeatColor, win: FilterWindow): string {
  return color === "price"
    ? `${Math.round(HEAT_CAP[win] * 100)}¢`
    : `${Math.round(OI_HEAT_CAP[win] * 100)}%`;
}

// ---------------------------------------------------------------- 品类 × 时间

/** 每一格的深浅:最浅、最深各掺几成字的颜色(百分数)。0 的格子只有一点点。 */
export const GRID_ZERO_PCT = 3;
export const GRID_MIN_PCT = 8;
export const GRID_MAX_PCT = 64;

/**
 * 一格的深浅:和这一行最多的那一格比,按比例走。不像热力图那样按平方根:一行里的数多半
 * 只差几倍,按平方根走就都挤在深的那一头,看不出一天里的起伏。
 */
export function gridInk(v: number | null, rowMax: number): number {
  if (v == null) return 0;
  if (!(v > 0) || !(rowMax > 0)) return GRID_ZERO_PCT;
  const k = Math.min(1, v / rowMax);
  return Math.round(GRID_MIN_PCT + (GRID_MAX_PCT - GRID_MIN_PCT) * k);
}

export interface GridViewRow {
  key: string;
  rest: number | null;
  cells: (number | null)[];
  /** 有读数的格子加起来;有只读到一部分的格子时是下限。 */
  total: number;
  /** 这一行最多的那一格(没有就是 0)。 */
  max: number;
}

export interface GridView {
  cols: number[];
  step: number;
  /** 每一列:读全了、只读到一部分、没有读数。 */
  cover: HeatCover[];
  /** 只读到一部分的列从哪一刻起(按天的大单);别的是 null。 */
  from: (number | null)[];
  /** 这一样从哪一刻开始有记录。 */
  since: number | null;
  rows: GridViewRow[];
  /** 有没有只读到一部分的列:合计是下限。 */
  partial: boolean;
}

/** 最小金额 → HeatGridRow.big 的第几个数组。 */
export function floorIndex(min: FilterMinUsd): 0 | 1 | 2 {
  const i = (HEATGRID_BIG_FLOORS as readonly number[]).indexOf(min);
  return (i < 0 ? 0 : i) as 0 | 1 | 2;
}

/** 一档格子 → 要画的样子:取成交或某一档下限的大单,行按合计从大到小,「其余」在最后。 */
export function gridView(
  grid: HeatGrid,
  measure: GridMeasure,
  min: FilterMinUsd,
): GridView {
  const fi = floorIndex(min);
  const cover: HeatCover[] =
    measure === "vol"
      ? grid.volOk.map((ok) => (ok ? "full" : "none"))
      : grid.bigCover;
  const rows = grid.rows.map((r): GridViewRow => {
    const src = measure === "vol" ? r.vol : r.big[fi];
    const cells = src.map((v, i) => (cover[i] === "none" ? null : v));
    let total = 0;
    let max = 0;
    for (const v of cells) {
      if (v == null) continue;
      total += v;
      if (v > max) max = v;
    }
    return { key: r.key, rest: r.rest ?? null, cells, total, max };
  });
  const isRest = (r: GridViewRow): boolean => r.key === HEATGRID_REST;
  rows.sort(
    (a, b) =>
      Number(isRest(a)) - Number(isRest(b)) ||
      b.total - a.total ||
      (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
  return {
    cols: grid.cols,
    step: grid.step,
    cover,
    from: measure === "vol" ? grid.cols.map(() => null) : grid.bigFrom,
    since: measure === "vol" ? grid.volSince : grid.bigSince,
    rows,
    partial: cover.includes("partial"),
  };
}

/**
 * 卡底要说的缺口:有记录以前的列不算缺(那是「还没开始记」),之后没有读数的列、只读到
 * 一部分的列各几列。
 */
export function gridGaps(v: GridView): {
  before: number;
  missing: number;
  partial: number;
} {
  let before = 0;
  let missing = 0;
  let partial = 0;
  v.cols.forEach((ts, i) => {
    if (v.cover[i] === "partial") partial += 1;
    else if (v.cover[i] === "none") {
      if (v.since == null || ts + v.step <= v.since) before += 1;
      else missing += 1;
    }
  });
  return { before, missing, partial };
}

/**
 * 一个表头的字往右至少要有这么多列才写:手机上一列不到 7 像素,「18:00」要 5 列才放得下,
 * 再少就伸出格子。
 */
export const GRID_LABEL_MIN_COLS = 5;

/**
 * 表头哪几列写字:按小时的写本地时间整 6 点的那几列(零点写日期),按天的从第一列起每 5 列
 * 写一个(写 UTC 日期)。一个字从它那一列往右占到下一个字为止(./HeatGrid.tsx);离最右边
 * 不到 GRID_LABEL_MIN_COLS 列的不写。返回每一列的字,不写的是 null。
 */
export function gridColLabels(
  cols: readonly number[],
  step: number,
  localHour: (ts: number) => number,
  dateText: (ts: number) => string,
  hourText: (ts: number) => string,
): (string | null)[] {
  const n = cols.length;
  return cols.map((ts, i) => {
    if (n - i < GRID_LABEL_MIN_COLS) return null;
    if (step >= 86_400) return i % 5 === 0 ? dateText(ts) : null;
    const h = localHour(ts);
    if (h === 0) return dateText(ts);
    return h % 6 === 0 ? hourText(ts) : null;
  });
}
