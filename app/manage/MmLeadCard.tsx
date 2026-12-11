"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MmInventoryRun, MmLeadReport } from "../../lib/mmInventory";
import { SectionHead } from "./bits";
import { leadCells, leadHeadline, recordedNote } from "./mmLeadView";
import { sectionView } from "./sectionGate";
import { mmLine } from "./seriesView";
import { authHeaders } from "./shared";

// 「阈值重推 → 持仓信号验证」里的「做市商库存回看」卡片(下一轮脑暴 W19,lib/mmInventory.ts):
// 做市商偏向一边(净多至少 $5,000)以后 24 小时,价格往它多的那边走、往反方向走,还是没动。
// 只读,不调上游;结论只是研究读数,不进任何推送和战绩。

interface Payload {
  report: MmLeadReport;
  run: MmInventoryRun | null;
}

export default function MmLeadCard({ token }: { token: string }) {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/mm-lead", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as Partial<Payload> & { error?: string };
      if (!alive.current) return;
      if (!res.ok || !body.report) {
        setError(body.error ?? `HTTP ${res.status}`);
        return;
      }
      setData({ report: body.report, run: body.run ?? null });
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

  const view = sectionView(data, error);
  const ready = view.kind === "ready" ? view.data : null;
  const cells = ready ? leadCells(ready.report) : null;

  return (
    <section
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="做市商库存回看 · 偏向一边以后价格往哪走"
        hint="成交前 50 名的市场每小时数一次前 100 名持有人里已识别做市商（做过 1,000 个以上市场）的两边股数。一个市场一天取一个读数：那天第一个净多至少 $5,000、价格在 3¢–97¢ 之间的小时，看 24 小时后那一小时的价格。往做市商多的那边走超过 0.5¢ 算领先，往反方向走算被吃，其余算没动。只是研究读数，不进推送和战绩。"
      />
      {view.kind === "loading" && <div className="ds-empty">正在读回看…</div>}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {ready && cells && (
        <>
          <p style={{ margin: "0 0 var(--s-3)" }}>
            {leadHeadline(ready.report)}
          </p>
          <div className="ds-table-wrap">
            <table className="ds-table ds-table--compact">
              <thead>
                <tr>
                  <th className="is-right">读数</th>
                  <th className="is-right">市场</th>
                  <th className="is-right">往做市商多的那边走</th>
                  <th className="is-right">往反方向走</th>
                  <th className="is-right">没动</th>
                  <th
                    className="is-right"
                    title="24 小时后的价格变化，往做市商多的那边记正"
                  >
                    平均变化
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="is-right num" data-label="读数">
                    {cells.readings}
                  </td>
                  <td className="is-right num" data-label="市场">
                    {cells.markets}
                  </td>
                  <td className="is-right num" data-label="往做市商多的那边走">
                    {cells.same}
                  </td>
                  <td className="is-right num" data-label="往反方向走">
                    {cells.against}
                  </td>
                  <td className="is-right num" data-label="没动">
                    {cells.flat}
                  </td>
                  <td className="is-right num" data-label="平均变化">
                    {cells.avg}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
            {recordedNote(ready.report)}
          </div>
          <div className="ds-hint" style={{ marginTop: "var(--s-1)" }}>
            {mmLine(ready.run, Math.floor(Date.now() / 1000))}
          </div>
        </>
      )}
    </section>
  );
}
