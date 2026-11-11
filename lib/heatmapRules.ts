import { isDefaultRow } from "./boardLists";
import type { BoardRow } from "./marketsBoard";
import {
  FILTER_MIN_USD_CHOICES,
  filterCatKey,
  matchesFilterCat,
  type FilterWindow,
} from "./siteFilterRules";

// 热力图页(/heatmap,Coinglass 方向第三期 ③ G6 + G7,2026-11-11)的规则和接口的形状。
// 页面(浏览器)和读取层(lib/heatmap.ts)共用;只从 lib 拿类型和不带依赖的纯函数
// (lib/boardLists.ts、lib/siteFilterRules.ts),打进浏览器的包不会带上读库的代码。
//
// 两块:
//   市场热力图(G6) 一块一个市场。面积是 24h 成交或未平仓量,颜色是所选时间窗里的价格
//                   变化或未平仓量变化。数就是总表(lib/marketsBoard.ts)那一行。
//   品类 × 时间(G7) 行是品类(选了品类就是它的二级品类),列是最近 48 个整点小时或最近
//                   30 天,格子是那一段的成交或大单(买卖合计)。
//
// 只是展示和研究读数:不写 alerts,不进战绩、评分、信号总线和推送。

/** 热力图最多画几个市场。屏幕小的时候页面按面积再少画一些。 */
export const HEATMAP_TILES = 150;
/** 品类 × 时间:按小时这一档几列、按天这一档几列。 */
export const HEATGRID_HOURS = 48;
export const HEATGRID_DAYS = 30;
/** 格子最多列几行;再多的并成最后一行「其余」。 */
export const HEATGRID_ROWS = 12;
/** 「其余」那一行的 key:品类名和二级品类名都不会是它。 */
export const HEATGRID_REST = "*";
/**
 * 「大单」的三档下限,和全局筛选的最小金额一一对上(资金流小时桶的三条线,
 * lib/flowBuckets.ts)。HeatGridRow.big 的第 i 个数组就是单笔不小于第 i 档的合计。
 */
export const HEATGRID_BIG_FLOORS = FILTER_MIN_USD_CHOICES;

/**
 * 未平仓量变化的颜色到多少封顶(0.2 = 变了 20%)。和价格的 HEAT_CAP 一样,窗口越长
 * 封顶值越宽。没有 7 天的未平仓量变化:7 日这一档按 24 小时上色,页面会说。
 */
export const OI_HEAT_CAP: Record<FilterWindow, number> = {
  "1h": 0.04,
  "4h": 0.08,
  "24h": 0.2,
  "7d": 0.2,
};
/** 未平仓量变化在 ±0.5% 以内算持平。 */
export const OI_FLAT_CHANGE = 0.005;

/** 每个时间窗的未平仓量变化取 HeatTile.oiCh 的第几个;7 日没有,用 24 小时那个。 */
export const OI_CHANGE_INDEX: Record<FilterWindow, 0 | 1 | 2> = {
  "1h": 0,
  "4h": 1,
  "24h": 2,
  "7d": 2,
};
/** 每个时间窗的价格变化取 HeatTile.ch 的第几个。 */
export const PRICE_CHANGE_INDEX: Record<FilterWindow, 0 | 1 | 2 | 3> = {
  "1h": 0,
  "4h": 1,
  "24h": 2,
  "7d": 3,
};

// ---------------------------------------------------------------- 接口的形状

/** 热力图上的一块。 */
export interface HeatTile {
  conditionId: string;
  title: string;
  /** 筛选里的品类名(gamma 的品类名,或 FILTER_CAT_OTHER)。 */
  cat: string;
  subcategory: string | null;
  vol24: number | null;
  /**
   * 未平仓量:只给有新鲜读数、不是负风险盘的(负风险盘的读数跟着价格动,和别的市场
   * 比不了)。没有是 null。
   */
  oi: number | null;
  negRisk: boolean;
  price: number | null;
  /** 价格差:1 小时、4 小时、24 小时、7 天。 */
  ch: [number | null, number | null, number | null, number | null];
  /** 未平仓量变化:1 小时、4 小时、24 小时(0.12 = +12%);负风险盘都是 null。 */
  oiCh: [number | null, number | null, number | null];
}

/** 一列读全了没有:读全了、只读到一部分(数是下限)、没有读数。 */
export type HeatCover = "full" | "partial" | "none";

