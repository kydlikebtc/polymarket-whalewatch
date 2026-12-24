"use client";

import { SiteA } from "../../Link";
import { useEffect, useState } from "react";
import { useLang } from "../../i18n";
import type { MarketMmSkewResponse } from "../../api/market/[conditionId]/mm-skew/route";
import { mmLeadText, mmNetText, mmWalletText } from "./mmSkewView";

// 市场卡的「做市商库存」(下一轮脑暴 W19,2026-12-11)。成交前 50 名的市场,引擎每小时数一次
// 前 100 名持有人里已识别做市商两边各持多少股(lib/mmInventory.ts);这里打开市场卡就读本地
// 表。不在前 50 名、没读过、3 小时内没读到、或者一个做市商都没认出来,就什么都不画。
// 只是展示:做市商的库存多是被动成交堆出来的,不是方向判断。
export function MmSkewNote({ conditionId }: { conditionId: string }) {
  const { lang, t } = useLang();
  const [data, setData] = useState<MarketMmSkewResponse | null>(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    fetch(`/api/market/${conditionId}/mm-skew`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: MarketMmSkewResponse | null) => {
        if (alive && j && typeof j === "object" && "skew" in j) setData(j);
      })
      .catch(() => {
        // 读不到就不显示:这一块只是附注,不挡市场卡
      });
    return () => {
      alive = false;
    };
  }, [conditionId]);

  const s = data?.skew;
  if (!s || s.wallets === 0) return null;
  const dtLocale = lang === "en" ? "en-US" : "zh-CN";
  const when = new Date(s.readAt * 1000).toLocaleString(dtLocale, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const lead = data?.lead ? mmLeadText(data.lead, t) : null;
  return (
    <div className="ds-callout" style={{ marginBottom: "var(--s-4)" }}>
      <div
        style={{
          fontWeight: 600,
          color: "var(--ww-text)",
          marginBottom: "var(--s-1)",
        }}
      >
        {t("做市商库存")}
        <span
          style={{
            fontWeight: 400,
            fontSize: "var(--t-sm)",
            marginLeft: "var(--s-2)",
          }}
        >
          {t("{t} 读的", { t: when })}
        </span>
      </div>
      <div style={{ color: "var(--ww-text)" }}>
        {mmNetText(s.net, s.wallets, s, t)}
      </div>
      {s.dayAgo && (
        <div style={{ fontSize: "var(--t-sm)", marginTop: "var(--s-1)" }}>
          {t("24 小时前：{x}", {
            x:
              s.dayAgo.wallets === 0
                ? t("前 100 名里没有认出做市商")
                : mmNetText(s.dayAgo.net, s.dayAgo.wallets, s, t, true),
          })}
        </div>
      )}
      {s.top.length > 1 && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "var(--s-1) var(--s-3)",
            fontSize: "var(--t-sm)",
            marginTop: "var(--s-1)",
          }}
        >
          {s.top.map((w) => (
            <SiteA key={w.wallet} href={`/wallet/${w.wallet}`}>
              {mmWalletText(w, s, t)}
            </SiteA>
          ))}
        </div>
      )}
      {lead && (
        <div style={{ fontSize: "var(--t-sm)", marginTop: "var(--s-1)" }}>
          {lead}
        </div>
      )}
      <div style={{ fontSize: "var(--t-sm)", marginTop: "var(--s-1)" }}>
        {t(
          "做市商的库存多半是被动成交堆出来的：别人卖给它，它就多了，不代表它看好那一边。只数每边前 100 名持有人里做过 1,000 个以上市场的钱包，是下限。",
        )}
      </div>
    </div>
  );
}
