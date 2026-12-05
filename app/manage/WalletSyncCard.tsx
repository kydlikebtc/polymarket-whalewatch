"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { WalletSyncCard as Report } from "../../lib/orders/walletSync";
import { SectionHead } from "./bits";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";
import {
  walletSyncEmptyText,
  walletSyncLedger,
  walletSyncRow,
  walletSyncRuleNote,
} from "./walletSyncCardView";

// 「合单校准」分区的「多钱包同步」卡片（拆单聚合 S34，P32）：近 7 天几乎同时、同量出手的钱包对，同步
// ≥ 3 次、涉及 ≥ 2 个市场的按次数排。研究读数，只读，不下结论。

export default function WalletSyncCard({ token }: { token: string }) {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/orders/wallet-sync", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as { report?: Report; error?: string };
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

  const view = sectionView(report, error);
  const ready = view.kind === "ready" ? view.data : null;

  return (
    <section
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="多钱包同步"
        hint="同时出手的钱包对，可能是同一人，也可能是跟单或巧合。看跨钱包拆单有多常见用，不下结论，不进钱包页、推送和公开接口。只读本地的表，不调上游。"
      />
      {ready && (
        <div className="filter-bar">
          <span className="ds-hint">{walletSyncLedger(ready)}</span>
        </div>
      )}
      {view.kind === "loading" && <div className="ds-empty">正在读…</div>}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {ready && ready.rows.length === 0 && (
        <div className="ds-empty">{walletSyncEmptyText(ready)}</div>
      )}
      {ready && ready.rows.length > 0 && (
        <div className="ds-table-wrap">
          <table className="ds-table ds-table--compact">
            <thead>
              <tr>
                <th>钱包 1</th>
                <th>钱包 2</th>
                <th className="is-right">同步次数</th>
                <th className="is-right">市场数</th>
                <th className="is-right">合计金额</th>
              </tr>
            </thead>
            <tbody>
              {ready.rows.map(walletSyncRow).map((r) => (
                <tr key={r.key}>
                  <td className="mono" data-label="钱包 1">
                    {r.a}
                  </td>
                  <td className="mono" data-label="钱包 2">
                    {r.b}
                  </td>
                  <td className="is-right mono" data-label="同步次数">
                    {r.syncs}
                  </td>
                  <td className="is-right mono" data-label="市场数">
                    {r.markets}
                  </td>
                  <td className="is-right mono" data-label="合计金额">
                    {r.usd}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {ready.capped ? (
            <div
              className="ds-hint"
              style={{ padding: "var(--s-2) var(--s-3)" }}
            >
              只列次数最多的 {ready.rules.cardRows} 对。
            </div>
          ) : null}
        </div>
      )}
      {ready && (
        <div className="ds-hint" style={{ marginTop: "var(--s-3)" }}>
          {walletSyncRuleNote(ready)}
        </div>
      )}
    </section>
  );
}
