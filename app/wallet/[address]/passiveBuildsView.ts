import type { PositionBuild } from "../../../lib/passiveBuilds";
import type { TFn } from "../../markets/marketColumns";
import { usdExact } from "./walletOrdersView";

// 钱包页「被动建仓」那一块每行写什么（拆单聚合 S32，P30；和渲染分开，才测得动）。文案逐个写成 t("…")
// 字面量：翻译覆盖率测试只认得字面量。

/** 一行的主句：「成本增加 $40,000，其中看得到的吃单 $5,000」。 */
export function buildLine(b: PositionBuild, t: TFn): string {
  return t("成本增加 {cost}，其中看得到的吃单 {taker}", {
    cost: usdExact(b.dCost),
    taker: usdExact(b.takerUsd),
  });
}

/** 补读读到的挂单（有才写）。 */
export function makerNote(b: PositionBuild, t: TFn): string | null {
  if (!(b.makerUsd > 0)) return null;
  return t("点名补读读到的挂单 {usd}", { usd: usdExact(b.makerUsd) });
}

/** 块下面的口径一行。 */
export function passiveRuleNote(lagHours: number, t: TFn): string {
  return t(
    "按持仓快照，最多晚 {h} 小时：两次快照之间成本涨了 $10,000 以上，成交流里看得到的吃单不到一半，多半是靠挂单建的仓。只看聪明钱池里的钱包。",
    { h: lagHours },
  );
}
