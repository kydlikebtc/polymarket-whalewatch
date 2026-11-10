import type { BoardRow } from "../../lib/marketsBoard";
import type { CategoryShare } from "../../lib/overview";
import { FLAT_PRICE_DIFF, type FeedKind } from "../../lib/overviewRules";
import type { FeedItem } from "../../lib/whaleFeed";
import type { Tone } from "../format";

// 首页仪表盘的页面逻辑:纯函数,有测试。数是 lib/overview.ts 和 lib/whaleFeed.ts 算好的,
// 这里只管把它们变成页面要摆的样子(占比、颜色深浅、一条动作该怎么说、点了去哪)。
// 从 lib 只拿类型和不带依赖的常数:这个文件会打进浏览器的包。

// ---------------------------------------------------------------- 品类资金分布

export interface CategoryRow {
  /** gamma 的品类名;'' = 上游没给品类。 */
  key: string;
  markets: number;
  vol24: number | null;
  oi: number | null;
  /** 占全部品类 24h 成交的几成(0–1);没有成交读数是 null。 */
  share: number | null;
  /** 24h 成交相对 24 小时前那个整点变了多少(0.12 = +12%);没有参照是 null。 */
  change: number | null;
}

export function categoryRows(rows: readonly CategoryShare[]): CategoryRow[] {
  let total = 0;
  for (const r of rows) total += r.vol24 ?? 0;
  return rows.map((r) => ({
    key: r.category,
    markets: r.markets,
    vol24: r.vol24,
    oi: r.oi,
    share: r.vol24 != null && total > 0 ? r.vol24 / total : null,
    change:
      r.vol24 != null && r.vol24Ref != null && r.vol24Ref > 0
        ? (r.vol24 - r.vol24Ref) / r.vol24Ref
        : null,
  }));
}

/** 品类点了去总表的哪个筛选:没有品类的那一行对应总表的「其他」。 */
export const categoryHref = (key: string): string =>
  `/markets?cat=${encodeURIComponent(key === "" ? "other" : key)}`;

// ---------------------------------------------------------------- 热力图

/** 价格变了这么多(价格差)颜色就到最深;再多也不更深。 */
export const HEAT_CAP = 0.1;
/** 颜色最浅和最深各掺几成(百分数):最浅也要看得出是涨是跌,最深不能盖住字。 */
export const HEAT_MIN_PCT = 12;
export const HEAT_MAX_PCT = 50;

export interface HeatCell {
  conditionId: string;
  title: string;
  /** 面积:24h 成交。 */
  vol24: number;
  /** 颜色:24 小时的价格差;上游没给是 null。 */
  ch: number | null;
  price: number | null;
}

/** 总表预览的头 n 行里有成交的那些。 */
export function heatCells(top: readonly BoardRow[], n: number): HeatCell[] {
  const out: HeatCell[] = [];
  for (const r of top.slice(0, n)) {
    if (r.vol24 == null || !(r.vol24 > 0)) continue;
    out.push({
      conditionId: r.conditionId,
      title: r.title || r.slug || r.conditionId,
      vol24: r.vol24,
      ch: r.ch24h,
      price: r.price,
    });
  }
  return out;
}

/**
 * 一块的颜色:涨、跌、持平、没有读数,和掺色的深浅(百分数;持平和没有读数是 0)。
 * 深浅按变化的平方根走:大多数市场一天只动一两分,按正比上色的话整张图都是最浅的那一档。
 */
export function heatTone(ch: number | null): { tone: Tone; pct: number } {
  if (ch == null || !Number.isFinite(ch)) return { tone: "none", pct: 0 };
  const a = Math.abs(ch);
  if (a <= FLAT_PRICE_DIFF) return { tone: "flat", pct: 0 };
  const k = Math.sqrt(Math.min(1, a / HEAT_CAP));
  return {
    tone: ch > 0 ? "up" : "down",
    pct: Math.round(HEAT_MIN_PCT + (HEAT_MAX_PCT - HEAT_MIN_PCT) * k),
  };
}

// ---------------------------------------------------------------- 鲸鱼动作流

/** 一条动作是哪一种说法。 */
export type FeedAction =
  | "buy"
  | "sell"
  | "trade"
  | "open"
  | "add"
  | "reduce"
  | "exit"
  | "consensus"
  | "cohort"
  | "accum"
  | "win";

export function feedAction(item: FeedItem): FeedAction {
  switch (item.kind) {
    case "trade":
    case "combo":
      return item.side === "BUY"
        ? "buy"
        : item.side === "SELL"
          ? "sell"
          : "trade";
    case "move":
      return item.move ?? "add";
    case "consensus":
      return item.cohort ? "cohort" : "consensus";
    case "accum":
      return "accum";
    case "win":
      return "win";
  }
}

/** 这条动作是钱进去(绿)、出来(红),还是说不上(灰)。 */
export function feedTone(action: FeedAction): "up" | "down" | "flat" {
  switch (action) {
    case "sell":
    case "reduce":
    case "exit":
      return "down";
    case "trade":
      return "flat";
    default:
      return "up";
  }
}

/** 每一种动作在哪一页能看全。 */
export const FEED_SOURCE: Record<FeedKind, string> = {
  trade: "/alerts",
  consensus: "/consensus",
  move: "/holdings",
  combo: "/combos",
  accum: "/accumulation",
  win: "/discovery",
};

/** 这一条点了去哪:有市场就去市场卡,只有事件就去事件页;都没有(组合单)是 null。 */
export function feedHref(item: FeedItem): string | null {
  if (item.conditionId) return `/market/${item.conditionId}`;
  if (item.eventSlug) return `/event/${encodeURIComponent(item.eventSlug)}`;
  return null;
}

/** 0x1234…abcd。 */
export function shortWallet(w: string): string {
  return w.length > 12 ? `${w.slice(0, 6)}…${w.slice(-4)}` : w;
}

// ---------------------------------------------------------------- 时刻

/**
 * 一个时刻在访客的时区里是不是今天:不是就要把日期也写出来。offsetMin 是
 * Date.prototype.getTimezoneOffset() 给的那个数(UTC 减本地,分钟)。
 */
export function sameLocalDay(
  aSec: number,
  bSec: number,
  offsetMin: number,
): boolean {
  const day = (sec: number): number =>
    Math.floor((sec - offsetMin * 60) / 86_400);
  return day(aSec) === day(bSec);
}
