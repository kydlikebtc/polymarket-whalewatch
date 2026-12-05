"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { HashCalibrationCard as Report } from "../../lib/orders/hashCalibration";
import { SectionHead } from "./bits";
import {
  hashCalibrationEmptyText,
  hashCalibrationRow,
  hashCalibrationRuleNote,
} from "./hashCalibrationCardView";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「合单校准」分区的「链上订单哈希校准」卡片（拆单聚合 S35，P33）：研究脚本读链比出来的结果，
// 最近几次，新的在前。只读本地的表。

export default function HashCalibrationCard({ token }: { token: string }) {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/orders/hash-calibration", {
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
        title="链上订单哈希校准"
        hint="用链上成交事件里的订单哈希当真值，核对合单引擎「同一张订单」的判定，给间隔参数一个依据。读链的是研究脚本，不在服务器上；这里只读它写回的结果，不调上游。"
      />
      {view.kind === "loading" && <div className="ds-empty">正在读…</div>}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {ready && ready.runs.length === 0 && (
        <div className="ds-empty">{hashCalibrationEmptyText(ready)}</div>
      )}
      {ready && ready.runs.length > 0 && (
        <div className="ds-table-wrap">
          <table className="ds-table ds-table--compact">
            <thead>
              <tr>
                <th>运行时间</th>
                <th className="is-right">样本合单</th>
                <th className="is-right">一致</th>
                <th className="is-right">拆开</th>
                <th className="is-right">合并</th>
                <th className="is-right">认不出</th>
                <th className="is-right">交易</th>
              </tr>
            </thead>
            <tbody>
              {ready.runs.map(hashCalibrationRow).map((r) => (
                <tr key={r.key}>
                  <td className="mono" data-label="运行时间">
                    {r.runAt}
                  </td>
                  <td className="is-right mono" data-label="样本合单">
                    {r.orders}
                  </td>
                  <td className="is-right mono" data-label="一致">
                    {r.consistent}
                  </td>
                  <td className="is-right mono" data-label="拆开">
                    {r.split}
                  </td>
                  <td className="is-right mono" data-label="合并">
                    {r.merged}
                  </td>
                  <td className="is-right mono" data-label="认不出">
                    {r.unknown}
                  </td>
                  <td className="is-right mono" data-label="交易">
                    {r.txs}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {ready && (
        <div className="ds-hint" style={{ marginTop: "var(--s-3)" }}>
          {hashCalibrationRuleNote(ready)}
        </div>
      )}
    </section>
  );
}
