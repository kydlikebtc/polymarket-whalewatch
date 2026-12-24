"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MAIN_LINE_LABEL } from "../../lib/pageRoutes";
import type { PageVisitReport } from "../../lib/pageVisits";
import { Tag } from "../ui";
import { SectionHead } from "./bits";
import { sharePct, visitsConclusion } from "./pageVisitsView";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「对外产出 → 页面访问」(下一轮优化 R14,lib/pageVisits.ts):近两周每一页被打开几次。菜单要从
// 四十页收成五条线,哪些并掉看这张表。只读。

const count = (n: number) => n.toLocaleString("en-US");

export default function PageVisitsCard({ token }: { token: string }) {
  const [report, setReport] = useState<PageVisitReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/page-visits", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as {
        report?: PageVisitReport;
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
  const quiet = new Set(ready?.quiet ?? []);

  return (
    <section
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="页面访问 · 近 14 天每一页被打开几次"
        hint="只记页面和次数，不记是谁：钱包页、市场页只记「钱包档案」「市场卡」，不记是哪一个。同一个人刷新两次算两次。存过管理令牌的浏览器（你自己）和自动化浏览器不数。只算过完的整天（UTC）。"
      />
      {view.kind === "loading" && (
        <div className="ds-empty">正在读访问次数…</div>
      )}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {ready && (
        <>
          <p style={{ margin: "0 0 var(--s-3)" }}>{visitsConclusion(ready)}</p>
          <div className="ds-table-wrap">
            <table className="ds-table ds-table--compact">
              <thead>
                <tr>
                  <th>页面</th>
                  <th>归到哪条线</th>
                  <th className="is-right">次数</th>
                  <th className="is-right">占比</th>
                  <th className="is-right">今天到现在</th>
                </tr>
              </thead>
              <tbody>
                {ready.rows.map((r) => (
                  <tr key={r.route}>
                    <td>
                      {r.label} <span className="muted">{r.route}</span>
                      {quiet.has(r.route) ? (
                        <>
                          {" "}
                          <Tag variant="warn">可以合并</Tag>
                        </>
                      ) : null}
                    </td>
                    <td data-label="归到哪条线">{MAIN_LINE_LABEL[r.line]}</td>
                    <td className="is-right num" data-label="次数">
                      {count(r.views)}
                    </td>
                    <td className="is-right num" data-label="占比">
                      {sharePct(r.share)}
                    </td>
                    <td className="is-right num" data-label="今天到现在">
                      {count(r.today)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
