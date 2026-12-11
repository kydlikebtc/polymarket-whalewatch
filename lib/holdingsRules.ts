// 聪明钱持仓榜与持仓变动流(/holdings)的口径常数。纯数据、零依赖:页面(客户端
// 组件)拿它写说明文字,lib/smartPositions.ts 与 lib/positionMoves.ts 拿它算 ——
// 同一个数只在这里写一次,改了门槛,页面上的说法跟着变,不会出现「页面说
// $1,000、实际按 $2,000 算」。

/** 一个钱包在一边的仓(成本和现值取大的)不到这个数,不算一个人头。 */
export const WALLET_FLOOR_USD = 1_000;
/** 两边都有仓:大的一边市值 ≥ 小的一边的这么多倍才算有方向,否则算对冲。 */
export const HEDGE_RATIO = 2;
/** 排序时每个钱包最多计这么多市值,一个大户撑不起一个市场。 */
export const RANK_CAP_USD = 100_000;

/** 「刚建仓」:这一边所有钱包都是这么多天以内首次建仓。 */
export const FRESH_DAYS = 7;
/** 「拿了很久」:这一边所有钱包都已经拿了这么多天。 */
export const LONG_DAYS = 30;

/** 每个钱包每轮取多少行(按市值从大到小);仓位比这还多的钱包,更小的仓看不到。 */
export const ROWS_PER_WALLET = 200;

/** 快照节拍;页面上最近一次快照比 STALE_AFTER_HOURS 还旧就标琥珀。 */
export const SNAPSHOT_EVERY_MIN = 60;
export const STALE_AFTER_HOURS = 3;
/**
 * 某个钱包这一轮没取到,沿用它上一两轮的持仓;它的那份比这还旧就不再算它
 * (持仓榜按最新快照往前算,共识留存按现在往前算)。
 */
export const ROW_MAX_AGE_HOURS = 3;

export const HOLD_FILTERS = ["all", "fresh", "long"] as const;
export type HoldFilter = (typeof HOLD_FILTERS)[number];
export const MIN_WALLET_CHOICES = [1, 2, 3] as const;
export const DEFAULT_MIN_WALLETS = 2;

// ---------------------------------------------------------------- 仓位总表(「按仓位」视图)

/**
 * 金额下限:一个仓(成本和现值取大的,与人头门槛同一个意思)不到这个数不列。第一档就是
 * 人头门槛 WALLET_FLOOR_USD。
 */
export const POSITION_MIN_USD_CHOICES = [
  1_000, 10_000, 50_000, 100_000,
] as const;
export const DEFAULT_POSITION_MIN_USD = 10_000;
/** 一次最多给多少个仓(按金额从大到小);这一档的仓比这还多,页面写明只列了前这么多个。 */
export const POSITIONS_MAX_ROWS = 5_000;

// ---------------------------------------------------------------- 低价埋伏(「低价埋伏」视图)

/**
 * 低价埋伏(2026-12-11,下一轮脑暴 W6):池内钱包均价不超过这个价(0–1)的仓。引擎按均价从低到高
 * 单独取一遍(/v2/positions sort_by=AVG_PRICE),不受每小时快照「只取市值最大的
 * ROWS_PER_WALLET 行」的限制 —— 低价仓市值小,常排不进那 200 行。
 */
export const CHEAP_MAX_AVG_PRICE = 0.05;
/** 成本下限的几档(美元):按成本算,押了多少钱;最低一档就是引擎存的门槛。 */
export const CHEAP_MIN_COST_CHOICES = [500, 2_000, 10_000] as const;
export const DEFAULT_CHEAP_MIN_COST = 500;
/** 引擎多久取一遍;页面上最近一遍比 CHEAP_STALE_AFTER_HOURS 还旧就标琥珀。 */
export const CHEAP_EVERY_HOURS = 3;
export const CHEAP_STALE_AFTER_HOURS = 8;
/** 每个钱包每遍最多取几页、每页几行(均价从低到高);还没取完就算「只取了一部分」。 */
export const CHEAP_PAGE_ROWS = 200;
export const CHEAP_MAX_PAGES = 3;

// ---------------------------------------------------------------- 持仓变动流

/**
 * 一笔变动按「变动股数 × 现价」和「成本的变化」各算一遍、取大的(与人头门槛
 * 「成本和现值取大的」同一个意思);不到这个数不记。
 */
export const MOVE_FLOOR_USD = 1_000;
/** 变动记录留多少天(更早的删掉,补不回来)。 */
export const MOVES_KEEP_DAYS = 30;

export const MOVE_KINDS = ["open", "add", "reduce", "exit"] as const;
export type MoveKind = (typeof MOVE_KINDS)[number];
export const MOVE_KIND_FILTERS = ["all", ...MOVE_KINDS] as const;
export type MoveKindFilter = (typeof MOVE_KIND_FILTERS)[number];

/** 时间窗(小时):24 小时 / 7 天 / 30 天。 */
export const MOVE_WINDOW_CHOICES = [24, 168, 720] as const;
export const DEFAULT_MOVE_WINDOW = 24;
/** 金额下限(美元)。 */
export const MOVE_MIN_USD_CHOICES = [1_000, 10_000, 50_000] as const;
export const DEFAULT_MOVE_MIN_USD = 1_000;
/** 一次最多列多少笔(新的在前)。 */
export const MOVES_VIEW_LIMIT = 200;

// ---------------------------------------------------------------- 重仓市场结算进度

/**
 * 持仓榜(默认排序、不筛选)的前多少个市场查 UMA 结算进度(/v2/resolutions,一次
 * 一个市场)。只标在这些市场上,榜上更靠后的不查。
 */
export const SETTLE_TOP_MARKETS = 50;
/** 引擎每隔多久看一轮。 */
export const SETTLE_TICK_MIN = 10;
/**
 * 每轮都查的:已有提议(挑战期)、被质疑、交了 UMA 投票、没见过的状态,以及已过
 * 结束时间(或市场已关、gamma 已有 UMA 动静)还没人提议的。其余(还没到结束时间、
 * 或上游没有这个市场的记录)隔这么久查一次。已结算的不再查。
 */
export const SETTLE_QUIET_RECHECK_MIN = 60;
/** 每轮最多查多少个市场(每个 1 次上游请求);积压的下一轮接着查。 */
export const SETTLE_MAX_PER_ROUND = 30;
/** 页面上:最近一轮成功的查询比这还旧,结算标记就标「可能是旧的」。 */
export const SETTLE_STALE_AFTER_MIN = 30;
/** 结算进度的变化记录留多少天。 */
export const SETTLE_CHANGES_KEEP_DAYS = 90;

export const SETTLE_FILTERS = ["all", "active"] as const;
export type SettleFilter = (typeof SETTLE_FILTERS)[number];
