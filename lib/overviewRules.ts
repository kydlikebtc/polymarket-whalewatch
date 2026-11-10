// 首页仪表盘和鲸鱼动作流的口径常数(Coinglass 方向第二期,2026-11-10)。
//
// 这个文件不依赖任何别的模块:页面(客户端)和读取层(lib/overview.ts、lib/whaleFeed.ts)
// 读同一份数,页面不会因为要一个常数就把数据库那一串依赖打进浏览器的包里。和
// lib/holdingsRules.ts 是同一个做法。

/** 24h 成交不到这个数的市场,行情类页面默认不显示(薄市场不刷屏)。 */
export const BOARD_THIN_VOL24_USD = 1000;
/** 涨跌的死区:价格差在 ±0.5¢ 以内算持平(全站同一条)。 */
export const FLAT_PRICE_DIFF = 0.005;

// ---------------------------------------------------------------- 异动榜

/** 异动榜的几个时间窗。5 分钟和 30 分钟是本站两轮快照的价格相减,1 小时和 24 小时是上游给的。 */
export const MOVER_WINDOWS = ["5m", "30m", "1h", "24h"] as const;
export type MoverWindow = (typeof MOVER_WINDOWS)[number];
export const DEFAULT_MOVER_WINDOW: MoverWindow = "1h";
/** 5 分钟、30 分钟各往回几秒。 */
export const MOVER_LOOKBACK_SEC: Record<"5m" | "30m", number> = {
  "5m": 300,
  "30m": 1800,
};
/** 每个时间窗列几个。 */
export const MOVERS_PER_WINDOW = 10;
/** 24 小时的「期间没有大单」至少要覆盖这么多个整点小时才下判断。 */
export const MOVER_QUIET_MIN_HOURS = 20;
/** 「期间没有大单」:大单读到的那一刻最多比行情快照早这么多秒,再早就不下判断。 */
export const MOVER_QUIET_MAX_LAG_SEC = 600;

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

/** 金额档:只看不小于这个数的。 */
export const FEED_MIN_USD_CHOICES = [1_000, 10_000, 50_000, 100_000] as const;
export const DEFAULT_FEED_MIN_USD = 10_000;
/** 往回看多久。 */
export const FEED_WINDOW_SEC = 24 * 3600;
/** 一次最多给几条。 */
export const FEED_LIMIT = 60;
