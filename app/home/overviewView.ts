import { buildBoardLists, rowChange } from "../../lib/boardLists";
import type { BoardRow, MarketsBoard } from "../../lib/marketsBoard";
import type { FeedView } from "../../lib/feedViewRules";
import type { CategoryShare, MiniPath, Overview } from "../../lib/overview";
import { FLAT_PRICE_DIFF, type FeedKind } from "../../lib/overviewRules";
import {
  FILTER_WINDOW_HOURS,
  type FilterWindow,
  type SiteFilter,
} from "../../lib/siteFilterRules";
import type { FeedItem, WhaleFeed } from "../../lib/whaleFeed";
import type { Tone } from "../format";

// 首页仪表盘的页面逻辑:纯函数,有测试。数是 lib/overview.ts 和 lib/whaleFeed.ts 算好的,
// 这里只管把它们变成页面要摆的样子(占比、颜色深浅、一条动作该怎么说、点了去哪),
// 还有「手上这一份是不是现在这组筛选的」。
// 从 lib 只拿类型、不带依赖的常数和纯函数(lib/boardLists.ts):这个文件会打进浏览器的包。

// ---------------------------------------------------------------- 跟着筛选走的几张榜

/**
 * 首页上跟着全局筛选走的那几块要的数:异动榜、放量榜、热力图、未来 24 小时、总表预览。
 * 平时是 /api/overview 排好的;「只看自选」时是页面拿 /api/markets 的整张表自己排的
 * (自选的市场 id 不上传)。cat、watch、flowWindowHours、flowMinUsd 说的是这一份是
 * 按什么筛出来的。
 */
export type DashLists = Pick<
  Overview,
  | "asOf"
  | "stale"
  | "cat"
  | "markets"
  | "movers"
  | "priceRefs"
  | "quietSpan"
  | "surge"
  | "calendar"
  | "ending"
  | "top"
  | "flowWindowHours"
  | "flowMinUsd"
  | "flowHours"
  | "sparkSlots"
> & { watch: boolean };

export function listsOfOverview(o: Overview): DashLists {
  return {
    asOf: o.asOf,
    stale: o.stale,
    cat: o.cat,
    watch: false,
    markets: o.markets,
    movers: o.movers,
    priceRefs: o.priceRefs,
    quietSpan: o.quietSpan,
    surge: o.surge,
    calendar: o.calendar,
    ending: o.ending,
    top: o.top,
    flowWindowHours: o.flowWindowHours,
    flowMinUsd: o.flowMinUsd,
    flowHours: o.flowHours,
    sparkSlots: o.sparkSlots,
  };
}

/** 「只看自选」:从整张总表里排。和服务端用的是同一个函数(lib/boardLists.ts)。 */
export function listsOfBoard(
  board: MarketsBoard,
  cat: string | null,
  watch: ReadonlySet<string>,
): DashLists {
  const lists = buildBoardLists(board, { cat, watch }, board.nowSec);
  return {
    asOf: board.asOf,
    stale: board.stale,
    cat,
    watch: true,
    markets: lists.markets,
    movers: lists.movers,
    priceRefs: board.priceRefs,
    quietSpan: board.quietSpan,
    surge: lists.surge,
    calendar: lists.calendar,
    ending: lists.ending,
    top: lists.top,
    flowWindowHours: board.flowWindowHours,
    flowMinUsd: board.flowMinUsd,
    flowHours: board.flowHours,
    sparkSlots: board.sparkSlots,
  };
}

/** 手上这一份是不是现在这组筛选的(换了筛选、新的还没回来时不是)。 */
export function listsMatch(l: DashLists, f: SiteFilter): boolean {
  return (
    l.watch === f.watch &&
    l.cat === f.cat &&
    l.flowWindowHours === FILTER_WINDOW_HOURS[f.win] &&
    l.flowMinUsd === f.min
  );
}

/**
 * 品类页(/category/[slug])借用首页这几块的时候:品类是那一页定的,不是筛选条上选的。
 * links 是这几块「看全部」的链接要带的参数(这个品类,加上筛选条现在的时间窗和最小金额),
 * 打开总表、日历的时候还是这个品类。在首页是 null:那边的链接不带参数,打开的页面读的是
 * 访客记着的同一份筛选。
 */
export interface PanelScope {
  links: Array<[key: string, value: string | null]>;
}

