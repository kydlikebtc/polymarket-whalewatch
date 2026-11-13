// 未平仓量异动(/pulse 06,2026-11-03)的口径常量。零 import:页面和服务端
// 读同一份数字,页面印出来的门槛就是服务端算的门槛。

/** 「涨得最多」的入榜门槛:一天里未平仓量至少增加这么多。 */
export const OI_MIN_CHANGE_USD = 10_000;
/**
 * 比值的分母门槛,也是「成交最大」的入榜门槛:当天单笔 ≥$2k 的成交合计
 * 至少这么多才算比值(与市场脉搏其余几个榜的材料性门槛同一个数)。
 */
export const OI_MIN_VOLUME_USD = 10_000;
/** 增减 ÷ 成交 ≥ 这条线记「新钱进场」,≤ 它的相反数记「资金撤出」。 */
export const OI_NEW_MONEY_RATIO = 0.5;
/** |增减 ÷ 成交| 低于这条线记「只是换手」;两条线之间记「两者都有」。 */
export const OI_TURNOVER_RATIO = 0.1;
/** 快照覆盖近几天有成交(市场日聚合里有行)的市场。 */
export const OI_SET_DAYS = 3;
/** 两次读数相隔不在这个区间(小时)里,就不是「一天」:页面标琥珀。 */
export const OI_WINDOW_MIN_HOURS = 21;
export const OI_WINDOW_MAX_HOURS = 27;
/** 每个视图最多给几行。 */
export const OI_LIST_LIMIT = 30;

// 多日走势(第二轮 U5,2026-11-04):市场卡的曲线和脉搏榜每行的「近 7 天」。
/** 市场卡「未平仓量走势」的三档区间(天)。 */
export const OI_HISTORY_RANGES = [7, 14, 30] as const;
export type OiHistoryRange = (typeof OI_HISTORY_RANGES)[number];
/** 走势最多回看几天(快照留 35 天)。 */
export const OI_HISTORY_MAX_DAYS = 30;
/** 脉搏未平仓量榜每行附带的「近几天」(截至这一行那天,含当天)。 */
export const OI_ROW_TREND_DAYS = 7;
/**
 * 一天的增减不到前一天读数的这个比例、也不到 OI_MIN_CHANGE_USD,记「平」。
 * 未平仓量天天有零碎的进出,不设线的话「涨了几天」会被几美元的变动撑起来;
 * 两条线取较低的那条:小市场按比例算,大市场 $10k 就算(和「涨得最多」的
 * 入榜门槛一致,榜上的行当天一定记「涨」)。
 */
export const OI_FLAT_PCT = 0.01;

export type OiDirection = "up" | "down" | "flat";

/** 一天的增减记涨、跌还是平(见 OI_FLAT_PCT)。 */
export function oiDirection(change: number, oiStart: number): OiDirection {
  const floor = Math.min(OI_MIN_CHANGE_USD, OI_FLAT_PCT * Math.max(0, oiStart));
  if (change === 0 || Math.abs(change) < floor) return "flat";
  return change > 0 ? "up" : "down";
}

export const OI_READINGS = [
  "new_money",
  "mixed",
  "turnover",
  "outflow",
] as const;
export type OiReading = (typeof OI_READINGS)[number];

/**
 * 读法。成交量够(≥ OI_MIN_VOLUME_USD)按比值分四档;成交量不够、但未平仓量
 * 动了 ≥ OI_MIN_CHANGE_USD 的,按方向记新钱进场 / 资金撤出(钱进出了,只是
 * 没走大额成交:做市商拆分、合并,或很多小单);两样都不够的不判。
 */
export function oiReading(
  change: number,
  volumeUsd: number | null,
): OiReading | null {
  if (volumeUsd != null && volumeUsd >= OI_MIN_VOLUME_USD) {
    const r = change / volumeUsd;
    if (r >= OI_NEW_MONEY_RATIO) return "new_money";
    if (r <= -OI_NEW_MONEY_RATIO) return "outflow";
    if (Math.abs(r) < OI_TURNOVER_RATIO) return "turnover";
    return "mixed";
  }
  if (change >= OI_MIN_CHANGE_USD) return "new_money";
  if (change <= -OI_MIN_CHANGE_USD) return "outflow";
  return null;
}

// 未平仓量页(/oi,Coinglass 方向第三期 ⑦,2026-11-11)。读取层在 lib/oiBoard.ts,页面
// 读同一份数字。
/** 全站读数:最近多少小时给 10 分钟一格(走势图「1 天」那一档的线)。 */
export const OI_PAGE_RECENT_HOURS = 24;
/** 全站读数:最近多少天给每个整点小时的最后一个读数(「7 天」「30 天」的线和按天的柱)。 */
export const OI_PAGE_HOURLY_DAYS = 30;
/** 全站读数和 N 小时前比:那一刻前后这么久以内最近的一格;再远就不比。 */
export const OI_PAGE_REF_TOLERANCE_SEC = 1800;
/** 一个市场一段时间的成交:两头各在这么久以内找最近的一轮行情快照。 */
export const OI_PAGE_VOLUME_TOLERANCE_SEC = 600;
/** 增减看几个小时:和全局筛选的四档时间窗(1h / 4h / 24h / 7 日)同序。 */
export const OI_PAGE_WINDOW_HOURS = [1, 4, 24, 168] as const;
/** 市场表那一列小走势(图表化 V4):读数所在小时往回几个整点,一共这么多再加一格。 */
export const OI_PAGE_PATH_HOURS = 24;
/** 走势图的几档区间。「全部」只在本站的读数超过 OI_PAGE_HOURLY_DAYS 天以后才有。 */
export const OI_CHART_RANGES = ["1d", "7d", "30d", "all"] as const;
export type OiChartRange = (typeof OI_CHART_RANGES)[number];

// 全站未平仓量按品类(图表化 V17,2026-11-13):/oi 上那张堆叠面积。
/** 最近一个整点未平仓量最大的几个品类各占一层(用系列色),其余并成一层「其他」。 */
export const OI_CAT_LAYERS = 4;
