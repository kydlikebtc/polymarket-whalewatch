"use client";

import { useEffect, useState } from "react";
import type { SegmentReport } from "../../lib/segmentPass";
import { Tag } from "../ui";
import { SectionHead } from "./bits";
import { sectionView } from "./sectionGate";
import {
  edgeText,
  segmentLedger,
  segmentLines,
  segmentRuleNote,
  wonText,
} from "./segmentView";
import { agoText, authHeaders } from "./shared";

// 「阈值重推 → 信号健康度」的「分段重推」卡（R8，2026-12-24）：聪明钱买入在哪一段真的比买入价更常赢。
// 只读：重推每周自己跑，通过的规则进「分段优选」档做纸面跟单，不推送。

export default function SegmentCard({ token }: { token: string }) {
  const [report, setReport] = useState<SegmentReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/admin/segments", {
          headers: authHeaders(token),
        });
        const body = (await res.json()) as {
          report?: SegmentReport;
          error?: string;
        };
        if (!alive) return;
        if (!res.ok || !body.report)
          setError(body.error ?? `HTTP ${res.status}`);
        else setReport(body.report);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [token]);

  const view = sectionView(report, error);
  const r = view.kind === "ready" ? view.data : null;
  const lines = r ? segmentLines(r) : [];

  return (
    <section
      id="segments"
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="分段重推"
        hint="聪明钱买入在哪个品类、哪个价格段、赛前还是赛中，真的比买入价说的更常赢。前 35 天找，后 15 天验，两段都成立的进「分段优选」档做纸面跟单。"
      />
      {view.kind === "loading" && <div className="ds-empty">正在读…</div>}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {r && (
        <>
          <div className="filter-bar">
            <span className="ds-hint">{segmentLedger(r)}</span>
          </div>
          {r.live.length > 0 ? (
            <div className="ds-table-wrap">
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>在用的规则</th>
                    <th className="is-right">启用</th>
                    <th className="is-right">启用之后</th>
                    <th className="is-right">每注多赢</th>
                  </tr>
                </thead>
                <tbody>
                  {r.live.map((l) => (
                    <tr key={l.id}>
                      <td data-label="在用的规则">{l.label}</td>
                      <td className="is-right mono" data-label="启用">
                        {agoText(l.addedAt)}
                      </td>
                      <td className="is-right mono" data-label="启用之后">
                        {wonText(l.since)}
                      </td>
                      <td className="is-right mono" data-label="每注多赢">
                        {edgeText(l.since)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            r.run && (
              <div className="ds-hint" style={{ marginBottom: "var(--s-3)" }}>
                现在没有在用的规则，「分段优选」档不开仓。
              </div>
            )
          )}
          {lines.length > 0 && (
            <div className="ds-table-wrap" style={{ marginTop: "var(--s-4)" }}>
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>试过的规则</th>
                    <th>结论</th>
                    <th className="is-right">前 35 天每注多赢</th>
                    <th className="is-right">后 15 天每注多赢</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.key}>
                      <td data-label="试过的规则">{l.label}</td>
                      <td data-label="结论">
                        <Tag variant={l.good ? "up" : "default"}>
                          {l.verdict}
                        </Tag>
                      </td>
                      <td className="is-right" data-label="前 35 天每注多赢">
                        <span className="mono">{l.trainEdge}</span>
                        <div className="ds-hint">{l.train}</div>
                      </td>
                      <td className="is-right" data-label="后 15 天每注多赢">
                        <span className="mono">{l.validEdge}</span>
                        <div className="ds-hint">{l.valid}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="ds-hint" style={{ marginTop: "var(--s-3)" }}>
            {segmentRuleNote(r)}
          </div>
        </>
      )}
    </section>
  );
}