/** 「看全部」链接:path 加上品类页要带的参数,再加上这个链接自己的(排序之类)。 */
export function scopedHref(
  path: string,
  scope: PanelScope | null | undefined,
  extra: Array<[key: string, value: string | null]> = [],
): string {
  const qs = new URLSearchParams();
  for (const [k, v] of [...(scope?.links ?? []), ...extra]) {
    if (v != null && v !== "") qs.set(k, v);
  }
  const s = qs.toString();
  return s ? `${path}?${s}` : path;
}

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
  /** 近 7 天的 24h 成交(图表化 V7);不到两个点是 null。 */
  week: MiniPath | null;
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
    week: r.week,
  }));
}

// ---------------------------------------------------------------- 热力图

/**
 * 价格在这个时间窗里变了这么多(价格差)颜色就到最深;再多也不更深。窗口越长市场动得
 * 越多,封顶值跟着放宽:同一张图换一个时间窗,不会一片最浅或者一片最深。
 */
export const HEAT_CAP: Record<FilterWindow, number> = {
  "1h": 0.03,
  "4h": 0.05,
  "24h": 0.1,
  "7d": 0.2,
};
/** 颜色最浅和最深各掺几成(百分数):最浅也要看得出是涨是跌,最深不能盖住字。 */
export const HEAT_MIN_PCT = 12;
export const HEAT_MAX_PCT = 50;

export interface HeatCell {
  conditionId: string;
  title: string;
  /** 面积:24h 成交。 */
  vol24: number;
  /** 颜色:所选时间窗里的价格差;没有读数是 null。 */
  ch: number | null;
  price: number | null;
}

/** 总表预览的头 n 行里有成交的那些;颜色看 win 这个时间窗的价格变化。 */
export function heatCells(
  top: readonly BoardRow[],
  n: number,
  win: FilterWindow,
): HeatCell[] {
  const out: HeatCell[] = [];
  for (const r of top.slice(0, n)) {
    if (r.vol24 == null || !(r.vol24 > 0)) continue;
    out.push({
      conditionId: r.conditionId,
      title: r.title || r.slug || r.conditionId,
      vol24: r.vol24,
      ch: rowChange(r, win),
      price: r.price,
    });
  }
  return out;
}

/**
 * 一块的颜色:涨、跌、持平、没有读数,和掺色的深浅(百分数;持平和没有读数是 0)。
 * cap 是封顶的价格差。深浅按变化的平方根走:大多数市场一天只动一两分,按正比上色的话
 * 整张图都是最浅的那一档。flat 是持平的死区;热力图页按未平仓量变化上色时换成它自己的。
 */
export function heatTone(
  ch: number | null,
  cap: number,
  flat: number = FLAT_PRICE_DIFF,
): { tone: Tone; pct: number } {
  if (ch == null || !Number.isFinite(ch)) return { tone: "none", pct: 0 };
  const a = Math.abs(ch);
  if (a <= flat) return { tone: "flat", pct: 0 };
  const k = Math.sqrt(Math.min(1, a / cap));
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

/** 页面想要的那一份动作流:种类、金额、品类、往回看几秒、要几条。 */
export interface FeedWant {
  kind: WhaleFeed["kind"];
  minUsd: number;
  cat: string | null;
  windowSec: number;
  limit: number;
  /** 大单按成交还是按订单(拆单聚合 S18)。 */
  view: FeedView;
}

/** 手上这一份动作流是不是页面现在想要的那一份(换了筛选、视图,新的还没回来时不是)。 */
export function feedMatches(feed: WhaleFeed, want: FeedWant): boolean {
  return (
    feed.kind === want.kind &&
    feed.minUsd === want.minUsd &&
    feed.cat === want.cat &&
    feed.nowSec - feed.since === want.windowSec &&
    feed.limit === want.limit &&
    (feed.view ?? "fill") === want.view
  );
}

/**
 * 「只看自选」:从多给的那一批里挑出自选市场上的动作。说不出是哪个市场的(组合单、
 * 一部分大赢家)不算。自选在浏览器里挑,市场 id 不上传。
 */
export function watchedFeedItems(
  items: readonly FeedItem[],
  watch: ReadonlySet<string>,
): FeedItem[] {
  return items.filter(
    (i) => i.conditionId != null && watch.has(i.conditionId.toLowerCase()),
  );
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
