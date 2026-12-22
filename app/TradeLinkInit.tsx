"use client";

import { setTradeLinkBase } from "../lib/tradeLink";

// 把服务端渲染时读到的 TRADE_LINK_BASE 写进浏览器里的 lib/tradeLink.ts（开源准备，2026-12-22）。
// 根布局把它放在页面内容前面，同 <ReferralInit>：页面里的 ↗ 交易页链接首帧就对，服务端和浏览器一致。
export function TradeLinkInit({ base }: { base: string }) {
  setTradeLinkBase(base);
  return null;
}
