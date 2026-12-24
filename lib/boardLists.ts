import { inLivePriceBand, matchKey } from "./liveMarkets";
import type { BoardRow, MarketsBoard } from "./marketsBoard";
import {
  BOARD_THIN_VOL24_USD,
  CALENDAR_DISPUTED_SHOWN,
  CALENDAR_ITEMS,
  CALENDAR_WINDOW_SEC,
  FLAT_PRICE_DIFF,
  HOME_TOP_ROWS,
  MOVER_WINDOWS,
  MOVERS_PER_WINDOW,
  SURGE_DAYS,
  SURGE_MIN_VOL24_USD,
  SURGE_NEW_SHARE,
  SURGE_ROWS,
  type MoverWindow,
} from "./overviewRules";
import { filterCatKey, matchesFilterCat } from "./siteFilterRules";

// 从总表的行里排出首页的几张榜(Coinglass 方向第二期 ⑤,2026-11-11):异动榜、放量榜、
// 未来 24 小时、总表预览。纯函数,只从 lib 拿类型和不带依赖的常数,所以服务端和浏览器
// 用的是同一份:
//
//   - 平时首页的榜在服务端排(lib/overview.ts 拿 buildMarketsBoard 的行来排),访客只
//     下载排好的几十行。
//   - 「只看自选」的时候在浏览器里排:自选只存在访客自己的浏览器里,市场 id 不发给
//     服务器,所以页面把整张总表(/api/markets)拉下来,用这里的同一个函数自己排。
//
// 「哪些市场算数」的两条线:
//   - 榜单和总表预览只排「默认会显示的市场」:不是短周期盘、24h 成交够 $1k。和 /markets
//     默认藏起来的是同一批。异动榜和放量榜再多两条(下一轮优化 R4,lib/liveMarkets.ts):
//     现价在 5¢ 到 95¢ 之间;同一场比赛、同一个事件只留最靠前的一行。
//   - 日历看全部不是短周期盘的市场(成交再小,要截止了也算数)。
// 品类和自选在这两条线之上再筛。
//
// 只是展示和研究读数:这里排出来的东西不进告警、战绩、评分、信号总线和推送。

export interface Mover {
  conditionId: string;
  title: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  category: string | null;
  subcategory: string | null;
  outcome0: string | null;
  price: number | null;
  /** 这个窗口里价格变了多少(价格差,0.042 = +4.2¢)。 */
  ch: number;
  vol24: number | null;
  /** 这段时间里:true 没有读到大单,false 有,null 判断不了(只有 1 小时和 24 小时判断)。 */
  quiet: boolean | null;
  /**
   * 近 24 小时的小走势(图表化 V7):服务端排的榜才有(lib/overview.ts 补);「只看自选」在
   * 浏览器里排的没有(自选不发给服务器,没处去取)。null 是读数不到两个点。
   */
  path?: MiniPath | null;
}

/**
 * 一条小走势:points[0] 落在横轴第 from 格;null 是没读到(断开)。价格是 ×10,000 的整数
 * (同总表的迷你走势)。
 */
export interface MiniPath {
  from: number;
  points: (number | null)[];
}

export interface SurgeRow {
  conditionId: string;
  title: string | null;
  eventSlug: string | null;
  category: string | null;
  subcategory: string | null;
  outcome0: string | null;
  price: number | null;
  ch24h: number | null;
  vol24: number;
  /** 7 日日均成交(7 日成交 ÷ 7)。 */
  dayAvg: number;
  /**
   * 24h 成交是 7 日日均的几倍(最大是 7:7 天的成交全在这 24 小时里)。不取整,和总表
   * 「量比」列用同一行算出来的是同一个数;留几位小数是页面的事(app/format.ts 的 timesText)。
   */
  ratio: number;
}