export interface HeatGridRow {
  /** 品类名(筛选里的叫法)或二级品类名(没有二级品类是 '');「其余」是 HEATGRID_REST。 */
  key: string;
  /** 并进「其余」的有几个。 */
  rest?: number;
  /** 每一列的成交(美元);这一列没有读数是 null。 */
  vol: (number | null)[];
  /** 每一列的大单买卖合计,三档下限各一个数组(HEATGRID_BIG_FLOORS)。 */
  big: [(number | null)[], (number | null)[], (number | null)[]];
}

export interface HeatGrid {
  /** 每一列的起点(秒;整点或 UTC 零点),从旧到新。 */
  cols: number[];
  /** 一列多长(秒)。 */
  step: number;
  /** 每一列的成交有没有读数。 */
  volOk: boolean[];
  /** 每一列的大单读全了没有。 */
  bigCover: HeatCover[];
  /**
   * 「只读到一部分」的那几列从哪一刻起读到的(按天这一档:成交窗口没能盖住这一天的开头);
   * 别的列是 null。
   */
  bigFrom: (number | null)[];
  /** 本站从哪一刻开始有这两样的记录;还没有是 null。 */
  volSince: number | null;
  bigSince: number | null;
  /** 行按这一段的成交合计从大到小(一样大按大单),「其余」在最后。 */
  rows: HeatGridRow[];
}

/** 筛选条品类下拉里的一项(和首页的同一种数法:默认会显示的市场)。 */
export interface HeatCatCount {
  key: string;
  markets: number;
  vol24: number;
}

/** /api/heatmap 的响应。 */
export interface HeatPage {
  nowSec: number;
  /** 最新一轮行情快照的时刻;没有是 null。 */
  asOf: number | null;
  stale: boolean;
  partial: boolean;
  /** 4 小时涨跌比的是哪一轮快照;那一轮没拍到是 null(这个时间窗整张图没有颜色)。 */
  priceRef4h: number | null;
  /** 这一份是哪个品类的(筛选里的叫法);null = 全部品类。 */
  cat: string | null;
  /** 这个品类有没有:选了一个这一轮快照里没有、记录里也没有的品类是 false。 */
  known: boolean;
  cats: HeatCatCount[];
  /** 选中品类里按 24h 成交和按未平仓量各取前 HEATMAP_TILES 个,合在一起。 */
  tiles: HeatTile[];
  /** 选中品类一共有几个可以画的市场。 */
  tileTotal: number;
  hours: HeatGrid;
  days: HeatGrid;
}

// ---------------------------------------------------------------- 纯函数

/**
 * 总表的一行 → 热力图的一块。只画默认会显示的市场(不是短周期盘、24h 成交够 $1k),
 * 别的是 null。「只看自选」时页面拿 /api/markets 的整张表自己转,和服务端是同一个函数。
 */
export function tileOfRow(r: BoardRow): HeatTile | null {
  if (!isDefaultRow(r)) return null;
  const oiOk = !r.negRisk && r.oi != null && r.oi > 0;
  return {
    conditionId: r.conditionId,
    title: r.title || r.slug || r.conditionId,
    cat: filterCatKey(r.category),
    subcategory: r.subcategory || null,
    vol24: r.vol24,
    oi: oiOk ? r.oi : null,
    negRisk: r.negRisk,
    price: r.price,
    ch: [r.ch1h, r.ch4h, r.ch24h, r.ch7d],
    oiCh: r.negRisk ? [null, null, null] : [r.oiCh1h, r.oiCh4h, r.oiCh24h],
  };
}

/**
 * 一个品类(null = 全部)里要发给页面的块:按 24h 成交的前 n 个,加上按未平仓量的前 n 个
 * (页面在两种面积之间切换,不用再拉一次)。保持 tiles 原来的先后。
 */
export function pickTiles(
  tiles: readonly HeatTile[],
  cat: string | null,
  n: number = HEATMAP_TILES,
): { tiles: HeatTile[]; total: number } {
  const inCat = tiles.filter((x) => matchesFilterCat(x.cat, cat));
  const keep = new Set<string>();
  const top = (value: (x: HeatTile) => number | null): void => {
    inCat
      .filter((x) => (value(x) ?? 0) > 0)
      .sort((a, b) => (value(b) ?? 0) - (value(a) ?? 0))
      .slice(0, n)
      .forEach((x) => keep.add(x.conditionId));
  };
  top((x) => x.vol24);
  top((x) => x.oi);
  return {
    tiles: inCat.filter((x) => keep.has(x.conditionId)),
    total: inCat.length,
  };
}
