import type { FeedView } from "../lib/feedViewRules";
import type { FlowBasis } from "../lib/flowBasisRules";
import { usdShort } from "./format";
import type { TFn } from "./markets/marketColumns";

// 「按订单」视图（拆单聚合 S18，P16）在成交页和鲸鱼动态里共用的几句话。文案逐个写成 t("…") 字面量：
// 翻译覆盖率测试只认得字面量。

/**
 * 合单的时长：0 秒写「同一秒」，不到一分钟写「42 秒」，不到一小时写「3 分 5 秒」（整分写「3 分钟」），
 * 更长写到 0.1 小时。和推送卡片里的写法一致（lib/orders/format.ts 的 orderDurText）。
 */
export function orderDurLabel(sec: number, t: TFn): string {
  const s = Math.max(0, Math.round(sec));
  if (s === 0) return t("同一秒");
  if (s < 60) return t("{n} 秒", { n: s });
  if (s < 3600) {
    const m = Math.floor(s / 60);
    const r = s % 60;
    return r === 0 ? t("{n} 分钟", { n: m }) : t("{m} 分 {s} 秒", { m, s: r });
  }
  return t("{n} 小时", { n: (s / 3600).toFixed(1) });
}

/** 口径标签：合单怎么归并。间隔读合单引擎的配置，运营者改了跟着变。 */
export function orderRuleLabel(gapSec: number, t: TFn): string {
  return t("合单：同一钱包、同一结果、同一方向，相邻成交间隔不超过 {n} 秒", {
    n: gapSec,
  });
}

/** 成交页按订单时的表头说明：合计只算扫描底线以上的成交，数字跟着底线走。 */
export function orderFloorLabel(floorUsd: number, t: TFn): string {
  return t("合计只含 {usd} 以上的成交", { usd: usdShort(floorUsd) });
}

/** 「按成交、按订单」切换的两项。 */
export function feedViewOptions(t: TFn): { label: string; value: FeedView }[] {
  return [
    { label: t("按成交"), value: "fill" },
    { label: t("按订单"), value: "order" },
  ];
}

/** 大单资金流「按单笔、按合单」切换的两项（拆单聚合 S24，P22）。 */
export function flowBasisOptions(
  t: TFn,
): { label: string; value: FlowBasis }[] {
  return [
    { label: t("按单笔"), value: "fill" },
    { label: t("按合单"), value: "order" },
  ];
}

/** 大单资金流按合单时表头写的口径：合单怎么归并，再加一句「合单按首笔归到小时」。 */
export function flowBasisLabel(gapSec: number, t: TFn): string {
  return t("{rule}；合单按首笔归到小时", { rule: orderRuleLabel(gapSec, t) });
}
