"use client";

import { useEffect, useState } from "react";
import { useLang } from "../../i18n";
import { InlineLoadError } from "../../ui";
import type { SitePretradeResponse } from "../../../lib/marketPretrade";
import { pretradeCells, stamp } from "./pretradeView";

// 市场卡最上面的筹码条(T11,Y22):下单前要看的几个读数放在一屏里。打开市场卡只读本地
// 读数(零上游);持有人名单和盘口和 03、10 段同一条纪律,点「读持有人和盘口」才读一次。
// 文字在 ./pretradeView.ts;读数和口径在 lib/marketPretrade.ts。只是读数,不是信号。
export function PretradeStrip({ conditionId }: { conditionId: string }) {
  const { lang, t } = useLang();
  const [data, setData] = useState<SitePretradeResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = (live: boolean) => {
    setLoading(true);
    setError(null);
    return fetch(`/api/market/${conditionId}/pretrade${live ? "?live=1" : ""}`)
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as
          | SitePretradeResponse
          | { error?: string };
        if (!r.ok || "error" in j) {
          throw new Error(
            `HTTP ${r.status}${"error" in j && j.error ? ` · ${j.error}` : ""}`,
          );
        }
        return j as SitePretradeResponse;
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    let alive = true;
    setData(null);
    load(false)
      .then((j) => {
        if (alive) setData(j);
      })
      .catch(() => {
        // 本地读数读不到就整条不画:它只是市场卡上面的一屏摘要,不挡下面的内容
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conditionId]);

  if (!data) return null;
  const cells = pretradeCells(data, t, lang === "en" ? "en" : "zh");
  if (cells.length === 0) return null;
  const canRead = !data.live || error != null;

  return (
    <section style={{ marginBottom: "var(--s-4)" }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "var(--s-2) var(--s-3)",
          marginBottom: "var(--s-2)",
        }}
      >
        <span style={{ fontWeight: 600, color: "var(--ww-text)" }}>
          {t("下单前看一眼")}
        </span>
        <span
          style={{ fontSize: "var(--t-sm)", color: "var(--ww-text-muted)" }}
        >
          {data.live
            ? t("持有人和盘口 {t} 读的 · 只是读数，不是信号", {
                t: stamp(data.readAt, lang === "en" ? "en" : "zh"),
              })
            : t("只是读数，不是信号")}
        </span>
        <button
          type="button"
          className="ds-btn"
          disabled={loading}
          style={{ marginLeft: "auto" }}
          onClick={() => {
            load(true)
              .then((j) => setData(j))
              .catch((e) =>
                setError(e instanceof Error ? e.message : String(e)),
              );
          }}
        >
          {loading
            ? t("读取中…")
            : canRead
              ? t("读持有人和盘口")
              : t("再读一次")}
        </button>
      </div>
      {error && (
        <div style={{ marginBottom: "var(--s-2)" }}>
          <InlineLoadError error={error} />
        </div>
      )}
      <div className="kpi kpi--flex">
        {cells.map((c, i) => (
          <div key={`${c.key}-${i}`} className="kpi-card" title={c.hint}>
            <div className="ds-label">{c.label}</div>
            <div
              className="kpi-value"
              style={c.muted ? { color: "var(--ww-text-muted)" } : undefined}
            >
              {c.value}
            </div>
            {c.sub && <div className="kpi-sub">{c.sub}</div>}
          </div>
        ))}
      </div>
    </section>
  );
}
