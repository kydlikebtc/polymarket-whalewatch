"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PassiveBuildCard as Report } from "../../lib/passiveBuilds";
import { SectionHead } from "./bits";
import {
  isEmptyPassiveCard,
  passiveEmptyText,
  passiveLedger,
  passiveRow,
} from "./passiveBuildCardView";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「合单校准」分区的「被动建仓」卡片（拆单聚合 S32，P30）：近 7 天持仓快照之间成本涨过 $1 万的次数，其中
// 看得到的吃单不到一半的（被动）一次一行。只读。

export default function PassiveBuildCard({ token }: { token: string }) {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/orders/passive-builds", {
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
  const empty = ready != null && isEmptyPassiveCard(ready);

  return (
    <section
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="被动建仓"
        hint="聪明钱池里的钱包持仓成本在两次快照之间涨了 $10,000 以上，但成交流里看得到的吃单（合单引擎的成交和本站告警，去重）不到一半：多半是靠挂单建的仓。点名补读读到的挂单单独一栏。钱包页有才显示一行。只读本地的表，不调上游。"
      />
      {ready && (
        <div className="filter-bar">
          <span className="ds-hint">{passiveLedger(ready)}</span>
        </div>
      )}
      {view.kind === "loading" && <div className="ds-empty">正在读…</div>}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {ready && empty && (
        <div className="ds-empty">{passiveEmptyText(ready)}</div>
      )}
      {ready && !empty && ready.rows.length === 0 && (
        <div className="ds-empty">
          这几次都看得到一半以上的吃单，没有被动的。
        </div>
      )}
      {ready && ready.rows.length > 0 && (
        <div className="ds-table-wrap">
          <table className="ds-table ds-table--compact">
            <thead>
              <tr>
                <th>钱包</th>
                <th>市场</th>
                <th>两次快照</th>
                <th>成本和吃单</th>
                <th className="is-right">补读的挂单</th>
              </tr>
            </thead>
            <tbody>
              {ready.rows.map(passiveRow).map((r) => (
                <tr key={r.key}>
                  <td className="mono" data-label="钱包">
                    {r.wallet}
                  </td>
                  <td data-label="市场">{r.market}</td>
                  <td className="muted" data-label="两次快照">
                    {r.window}
                  </td>
                  <td data-label="成本和吃单">{r.text}</td>
                  <td className="is-right mono" data-label="补读的挂单">
                    {r.maker}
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
              只列成本增量最大的 {ready.rules.cardRows} 次。
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
