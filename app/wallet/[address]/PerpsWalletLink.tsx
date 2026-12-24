"use client";

import Link from "../../Link";
import { useLang } from "../../i18n";

// 预测盘钱包页 → 永续钱包页（T32）：本站的永续表里见过这个地址才放。地址一样不等于是同一个人。
export function PerpsWalletLink({ address }: { address: string }) {
  const { t } = useLang();
  return (
    <section className="ds-main" style={{ paddingTop: 0, paddingBottom: 0 }}>
      <div className="note-strip ds-card">
        {t("这个地址在 Polymarket 永续上也有记录：")}{" "}
        <Link href={`/perps/wallet/${address}`}>{t("看它的永续钱包页")}</Link>
        {t("（地址一样不等于是同一个人）。")}
      </div>
    </section>
  );
}
