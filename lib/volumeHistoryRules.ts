// 成交额历史(Coinglass 方向第三期 G13,2026-11-11)的接口形状和常量:全站、一个品类、一个
// 市场每天成交了多少,一天一根柱。页面(浏览器)和读取层(lib/volumeHistory.ts)共用;这个
// 文件什么都不依赖,打进浏览器的包不会带上读库的代码。
//
// 数从市场日聚合(market_daily)来:本站每天 UTC 零点过后把前一天全天单笔 $2,000 以上的成交
// 读一遍,一个市场记一行(lib/marketDaily.ts)。所以这里的「成交」是单笔 ≥ $2k 的那部分,不是
// 全部成交:更小的单子不在那个窗口里。按单笔金额分三档,和市场脉搏页同一把尺:$2k–10k(小单)、
// $10k–50k、≥ $50k(鲸鱼)。三档的界线和 lib/marketDaily.ts 的 SMALL_MIN_USD / SMALL_MAX_USD /
// WHALE_MIN_USD 是同一组数(有测试钉住)。
//
// 只是展示:不进告警、评分、信号和推送。

/** 接口最多给多少天(到最近一天为止,大约一年多一点)。 */
export const VOLUME_HISTORY_MAX_DAYS = 400;

/** 三档的界线(美元):小单下限、小单上限(= 中间那档的下限)、鲸鱼下限。 */
export const VOLUME_TIER_MIN_USD = 2_000;
export const VOLUME_TIER_MID_USD = 10_000;
export const VOLUME_TIER_WHALE_USD = 50_000;

export type VolumeScope = "site" | "category" | "market";

export interface VolumeDay {
  /** UTC 日,YYYY-MM-DD。 */
  day: string;
  /** 这一天单笔 ≥ $2k 的成交合计(整美元)。null = 这一天没有日聚合(引擎停过),不知道,不是 0。 */
  usd: number | null;
  /** 三档(整美元),加起来是 usd:$2k–10k、$10k–50k、≥ $50k。 */
  small: number | null;
  mid: number | null;
  whale: number | null;
  /** 笔数。 */
  fills: number | null;
  /** 全站、品类:那天有这样的成交的市场数。单个市场不给。 */
  markets?: number | null;
  /** 全站、品类:其中 5 分钟、15 分钟涨跌盘的成交。单个市场不给。 */
  short?: number | null;
  /** 单个市场:那天在这个市场成交的钱包数、单笔最大的一笔(没有成交是 null)。别的范围不给。 */
  wallets?: number | null;
  maxFill?: number | null;
  /** 那天的窗口没盖住全天(往回翻到了页数上限,或者没翻到零点):数是下限。 */
  partial: boolean;
}

export interface VolumeHistory {
  scope: VolumeScope;
  /** 全站日聚合的第一天、最近一天(UTC 日);一天都还没有是 null。 */
  first: string | null;
  last: string | null;
  /**
   * 连续的每一天,最早的在前,到 last 为止,最多 VOLUME_HISTORY_MAX_DAYS 天。全站、品类从
   * first 起;单个市场从它第一次有单笔 ≥ $2k 成交的那天起(一次都没有是空的)。
   */
  days: VolumeDay[];
  /** 品类:地址里的品类认出来是哪一个(筛选里的品类名);日聚合里没有这个品类是 null。 */
  category?: string | null;
}
