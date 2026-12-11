// 「可能是对冲腿」标签的提示文字(下一轮脑暴 W20)。纯函数,有测试。判定在 lib/hedgeLegs.ts。

import type { TFn } from "./markets/marketColumns";
import type { HedgeLeg } from "../lib/hedgeLegs";

const usdK = (n: number): string =>
  n >= 1e6
    ? `$${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M`
    : n >= 1e3
      ? `$${Math.round(n / 1e3)}K`
      : `$${Math.round(n)}`;

/** 鼠标停在标签上看到的那句话。ts 是这一笔的时刻。 */
export function hedgeTitle(leg: HedgeLeg, ts: number, t: TFn): string {
  const where =
    leg.kind === "same_market"
      ? t("同一市场的另一边「{o}」", { o: leg.outcome })
      : t("同一互斥事件的「{m}」{o}", { m: leg.title, o: leg.outcome });
  if (leg.source === "holding")
    return t("这个钱包还持有{where}（成本 {usd}），这笔可能是在对冲。", {
      where,
      usd: usdK(leg.usd),
    });
  const ago = leg.at == null ? 0 : Math.max(0, ts - leg.at);
  const when =
    ago < 3600
      ? t("{n} 分钟前", { n: Math.max(1, Math.round(ago / 60)) })
      : ago < 86_400
        ? t("{n} 小时前", { n: Math.round(ago / 3600) })
        : t("{n} 天前", { n: Math.round(ago / 86_400) });
  return t("这个钱包 {when}买过{where} {usd}，这笔可能是在对冲。", {
    when,
    where,
    usd: usdK(leg.usd),
  });
}
