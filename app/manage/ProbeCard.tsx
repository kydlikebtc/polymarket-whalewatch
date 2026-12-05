"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ProbeCard as Report } from "../../lib/orders/probes";
import { SectionHead } from "./bits";
import {
  isEmptyProbeCard,
  probeBiasNote,
  probeEmptyText,
  probeLedger,
  probeRow,
} from "./probeCardView";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「合单校准」分区的「试单雷达」卡片（拆单聚合 S33，P31）：近 30 天首发合单之前 5 分钟以内的小额吃单，
// 提前多久、占多少，有试单的合单一张一行。研究读数，只读。

export default function ProbeCard({ token }: { token: string }) {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/orders/probes", {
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
  const empty = ready != null && isEmptyProbeCard(ready);

  return (
    <section
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="试单雷达"
        hint="聪明钱池里的钱包在一个近 30 天没碰过的市场，下大单之前先下几百美元的小单。首发合单触发时的点名补读往前多读 5 分钟（算在同一次读里），读到的就记下。研究读数，只在这里，不进推送和公开页面。只读本地的表，不调上游。"
      />
      {ready && (
        <div className="filter-bar">
          <span className="ds-hint">{probeLedger(ready)}</span>
        </div>
      )}
      {view.kind === "loading" && <div className="ds-empty">正在读…</div>}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {ready && empty && (
        <div className="ds-empty">{probeEmptyText(ready)}</div>
      )}
      {ready && ready.rows.length > 0 && (
        <div className="ds-table-wrap">
          <table className="ds-table ds-table--compact">
            <thead>
              <tr>
                <th>钱包</th>
                <th>市场</th>
                <th>首笔</th>
                <th className="is-right">试单</th>
                <th className="is-right">提前</th>
                <th className="is-right">合单</th>
              </tr>
            </thead>
            <tbody>
              {ready.rows.map(probeRow).map((r) => (
                <tr key={r.key}>
                  <td className="mono" data-label="钱包">
                    {r.wallet}
                  </td>
                  <td data-label="市场">{r.market}</td>
                  <td className="muted" data-label="首笔">
                    {r.when}
                  </td>
                  <td className="is-right mono" data-label="试单">
                    {r.probes}
                  </td>
                  <td className="is-right mono" data-label="提前">
                    {r.lead}
                  </td>
                  <td className="is-right mono" data-label="合单">
                    {r.order}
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
              只列最近的 {ready.rules.cardRows} 张。
            </div>
          ) : null}
        </div>
      )}
      {ready && (
        <div className="ds-hint" style={{ marginTop: "var(--s-3)" }}>
          {probeBiasNote(ready)}
        </div>
      )}
    </section>
  );
}
