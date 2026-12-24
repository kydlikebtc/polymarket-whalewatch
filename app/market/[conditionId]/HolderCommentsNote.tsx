"use client";

import { SiteA } from "../../Link";
import { useEffect, useState } from "react";
import { useLang } from "../../i18n";
import type { MarketVoicesResponse } from "../../api/market/[conditionId]/voices/route";
import { VoiceQuote } from "../../voices/VoiceQuote";

// 市场卡的「持仓者发言」（Y15 / T37，2026-12-18）。未平仓量前 50 的市场所在的事件，引擎每小时读一次 Polymarket
// 评论区，作者在聪明钱池里或持仓 ≥ $1,000 的留下（lib/holderComments.ts）；这里打开市场卡就读本地表，最近 30 天、
// 最多 5 条。没有就什么都不画。评论是第三方内容：只按纯文本显示，写明出处。
export function HolderCommentsNote({ conditionId }: { conditionId: string }) {
  const { t } = useLang();
  const [data, setData] = useState<MarketVoicesResponse | null>(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    fetch(`/api/market/${conditionId}/voices`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: MarketVoicesResponse | null) => {
        if (alive && j && typeof j === "object" && Array.isArray(j.comments))
          setData(j);
      })
      .catch(() => {
        // 读不到就不显示：这一块只是附注，不挡市场卡
      });
    return () => {
      alive = false;
    };
  }, [conditionId]);

  if (!data || data.comments.length === 0) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  return (
    <div className="ds-callout" style={{ marginBottom: "var(--s-4)" }}>
      <div
        style={{
          fontWeight: 600,
          color: "var(--ww-text)",
          marginBottom: "var(--s-2)",
        }}
      >
        {t("持仓者发言")}
        <span
          style={{
            fontWeight: 400,
            fontSize: "var(--t-sm)",
            marginLeft: "var(--s-2)",
          }}
        >
          {t("最近 30 天 {n} 条", { n: data.total })}
        </span>
      </div>
      <div className="voice-list">
        {data.comments.map((c) => (
          <VoiceQuote
            key={c.id}
            c={c}
            t={t}
            nowSec={nowSec}
            showMarket={false}
          />
        ))}
      </div>
      <div style={{ fontSize: "var(--t-sm)", marginTop: "var(--s-2)" }}>
        {t(
          "来自 Polymarket 评论区，不代表本站观点。只列作者在聪明钱池里、或在这个市场持仓不少于 $1,000 的发言；持仓是本站读到时的数。",
        )}{" "}
        <SiteA href="/voices">{t("全站持仓者发言")} →</SiteA>
      </div>
    </div>
  );
}
