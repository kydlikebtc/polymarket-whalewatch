// 组合单雷达(/combos,2026-11-03)的口径常数。只放数字和名字、不 import 任何
// 东西:页面(客户端)和引擎、接口读同一份,页面上写的门槛就是收录用的门槛。

/** 收录门槛:一笔组合单成交的金额(股数 × 价格)≥ 这么多美元才入库。 */
export const COMBO_MIN_USD = 1_000;

/** 页面的「最小金额」筛选项(第一个就是收录门槛)。 */
export const COMBO_MIN_CHOICES = [1_000, 5_000, 10_000] as const;

/** 「最常被组合的市场」只列至少被这么多个组合单押到的市场。 */
export const COMBO_MARKET_MIN_COMBOS = 2;

/** 列表和「最常被组合的市场」看最近几天。 */
export const COMBO_VIEW_DAYS = 7;

/** 引擎每隔多久看一次成交流里的新组合单(秒)。 */
export const COMBO_POLL_SEC = 60;

/** 最近一次成功轮询比这更旧(分钟),页面标琥珀。 */
export const COMBO_STALE_MIN = 15;

/**
 * 还没结算完的组合单:有腿过了结束时间,离上次查腿至少隔这么久(小时)
 * 再查一次。
 */
export const COMBO_REFRESH_HOURS = 3;

/**
 * 还没结算完的组合单,只在最近这么多天里有成交时才刷新;再往后引擎就不查它了
 * (它的腿后来赢了也看不到)。
 */
export const COMBO_REFRESH_WINDOW_DAYS = 14;

/** 入库的组合单成交留多少天。 */
export const COMBO_KEEP_DAYS = 90;

/**
 * 腿价乘积只和离它 ≤ 这么多分钟的成交比:腿的价格是查腿那一刻的,隔久了
 * 两边就不是同一时刻的价了。
 */
export const COMBO_PRODUCT_MAX_LAG_MIN = 30;

/**
 * 结算战绩(U4):一个组合单等最晚那条腿结束这么多天后才进统计,赢的输的一样等。
 * 一条腿输了整单就输,不等的话先输的先进来,全中率会被压低。
 */
export const COMBO_RECORD_GRACE_DAYS = 2;

/**
 * 结算战绩:定输赢的天数(同一天定输赢的组合单算一组)不到这么多,只标样本不足,
 * 不下「成交价偏高 / 偏低」的结论。
 */
export const COMBO_RECORD_MIN_DAYS = 30;

/** 结果筛选:全部 / 还有腿没结算 / 已结算(赢、输或部分作废)。 */
export const COMBO_STATUS_FILTERS = ["all", "open", "settled"] as const;
export type ComboStatusFilter = (typeof COMBO_STATUS_FILTERS)[number];