export interface CalendarItem {
  /** 事件 slug;不属于事件的市场是它的 conditionId。 */
  key: string;
  eventSlug: string | null;
  /** 这个事件在窗口里成交最大的那个市场。 */
  conditionId: string;
  title: string | null;
  category: string | null;
  subcategory: string | null;
  /** 窗口里最早的那个时刻,和它是开赛还是截止。 */
  at: number;
  kind: "start" | "end";
  /** 这个事件有几个市场落在窗口里。 */
  markets: number;
  /** 整个事件的 24h 成交(上游给的);没有就是窗口里这几个市场的合计。 */
  vol24: number | null;
  oi: number | null;
}

export interface OverviewCalendar {
  /** 窗口里一共几个事件;items 只列成交最大的 CALENDAR_ITEMS 个,按时刻排。 */
  events: number;
  items: CalendarItem[];
  /** 结算进度:有人提交了结果、还在挑战期的市场数;被质疑的市场数。 */
  proposed: number;
  disputed: number;
  /** 被质疑的市场里成交最大的几个。 */
  disputedTop: { conditionId: string; title: string | null }[];
}

export interface BoardLists {
  /** 筛选之后默认会显示的市场有几个(榜单和总表预览排的就是它们)。 */
  markets: number;
  /** 每个窗口按变化幅度从大到小;这个窗口没有数是 null。 */
  movers: Record<MoverWindow, Mover[] | null>;
  /** 放量榜;没有行情快照是 null。 */
  surge: SurgeRow[] | null;
  calendar: OverviewCalendar;
  /** 未来 24 小时里要截止或开赛的市场和事件各几个(筛选之后的)。 */
  ending: { markets: number; events: number };
  /** 默认排序(24h 成交)的头 HOME_TOP_ROWS 行。 */
  top: BoardRow[];
}

/** 列哪些市场:品类(null = 全部)和自选(null = 不按自选筛)。 */
export interface ListScope {
  cat: string | null;
  watch?: ReadonlySet<string> | null;
}

export const ALL_MARKETS: ListScope = { cat: null, watch: null };

/** 默认会显示的市场:不是短周期盘、24h 成交够 $1k。 */
export const isDefaultRow = (r: BoardRow): boolean =>
  !r.shortWindow && r.vol24 != null && r.vol24 >= BOARD_THIN_VOL24_USD;

export const inScope = (r: BoardRow, scope: ListScope): boolean =>
  matchesFilterCat(r.category, scope.cat) &&
  (scope.watch == null || scope.watch.has(r.conditionId));

/** 筛选条品类下拉里的一项。 */
export interface CategoryCount {
  /** gamma 的品类名,或 FILTER_CAT_OTHER(上游没给品类的)。 */
  key: string;
  markets: number;
  vol24: number;
}

/**
 * 筛选条的品类下拉:这些市场按品类数一数,按 24h 成交从大到小排(一样大按名字)。
 * 首页给的是默认会显示的市场(isDefaultRow),总表那一页给的是它那一刻的默认筛选之后
 * 的市场,平时是同一批,所以两页的下拉是同一份数,和「选了这个品类会列出几个市场」
 * 对得上。
 */
export function categoryCounts(rows: readonly BoardRow[]): CategoryCount[] {
  const by = new Map<string, CategoryCount>();
  for (const r of rows) {
    const key = filterCatKey(r.category);
    let o = by.get(key);
    if (!o) {
      o = { key, markets: 0, vol24: 0 };
      by.set(key, o);
    }
    o.markets += 1;
    o.vol24 += r.vol24 ?? 0;
  }
  return [...by.values()].sort(
    (a, b) => b.vol24 - a.vol24 || a.key.localeCompare(b.key),
  );
}

/** 一行在一个时间窗里的价格变化;没有读数是 null。 */
export function rowChange(r: BoardRow, win: MoverWindow): number | null {
  switch (win) {
    case "5m":
      return r.ch5m;
    case "30m":
      return r.ch30m;
    case "1h":
      return r.ch1h;
    case "4h":
      return r.ch4h;
    case "24h":
      return r.ch24h;
    case "7d":
      return r.ch7d;
  }
}

