// 市场副标题旁边 ↗ 打开的交易页（开源准备，2026-12-22）。
//
// 以前写死在 app/ui.tsx，指向 onchain-dev.wired.fund 的交易页。代码开源以后，别人部署的站点不该把
// 用户送到那里，所以改由运行时环境变量 TRADE_LINK_BASE 决定：
// - 配了（一个 https 前缀，比如 https://example.com/trade?slug=）：链接 = 前缀 + market slug，和以前一样；
// - 没配：去 Polymarket 自己的页面，带上站点的推荐参数（lib/polymarketLinks.ts）。有事件短名时去事件页，
//   只有市场短名时去 /market/<短名>。
// 根布局在服务端读环境变量，交给 <TradeLinkInit> 写进这个模块（同 ReferralInit 的做法），所以服务端和
// 浏览器拼出来的链接一致，不另发请求。值是全站同一份公开值。

import { marketSlugUrl, marketUrl } from "./polymarketLinks";

const MAX_LEN = 512;

let base = "";

/** 只收 https 前缀，最长 512 个字符，不能带空白；其余一律当没配。 */
export function cleanTradeLinkBase(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const s = raw.trim();
  if (!s || s.length > MAX_LEN || /\s/.test(s)) return "";
  if (!s.startsWith("https://")) return "";
  try {
    new URL(s);
  } catch {
    return "";
  }
  return s;
}

export function setTradeLinkBase(raw: unknown): void {
  base = cleanTradeLinkBase(raw);
}

export function getTradeLinkBase(): string {
  return base;
}

/** ↗ 的链接；两个短名都没有时返回 null（不画这个按钮）。 */
export function tradeLinkFor(
  marketSlug?: string | null,
  eventSlug?: string | null,
): string | null {
  if (base) {
    const s = marketSlug || eventSlug;
    return s ? `${base}${encodeURIComponent(s)}` : null;
  }
  if (eventSlug) return marketUrl(eventSlug);
  if (marketSlug) return marketSlugUrl(marketSlug);
  return null;
}
