import type { TFn } from "../markets/marketColumns";

// 资金流向页走势图上说空格和下限的几句。按单笔时空格是没读全的小时;按合单时空格多半是
// 读全了、只是没按合单分(本站开始按合单分以前、窗口截断、引擎停过),所以按合单时说
// 「没读全或没按合单分」,和同一页的说明条、鲸鱼排行页分档表卡底同一个说法(拆单聚合 P22
// 验收第一轮 F1)。按单笔的几句和改动前一字不差。
export interface FlowChartGapText {
  /** 这一段一根柱都没有。 */
  empty: string;
  /** 摘要末尾:有几个小时没读全(按合单时:或没按合单分),数是下限。 */
  summaryLower: (m: number) => string;
  /** 提示条:这一格没有读数;hour 是一小时一格,否则一天一格。 */
  tipMissing: (hour: boolean) => string;
  /** 提示条:这一格只读到 r / n 个小时。 */
  tipLower: (r: number, n: number) => string;
  /** 卡底的图例;anyPartial 是有画浅了的柱子。 */
  legend: (anyPartial: boolean) => string;
}

/**
 * byOrder 是走势图正画着按合单的大单那一层;orderSince 是本站从哪个小时起按合单分
 * (null = 还没有,这时空图和说明条、指标卡说同一句)。
 */
export function flowChartGapText(
  byOrder: boolean,
  orderSince: number | null,
  t: TFn,
): FlowChartGapText {
  if (!byOrder) {
    return {
      empty: t("这一段本站没有读全的小时。"),
      summaryLower: (m) => t("有 {m} 个小时没读全，数是下限", { m }),
      tipMissing: (hour) =>
        hour ? t("这一小时没读全，不知道") : t("这一天的小时都没读全，不知道"),
      tipLower: (r, n) => t("读全了 {r} / {n} 个小时，数是下限", { r, n }),
      legend: (anyPartial) =>
        anyPartial
          ? t(
              "绿柱往上是主动买入，红柱往下是主动卖出；浅色的柱子是下限：那一段有小时没读全，或者还没过完。",
            )
          : t("绿柱往上是主动买入，红柱往下是主动卖出。"),
    };
  }
  return {
    empty:
      orderSince == null
        ? t(
            "还没有按合单分过的小时：引擎换上这一版以后的第一轮就补上最近几个小时。",
          )
        : t("这一段没有按合单分过的小时。"),
    summaryLower: (m) => t("有 {m} 个小时没读全或没按合单分，数是下限", { m }),
    tipMissing: (hour) =>
      hour
        ? t("这一小时没读全或没按合单分，不知道")
        : t("这一天的小时都没读全或没按合单分，不知道"),
    tipLower: (r, n) => t("按合单分了 {r} / {n} 个小时，数是下限", { r, n }),
    legend: (anyPartial) =>
      anyPartial
        ? t(
            "绿柱往上是主动买入，红柱往下是主动卖出；浅色的柱子是下限：那一段有小时没读全或没按合单分，或者还没过完。",
          )
        : t("绿柱往上是主动买入，红柱往下是主动卖出。"),
  };
}