/** 排好的行里,同一场比赛、同一个事件只留最靠前的那一行。 */
function leadPerEvent<T extends { r: BoardRow }>(ranked: readonly T[]): T[] {
  const seen = new Set<string>();
  return ranked.filter(({ r }) => {
    const key = matchKey(r);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** 「期间没有大单」只在 1 小时和 24 小时判断(别的窗口本站说不准)。 */
const quietOf = (r: BoardRow, win: MoverWindow): boolean | null =>
  win === "1h" ? r.quiet1h : win === "24h" ? r.quiet24h : null;

/**
 * 一个时间窗里价格变得最多的几个市场。pool 是已经筛过的行。只排现价在 5¢ 到 95¢ 之间的:走到
 * 两头的多半已经有结果了,它们的变化最大,不挡掉榜上就全是打完的比赛。同一场只留一行。
 */
export function rankMovers(
  pool: readonly BoardRow[],
  win: MoverWindow,
  limit: number = MOVERS_PER_WINDOW,
): Mover[] {
  const ranked = pool
    .flatMap((r) => {
      const ch = rowChange(r, win);
      return inLivePriceBand(r.price) &&
        ch != null &&
        Math.abs(ch) > FLAT_PRICE_DIFF
        ? [{ r, ch }]
        : [];
    })
    .sort(
      (a, b) =>
        Math.abs(b.ch) - Math.abs(a.ch) ||
        (b.r.vol24 ?? 0) - (a.r.vol24 ?? 0) ||
        (a.r.conditionId < b.r.conditionId ? -1 : 1),
    );
  return leadPerEvent(ranked)
    .slice(0, limit)
    .map(({ r, ch }) => ({
      conditionId: r.conditionId,
      title: r.title,
      eventSlug: r.eventSlug,
      eventTitle: r.eventTitle,
      category: r.category,
      subcategory: r.subcategory,
      outcome0: r.outcome0,
      price: r.price,
      ch,
      vol24: r.vol24,
      quiet: quietOf(r, win),
    }));
}

type BoardHead = Pick<MarketsBoard, "asOf" | "priceRefs">;

const NO_MOVERS: Record<MoverWindow, Mover[] | null> = {
  "5m": null,
  "30m": null,
  "1h": null,
  "4h": null,
  "24h": null,
  "7d": null,
};

/**
 * 六个时间窗的异动榜。没有行情快照、或者没有可以排的市场:全是 null。本站自己算的三个
 * 窗口(5 分钟、30 分钟、4 小时)参照的那一轮没拍到:那个窗口是 null。
 */
export function buildMovers(
  board: BoardHead,
  pool: readonly BoardRow[],
): Record<MoverWindow, Mover[] | null> {
  const priced = pool.filter((r) => r.price != null);
  if (board.asOf == null || priced.length === 0) return NO_MOVERS;
  const out = { ...NO_MOVERS };
  for (const win of MOVER_WINDOWS) {
    if (win === "5m" || win === "30m" || win === "4h") {
      if (board.priceRefs[win] == null) continue;
    }
    out[win] = rankMovers(priced, win);
  }
  return out;
}

/** 7 日成交几乎就是累计成交:上线不满 7 天(或者之前一直没人交易),日均没有意义。 */
export function isNewListing(r: Pick<BoardRow, "vol1w" | "volTotal">): boolean {
  return (
    r.vol1w != null &&
    r.volTotal != null &&
    r.volTotal > 0 &&
    r.vol1w >= r.volTotal * SURGE_NEW_SHARE
  );
}

/** 24h 成交是 7 日日均的几倍;算不了是 null。不看成交够不够大、是不是新市场。 */
export function surgeRatio(
  r: Pick<BoardRow, "vol24" | "vol1w">,
): number | null {
  if (r.vol24 == null || r.vol1w == null || !(r.vol1w > 0)) return null;
  return r.vol24 / (r.vol1w / SURGE_DAYS);
}

/**
 * 这一行的倍数作不作数:24h 成交够 SURGE_MIN_VOL24_USD、上线满 7 天。不作数的不上
 * 放量榜;总表的「量比」列照写,但是灰字、不参与排序。
 */
export function surgeRankable(
  r: Pick<BoardRow, "vol24" | "vol1w" | "volTotal">,
): boolean {
  return r.vol24 != null && r.vol24 >= SURGE_MIN_VOL24_USD && !isNewListing(r);
}

/**
 * 放量榜:24h 成交是 7 日日均的几倍,从大到小。24h 成交不到 SURGE_MIN_VOL24_USD 的、
 * 上线不满 7 天的、没到日均(不到 1 倍)的、现价不在 5¢ 到 95¢ 之间的都不排;同一场只留一行。
 */
export function rankSurge(
  pool: readonly BoardRow[],
  limit: number = SURGE_ROWS,
): SurgeRow[] {
  const ranked = pool
    .flatMap((r) => {
      const ratio = surgeRatio(r);
      return ratio != null &&
        ratio > 1 &&
        surgeRankable(r) &&
        inLivePriceBand(r.price)
        ? [{ r, ratio }]
        : [];
    })
    .sort(
      (a, b) =>
        b.ratio - a.ratio ||
        (b.r.vol24 ?? 0) - (a.r.vol24 ?? 0) ||
        (a.r.conditionId < b.r.conditionId ? -1 : 1),
    );
  return leadPerEvent(ranked)
    .slice(0, limit)
    .map(({ r, ratio }) => ({
      conditionId: r.conditionId,
      title: r.title,
      eventSlug: r.eventSlug,
      category: r.category,
      subcategory: r.subcategory,
      outcome0: r.outcome0,
      price: r.price,
      ch24h: r.ch24h,
      vol24: r.vol24 as number,
      dayAvg: Math.round((r.vol1w as number) / SURGE_DAYS),
      // 不另外取整:榜上写的和总表「量比」列写的是同一个数。先留两位小数再让页面留
      // 一位,5.853 会先变成 5.85、再变成「5.8×」,和总表上的「5.9×」对不上。
      ratio,
    }));
}

/**
 * 未来 24 小时:要截止的市场和要开赛的比赛,按事件归并;还有几个市场在挑战期、几个被质疑。
 * rows 是已经筛过品类和自选的行;短周期盘在这里去掉。
 */
/**
 * 一个市场落在日历窗口 (nowSec, until] 里的时刻和种类;不在窗口里是 null。比赛盘的截止时间
 * 就是开赛时刻(lib/marketSnapshot.ts 的 isShortWindow 上面写着),所以体育市场有开赛时刻
 * 落在窗口里就算「开赛」;别的市场看截止时间。
 */
export function calendarTime(
  r: Pick<BoardRow, "sports" | "startTs" | "endTs">,
  nowSec: number,
  until: number,
): { at: number; kind: CalendarItem["kind"] } | null {
  const inWindow = (ts: number | null): ts is number =>
    ts != null && ts > nowSec && ts <= until;
  if (r.sports && inWindow(r.startTs)) return { at: r.startTs, kind: "start" };
  if (inWindow(r.endTs)) return { at: r.endTs, kind: "end" };
  return null;
}

const HOUR = 3600;

/**
 * 未来 24 小时每个整点小时里要截止或开赛的市场个数(指标条上「未来 24 小时」那张卡的小
 * 走势):和 buildCalendar 数的是同一批市场(不含短周期盘),加起来就是那张卡上的市场数。
 * 第 i 个是 from + i 小时那一小时;from 是现在所在的整点,所以头尾两个小时只有一部分在
 * 窗口里(现在到 CALENDAR_WINDOW_SEC 以后)。窗口的两头不写进结果:它们每秒都在变,写进去
 * 总览的 ETag 就每次都不一样了;页面按响应里的 nowSec 自己算。
 */
export function endingByHour(
  rows: readonly BoardRow[],
  nowSec: number,
): { from: number; hours: number[] } {
  const until = nowSec + CALENDAR_WINDOW_SEC;
  const from = Math.floor(nowSec / HOUR) * HOUR;
  const hours = new Array<number>(Math.floor((until - from) / HOUR) + 1).fill(
    0,
  );
  for (const r of rows) {
    if (r.shortWindow) continue;
    const c = calendarTime(r, nowSec, until);
    if (!c) continue;
    const i = Math.floor((c.at - from) / HOUR);
    if (i >= 0 && i < hours.length) hours[i] += 1;
  }
  return { from, hours };
}

export function buildCalendar(
  rows: readonly BoardRow[],
  nowSec: number,
): { calendar: OverviewCalendar; ending: BoardLists["ending"] } {
  const until = nowSec + CALENDAR_WINDOW_SEC;
  interface Acc extends CalendarItem {
    leadVol: number;
    sumVol: number | null;
    eventVol: number | null;
  }
  const by = new Map<string, Acc>();
  const longRows = rows.filter((r) => !r.shortWindow);
  for (const r of longRows) {
    const c = calendarTime(r, nowSec, until);
    if (!c) continue;
    const { at, kind } = c;
    const key = r.eventSlug || r.conditionId;
    const vol = r.vol24 ?? 0;
    const a = by.get(key);
    if (!a) {
      by.set(key, {
        key,
        eventSlug: r.eventSlug,
        conditionId: r.conditionId,
        title: r.eventTitle || r.title,
        category: r.category,
        subcategory: r.subcategory,
        at,
        kind,
        markets: 1,
        vol24: null,
        oi: r.eventOi,
        leadVol: vol,
        sumVol: r.vol24,
        eventVol: r.eventVol24,
      });
      continue;
    }
    a.markets += 1;
    if (r.vol24 != null) a.sumVol = (a.sumVol ?? 0) + r.vol24;
    a.eventVol ??= r.eventVol24;
    a.oi ??= r.eventOi;
    a.category ??= r.category;
    a.subcategory ??= r.subcategory;
    if (at < a.at) {
      a.at = at;
      a.kind = kind;
    }
    if (vol > a.leadVol) {
      a.leadVol = vol;
      a.conditionId = r.conditionId;
      if (!r.eventTitle) a.title = r.title;
    }
  }
  let markets = 0;
  const all = [...by.values()].map((a) => {
    markets += a.markets;
    const vol = a.eventVol ?? a.sumVol;
    const {
      leadVol: _leadVol,
      sumVol: _sumVol,
      eventVol: _eventVol,
      ...item
    } = a;
    return { ...item, vol24: vol == null ? null : Math.round(vol) };
  });
  const items = all
    .sort(
      (a, b) => (b.vol24 ?? -1) - (a.vol24 ?? -1) || (a.key < b.key ? -1 : 1),
    )
    .slice(0, CALENDAR_ITEMS)
    .sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1));

  const uma = longRows
    .filter((r) => r.umaStatus === "proposed" || r.umaStatus === "disputed")
    .sort(
      (a, b) =>
        (b.vol24 ?? -1) - (a.vol24 ?? -1) ||
        (a.conditionId < b.conditionId ? -1 : 1),
    );
  const disputed = uma.filter((u) => u.umaStatus === "disputed");
  return {
    calendar: {
      events: all.length,
      items,
      proposed: uma.length - disputed.length,
      disputed: disputed.length,
      disputedTop: disputed.slice(0, CALENDAR_DISPUTED_SHOWN).map((u) => ({
        conditionId: u.conditionId,
        title: u.title,
      })),
    },
    ending: { markets, events: all.length },
  };
}

/**
 * 首页的几张榜。board 是 buildMarketsBoard 的结果(或者 /api/markets 给的那一份),
 * scope 是筛选条上的品类和自选。top 里的行就是 board 里的行(不复制):服务端接着给它们
 * 补迷你走势。
 */
export function buildBoardLists(
  board: Pick<MarketsBoard, "asOf" | "priceRefs" | "rows">,
  scope: ListScope,
  nowSec: number,
): BoardLists {
  const scoped = board.rows.filter((r) => inScope(r, scope));
  const shown = scoped.filter(isDefaultRow);
  const cal = buildCalendar(scoped, nowSec);
  return {
    markets: shown.length,
    movers: buildMovers(board, shown),
    surge: board.asOf == null ? null : rankSurge(shown),
    calendar: cal.calendar,
    ending: cal.ending,
    top: shown.slice(0, HOME_TOP_ROWS),
  };
}
