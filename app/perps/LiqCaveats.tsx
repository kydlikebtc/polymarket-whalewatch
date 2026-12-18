"use client";

import { useLang } from "../i18n";

// 清算地图的三句说明（T31 规格原文，不多加）。估算清算价出现的地方都要放：品种页的清算地图、
// 大户仓位页的「估算清算价」一列。
export function LiqCaveats({ className }: { className?: string }) {
  const { t } = useLang();
  return (
    <ul className={["liq-caveats", className].filter(Boolean).join(" ")}>
      <li>{t("这是估算。")}</li>
      <li>{t("只包含每个品种的前 1,000 仓。")}</li>
      <li>{t("全仓账户的实际清算价取决于账户的全部权益，会和估算不同。")}</li>
    </ul>
  );
}
