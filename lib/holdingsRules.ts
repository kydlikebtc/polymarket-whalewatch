// 聪明钱持仓榜(/holdings)的口径常数。纯数据、零依赖:页面(客户端组件)拿它写
// 说明文字,lib/smartPositions.ts 拿它算 —— 同一个数只在这里写一次,改了门槛,
// 页面上的说法跟着变,不会出现「页面说 $1,000、实际按 $2,000 算」。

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

export const HOLD_FILTERS = ["all", "fresh", "long"] as const;
export type HoldFilter = (typeof HOLD_FILTERS)[number];
export const MIN_WALLET_CHOICES = [1, 2, 3] as const;
export const DEFAULT_MIN_WALLETS = 2;
