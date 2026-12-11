"use client";

import { useEffect, useState } from "react";
import { useLang } from "../../i18n";
import type { MarketClarificationsResponse } from "../../api/market/[conditionId]/clarifications/route";

type Item = MarketClarificationsResponse["items"][number];

// 市场卡的「结算说明」(下一轮脑暴 W3,2026-12-11)。Polymarket 在市场开始交易以后贴的
// 「这个市场按什么结算」,引擎每 10 分钟从 gamma 读一次存下来(lib/clarifications.ts);
// 这里打开市场卡就读本地表,一条都没有就什么都不画。最新的一条整段显示,更早的折起来。
// 只是转述:本站的结算判定和战绩不看它,原文以 Polymarket 市场页为准。
export function ClarificationsNote({ conditionId }: { conditionId: string }) {
  const { lang, t } = useLang();
  const [items, setItems] = useState<Item[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    setItems([]);
    setOpen(false);
    fetch(`/api/market/${conditionId}/clarifications`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: MarketClarificationsResponse | null) => {
        if (alive && j && Array.isArray(j.items)) setItems(j.items);
      })
      .catch(() => {
        // 读不到就不显示:这一块只是附注,不挡市场卡
      });
    return () => {
      alive = false;
    };
  }, [conditionId]);

  if (items.length === 0) return null;
  const dtLocale = lang === "en" ? "en-US" : "zh-CN";
  const when = (sec: number) =>
    new Date(sec * 1000).toLocaleString(dtLocale, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  const shown = open ? items : items.slice(0, 1);
  return (
    <div
      className="ds-callout ds-callout--warn"
      style={{ marginBottom: "var(--s-4)" }}
    >
      <div style={{ fontWeight: 600, marginBottom: "var(--s-1)" }}>
        {t("结算说明 · Polymarket 在这个市场上贴的，讲清楚按什么结算")}
      </div>
      {shown.map((c, i) => (
        <div key={c.id} style={{ marginTop: i === 0 ? 0 : "var(--s-3)" }}>
          <div
            style={{
              fontSize: "var(--t-sm)",
              color: "var(--ww-text-muted)",
              marginBottom: "var(--s-1)",
            }}
          >
            {t("{t} 贴出", { t: when(c.postedAt) })}
          </div>
          <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {c.content}
          </div>
        </div>
      ))}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: "var(--s-2)",
          marginTop: "var(--s-2)",
          fontSize: "var(--t-sm)",
          color: "var(--ww-text-muted)",
        }}
      >
        {items.length > 1 && (
          <button
            className="ds-btn ds-btn--sm"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            {open
              ? t("收起更早的说明")
              : t("还有 {n} 条更早的说明", { n: items.length - 1 })}
          </button>
        )}
        <span>
          {t(
            "原文以 Polymarket 市场页为准；本站只是转述，结算判定和战绩不看它。",
          )}
        </span>
      </div>
    </div>
  );
}
