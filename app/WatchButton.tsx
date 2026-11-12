"use client";
import Link from "next/link";
import { useLang } from "./i18n";
/** A website selection becomes a prefilled rule; saving still requires a real user session. */
export function WatchButton({ kind, wallet, market }: { kind?: string; wallet?: string; market?: string }) {
  const { lang } = useLang();
  const query = new URLSearchParams({ tab: "monitoring" });
  if (kind) query.set("kind", kind);
  if (wallet) query.set("wallet", wallet);
  if (market) query.set("market", market);
  // 市场卡的「价格提醒」(第四期 G27):预填一条价格穿越规则,价格线在服务中心里填。
  // 未平仓量页的「未平仓量提醒」(G28):预填一条未平仓量变化规则,不点名市场。
  const label = kind === "price_cross"
    ? lang === "zh" ? "价格提醒" : "Price alert"
    : kind === "oi_change"
    ? lang === "zh" ? "未平仓量提醒" : "OI alert"
    : lang === "zh" ? (wallet ? "关注钱包" : market ? "关注市场" : "订阅通知") : wallet ? "Watch wallet" : market ? "Watch market" : "Subscribe";
  return <Link className="ds-btn ds-btn--sm" href={`/me?${query}`}>
    {label}
  </Link>;
}
