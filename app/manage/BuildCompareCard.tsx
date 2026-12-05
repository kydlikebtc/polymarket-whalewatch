"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SectionHead } from "./bits";
import {
  buildCompareEmptyText,
  buildCompareLedger,
  buildCompareNote,
  buildCompareRows,
  isEmptyBuildCompare,
  type BuildCompareView,
} from "./buildCompareView";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「合单校准」分区的「建仓层和拆单累计」卡片（拆单聚合 S27，P25）：近 30 天每条拆单累计提醒落在
// 哪一次建仓里，分三类计数，再数建仓层多看到、拆单累计没提醒的建仓。旁边原样引用拆单累计评估卡片
// 的结论，不重新判。只读；建仓层并不并进拆单累计的推送，等评估的结论。

export default function BuildCompareCard({ token }: { token: string }) {
  const [report, setReport] = useState<BuildCompareView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/orders/build-compare", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as {
        report?: BuildCompareView;
        error?: string;
      };
      if (!alive.current) return;
      if (!res.ok || !body.report) {
        setError(body.error ?? `HTTP ${res.status}`);
        return;
      }
      setReport(body.report);
      setError(null);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
    }
  }, [token]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const download = async () => {
    setActionMsg(null);
    try {
      const res = await fetch("/api/admin/orders/build-compare?download=1", {
        headers: authHeaders(token),
      });
      if (!res.ok) {
        const body = (await res.json()) as { error?: string };
        setActionMsg(body.error ?? `HTTP ${res.status}`);
        return;
      }
      const blob = await res.blob();
      const name =
        (res.headers.get("content-disposition") ?? "").match(
          /filename="([^"]+)"/,
        )?.[1] ?? "order-build-compare.json";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setActionMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const view = sectionView(report, error);
  const ready = view.kind === "ready" ? view.data : null;
  const empty = ready != null && isEmptyBuildCompare(ready);

  return (
    <section
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="建仓层和拆单累计"
        hint="同一钱包在同一结果上跨小时、跨天的买入合单串成一次建仓，看拆单累计的提醒落在哪种建仓里，以及建仓层多看到了哪些。只是对照：拆单累计的规则和推送不变，建仓层并不并进推送。只读本地的提醒和合单，不调上游。"
      />
      <div className="filter-bar">
        <button
          className="ds-btn"
          disabled={report == null}
          title="四个计数和口径都在这份 JSON 里"
          onClick={() => void download()}
        >
          ↓ 下载报告 JSON
        </button>
        {ready && <span className="ds-hint">{buildCompareLedger(ready)}</span>}
      </div>
      {actionMsg && (
        <div
          className="ds-callout ds-callout--warn"
          style={{ marginBottom: "var(--s-3)" }}
        >
          {actionMsg}
        </div>
      )}

      {view.kind === "loading" && <div className="ds-empty">正在串建仓…</div>}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {ready && empty && (
        <div className="ds-empty">{buildCompareEmptyText(ready)}</div>
      )}
      {ready && !empty && (
        <div className="ds-table-wrap">
          <table className="ds-table ds-table--compact">
            <thead>
              <tr>
                <th>拆单累计的提醒</th>
                <th className="is-right">计数</th>
                <th>怎么算</th>
              </tr>
            </thead>
            <tbody>
              {buildCompareRows(ready).map((r) => (
                <tr key={r.key}>
                  <td data-label="拆单累计的提醒">{r.label}</td>
                  <td className="is-right mono" data-label="计数">
                    {r.value}
                  </td>
                  <td className="muted" data-label="怎么算">
                    {r.hint}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {ready && (
        <div className="ds-callout" style={{ marginTop: "var(--s-4)" }}>
          <span className="ds-label">拆单累计评估的结论（原样引用）</span>
          <div style={{ marginTop: "var(--s-1)" }}>{ready.accumConclusion}</div>
        </div>
      )}
      {ready && <div className="note-strip">{buildCompareNote(ready)}</div>}
    </section>
  );
}
