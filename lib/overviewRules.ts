// 首页仪表盘和鲸鱼动作流的口径常数(Coinglass 方向第二期,2026-11-10)。
//
// 这个文件只依赖全局筛选的规则(lib/siteFilterRules.ts,它自己不依赖任何模块):页面
// (客户端)和读取层(lib/overview.ts、lib/boardLists.ts、lib/whaleFeed.ts)读同一份数,
// 页面不会因为要一个常数就把数据库那一串依赖打进浏览器的包里。和 lib/holdingsRules.ts
// 是同一个做法。

import {
  DEFAULT_FILTER_MIN_USD,
  FILTER_MIN_USD_CHOICES,
} from "./siteFilterRules";

/** 24h 成交不到这个数的市场,行情类页面默认不显示(薄市场不刷屏)。 */
export const BOARD_THIN_VOL24_USD = 1000;
/** 涨跌的死区:价格差在 ±0.5¢ 以内算持平(全站同一条)。 */
export const FLAT_PRICE_DIFF = 0.005;

// ---------------------------------------------------------------- 异动榜

/**
 * 涨跌的几个时间窗。1 小时、24 小时、7 天是上游给的;5 分钟、30 分钟、4 小时上游不给,
 * 是本站两轮快照的价格相减。后四个就是全局筛选的时间窗(lib/siteFilterRules.ts),
 * 前两个只有异动榜用。
 */
export const MOVER_WINDOWS = ["5m", "30m", "1h", "4h", "24h", "7d"] as const;
export type MoverWindow = (typeof MOVER_WINDOWS)[number];
/** 本站自己算的那三个窗口各往回几秒。 */
export const SNAPSHOT_WINDOWS = ["5m", "30m", "4h"] as const;
export type SnapshotWindow = (typeof SNAPSHOT_WINDOWS)[number];
export const MOVER_LOOKBACK_SEC: Record<SnapshotWindow, number> = {
  "5m": 300,
  "30m": 1800,
  "4h": 14_400,
};
/**
 * 参照的那一轮快照离「正好那么久之前」最多差多少秒。5 分钟和 30 分钟要的是正好那一轮
 * (差一轮就差了一大截);4 小时前后差两轮(10 分钟)之内都算,免得四小时前漏了一轮,
 * 这个窗口就整个没有数。
 */
export const MOVER_REF_TOLERANCE_SEC: Record<SnapshotWindow, number> = {
  "5m": 0,
  "30m": 0,
  "4h": 600,
};
/** 每个时间窗列几个。 */
export const MOVERS_PER_WINDOW = 10;
/** 24 小时的「期间没有大单」至少要覆盖这么多个整点小时才下判断。 */
export const MOVER_QUIET_MIN_HOURS = 20;
/** 「期间没有大单」:大单读到的那一刻最多比行情快照早这么多秒,再早就不下判断。 */
export const MOVER_QUIET_MAX_LAG_SEC = 600;
/**
 * 每行的小走势(图表化 V7):这一小时以前这么多个整点小时的收盘价,再加现价一个点。
 * 不管看的是哪个时间窗,走势都是这 24 小时。
 */
export const MOVER_PATH_HOURS = 24;

// ---------------------------------------------------------------- 放量榜

/** 7 日日均是 7 日成交除以几。 */
export const SURGE_DAYS = 7;
/** 24h 成交不到这个数的不排:几千美元的市场翻几倍说明不了什么。 */
export const SURGE_MIN_VOL24_USD = 10_000;
/**
 * 7 日成交占累计成交的比例到了这个数,就当这个市场上线不满 7 天,不排:它的 7 日成交
 * 几乎就是它的全部成交,除以 7 得出的「日均」偏小,倍数是虚高的。
 */
export const SURGE_NEW_SHARE = 0.95;
/** 榜上列几个。 */
export const SURGE_ROWS = 10;

// ---------------------------------------------------------------- 首页其余几块

/** 首页的总表预览列几行。 */
export const HOME_TOP_ROWS = 50;
/** 热力图预览画几个市场(取总表预览的头几行)。 */
export const HOME_HEAT_CELLS = 40;
/** 「未来 24 小时」看多远、列几个事件。 */
export const CALENDAR_WINDOW_SEC = 24 * 3600;
export const CALENDAR_ITEMS = 8;
/** 被质疑的市场点名几个。 */
export const CALENDAR_DISPUTED_SHOWN = 3;
/** 全站未平仓量、24h 成交和「24 小时前」比:参照读数离那一刻最多差多少秒。 */
export const KPI_REF_TOLERANCE_SEC = 1800;

// ---------------------------------------------------------------- 鲸鱼动作流

export const FEED_KINDS = [
  "trade",
  "consensus",
  "move",
  "combo",
  "accum",
  "win",
] as const;
export type FeedKind = (typeof FEED_KINDS)[number];
export const FEED_KIND_FILTERS = ["all", ...FEED_KINDS] as const;
export type FeedKindFilter = (typeof FEED_KIND_FILTERS)[number];

/** 金额档:只看不小于这个数的。就是全局筛选的「最小金额」那三档。 */
export const FEED_MIN_USD_CHOICES = FILTER_MIN_USD_CHOICES;
export const DEFAULT_FEED_MIN_USD = DEFAULT_FILTER_MIN_USD;
/** 往回看多久(全局筛选的时间窗没给的时候)。 */
export const FEED_WINDOW_SEC = 24 * 3600;
/** 一次最多给几条。 */
export const FEED_LIMIT = 60;
/**
 * 「只看自选」的时候一次给几条:自选只存在访客的浏览器里,服务器不知道是哪几个市场,
 * 所以多给一些,让页面自己从里面挑。
 */
export const FEED_WIDE_LIMIT = 240;
