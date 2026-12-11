import type { HedgeLeg, HedgeSample } from "../../lib/hedgeLegs";
import { usdShort } from "../format";

// /manage「推送管道 → Telegram」里「对冲腿」卡片的文字(下一轮脑暴 W20)。纯函数,有测试。

const pct = (n: number, of: number) =>
  of > 0 ? `${Math.round((n / of) * 100)}%` : "—";

/** 抽查那一句。 */
export function sampleSummary(s: HedgeSample): string {
  if (s.checked === 0) return "最近 7 天没有大额、聪明钱的买入提醒，抽查不到。";
  if (s.tagged === 0)
    return `最近 7 天最新 ${s.checked} 笔大额、聪明钱买入里，没有一笔会被标「可能是对冲腿」。`;
  return `最近 7 天最新 ${s.checked} 笔大额、聪明钱买入里，${s.tagged} 笔（${pct(s.tagged, s.checked)}）会被标「可能是对冲腿」：同一市场另一边 ${s.byKind.same_market} 笔，互斥事件里别的选项 ${s.byKind.neg_risk} 笔；反向腿来自本站提醒 ${s.bySource.alert} 笔、聪明钱池持仓 ${s.bySource.holding} 笔。`;
}

/** 样例表「反向腿」那一格:上一行是哪条腿,下一行是从哪看到的、多少钱。 */
export function legParts(leg: HedgeLeg): { where: string; how: string } {
  const where =
    leg.kind === "same_market"
      ? `同一市场另一边「${leg.outcome}」`
      : `互斥事件「${leg.title}」${leg.outcome}`;
  const how =
    leg.source === "holding"
      ? `持仓成本 ${usdShort(leg.usd)}`
      : `提醒 ${usdShort(leg.usd)}`;
  return { where, how };
}

/** 开关下面那一句:现在推送里有没有这一行。 */
export function pushStateText(on: boolean): string {
  return on
    ? "Telegram 大额提醒里，买入前已经押了反向腿的会多一行「⚖️ 可能是对冲腿」"
    : "推送不加这一行；/alerts 页照样标";
}
