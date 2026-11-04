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
