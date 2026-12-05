"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ExecStyleCard as ExecStyleReport } from "../../lib/orders/execStyle";
import { SectionHead } from "./bits";
import {
  execStyleEmptyText,
  execStyleLedger,
  execStyleRows,
  isEmptyExecStyleCard,
} from "./execStyleCardView";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「合单校准」分区的「执行方式分布」卡片（拆单聚合 S31，P29）：近 7 天全部合单里一口吃完、均匀拆单、
// 挂单为主、混合各几张，和现在的阈值（EXEC_STYLE_RULES）。只读，给以后调阈值看。

export default function ExecStyleCard({ token }: { token: string }) {
  const [report, setReport] = useState<ExecStyleReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/orders/exec-styles", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as {
        report?: ExecStyleReport;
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

  const view = sectionView(report, error);
  const ready = view.kind === "ready" ? view.data : null;
  const empty = ready != null && isEmptyExecStyleCard(ready);

  return (
    <section
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="执行方式分布"
        hint="每张合单按成交的样子打一个标签：挂单为主、一口吃完、均匀拆单，都不是写混合（先判前面的）。钱包页出手记录和成交页点开时显示同一个标签；只是描述，不进评分和推送。阈值按这里的分布调。只读本地的合单、成交和补读，不调上游。"
      />
      {ready && (
        <div className="filter-bar">
          <span className="ds-hint">{execStyleLedger(ready)}</span>
        </div>
      )}
      {view.kind === "loading" && <div className="ds-empty">正在数…</div>}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {ready && empty && (
        <div className="ds-empty">{execStyleEmptyText(ready)}</div>
      )}
      {ready && !empty && (
        <div className="ds-table-wrap">
          <table className="ds-table ds-table--compact">
            <thead>
              <tr>
                <th>执行方式</th>
                <th className="is-right">合单</th>
                <th>现在的判法</th>
              </tr>
            </thead>
            <tbody>
              {execStyleRows(ready).map((r) => (
                <tr key={r.key}>
                  <td data-label="执行方式">{r.label}</td>
                  <td className="is-right mono" data-label="合单">
                    {r.value}
                  </td>
                  <td className="muted" data-label="现在的判法">
                    {r.hint}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
