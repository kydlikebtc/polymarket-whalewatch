import type { HolderComment } from "../../lib/holderComments";
import { usdShort } from "../format";

// 持仓者发言（/voices、市场卡）的几段文字（纯函数，有测试）。t 由页面传进来（已经过字典）。

type T = (zh: string, params?: Record<string, string | number>) => string;

/** 作者：Polymarket 上公开的名字；没公开就写缩写的钱包地址。 */
export function whoText(c: Pick<HolderComment, "author" | "wallet">): string {
  return c.author ?? `${c.wallet.slice(0, 6)}…${c.wallet.slice(-4)}`;
}

/** 「持有 Yes $12K」；持仓读不出是 null。 */
export function positionText(
  c: Pick<HolderComment, "positionUsd" | "outcome">,
  t: T,
): string | null {
  if (c.positionUsd == null || !(c.positionUsd > 0)) return null;
  return c.outcome
    ? t("持有 {o} {usd}", { o: c.outcome, usd: usdShort(c.positionUsd) })
    : t("持有 {usd}", { usd: usdShort(c.positionUsd) });
}

/** 多久以前：不到 1 小时按分钟，不到 2 天按小时，再久按天。 */
export function agoText(sec: number, t: T): string {
  const s = Math.max(0, sec);
  if (s < 3600) return t("{n} 分钟前", { n: Math.max(1, Math.round(s / 60)) });
  if (s < 48 * 3600) return t("{n} 小时前", { n: Math.round(s / 3600) });
  return t("{n} 天前", { n: Math.round(s / 86_400) });
}

/** 发言挂在哪个市场：市场名，读不到用事件名、slug。 */
export function marketText(
  c: Pick<HolderComment, "marketTitle" | "eventTitle" | "eventSlug">,
): string {
  return c.marketTitle ?? c.eventTitle ?? c.eventSlug;
}
