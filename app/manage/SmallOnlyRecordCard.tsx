"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SmallOnlyRecordReport } from "../../lib/orders/smallOnlyRecord";
import { Foldable, SectionHead } from "./bits";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";
import {
  isEmptySmallOnly,
  smallOnlyEmptyText,
  smallOnlyExcessLines,
  smallOnlyExpectedLines,
  smallOnlyGroupHint,
  smallOnlyGroupLabel,
  smallOnlyHitLines,
  smallOnlyLedgerText,
  smallOnlyNote,
  smallOnlyOrdersLines,
  smallOnlySettledLines,
} from "./smallOnlyRecordView";

// 「合单校准」分区的「全小单战绩」卡片（拆单聚合 S17）：没有一笔单独过门槛、合计过了门槛的
// 全小单合单，结算后命中了多少，和成交时的市场价格比有没有超额。读 order_outcomes 现算，只读；
// 这份战绩单独记，不进逐笔和合单两种口径，不改任何已发布的数字。

const dash = <span className="faint">—</span>;

/** 一格里上下几行：包成一块，手机上折成卡片时整块靠在标签右边，不被拆成几列。 */
function Stack({
  lines,
  start = false,
  bold = false,
}: {
  lines: readonly string[];
  /** 左对齐的列（文字列）用；数字列靠右。 */
  start?: boolean;
  /** 第一行加粗（全部那一行）。 */
  bold?: boolean;
}) {
  return (
    <span className={start ? "cell-stack cell-stack--start" : "cell-stack"}>
      {lines.map((line, i) =>
        i === 0 ? (
          bold ? (
            <b key={i}>{line}</b>
          ) : (
            <span key={i}>{line}</span>
          )
        ) : (
          <span key={i} className="ds-hint">
            {line}
          </span>
        ),
      )}
    </span>
  );
}

export default function SmallOnlyRecordCard({ token }: { token: string }) {
  const [report, setReport] = useState<SmallOnlyRecordReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/small-only-record", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as {
        report?: SmallOnlyRecordReport;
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
      const res = await fetch("/api/admin/small-only-record?download=1", {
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
        )?.[1] ?? "small-only-record.json";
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
  const empty = ready != null && isEmptySmallOnly(ready);
  const min = ready?.rules.minSample ?? 0;

  return (
    <>
      <section
        className="ds-card"
        style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
      >
        <SectionHead
          title="全小单战绩"
          hint="每笔都低于提醒门槛、合计过了门槛的全小单合单，结算后命中了多少，和成交时的市场价格比有没有超额。全小单合单没有逐笔提醒，战绩单独记，不进逐笔和合单两种口径。只读本地的合单和回填好的结算结果，不调上游。"
        />
        <div className="filter-bar">
          <button
            className="ds-btn"
            disabled={report == null}
            title="两组的全部读数和口径都在这份 JSON 里"
            onClick={() => void download()}
          >
            ↓ 下载报告 JSON
          </button>
          {ready && !empty && (
            <span className="ds-hint">{smallOnlyLedgerText(ready)}</span>
          )}
        </div>
        {actionMsg && (
          <div
            className="ds-callout ds-callout--warn"
            style={{ marginBottom: "var(--s-3)" }}
          >
            {actionMsg}
          </div>
        )}

        {view.kind === "loading" && (
          <div className="ds-empty">正在算全小单战绩…</div>
        )}
        {view.kind === "error" && (
          <div className="ds-empty">加载失败：{view.message}</div>
        )}
        {ready && empty && (
          <div className="ds-empty">{smallOnlyEmptyText()}</div>
        )}
        {ready && !empty && (
          <>
            <div className="ds-table-wrap">
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>哪些</th>
                    <th className="is-right">合单</th>
                    <th className="is-right">已结算</th>
                    <th className="is-right">命中率</th>
                    <th className="is-right">市场预期</th>
                    <th className="is-right">超额</th>
                  </tr>
                </thead>
                <tbody>
                  {ready.groups.map((g) => {
                    const hit = smallOnlyHitLines(g, min);
                    const expected = smallOnlyExpectedLines(g);
                    const excess = smallOnlyExcessLines(g);
                    return (
                      <tr key={g.key}>
                        <td data-label="哪些">
                          <Stack
                            start
                            bold={g.key === "all"}
                            lines={[
                              smallOnlyGroupLabel(g),
                              smallOnlyGroupHint(g),
                            ]}
                          />
                        </td>
                        <td className="is-right" data-label="合单">
                          <Stack lines={smallOnlyOrdersLines(g)} />
                        </td>
                        <td className="is-right" data-label="已结算">
                          <Stack lines={smallOnlySettledLines(g)} />
                        </td>
                        <td className="is-right" data-label="命中率">
                          <Stack lines={[hit.main, ...hit.lines]} />
                        </td>
                        <td className="is-right" data-label="市场预期">
                          {expected ? <Stack lines={expected} /> : dash}
                        </td>
                        <td className="is-right" data-label="超额">
                          {excess ? <Stack lines={excess} /> : dash}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="note-strip">{smallOnlyNote(ready)}</div>
          </>
        )}
      </section>

      {ready && !empty && (
        <section
          className="ds-card"
          style={{ overflow: "hidden", marginBottom: "var(--s-5)" }}
        >
          <Foldable
            storageKey="manageSmallOnlyRecordRules"
            title="全小单战绩的口径（事先定好，不按结果改）"
            summary="哪些合单算、结算结果怎么补、命中和市场预期怎么算、为什么单独记"
            flush
          >
            <ol
              style={{
                margin: 0,
                padding: "var(--s-4) var(--s-4) var(--s-4) 2.4em",
                lineHeight: "var(--lh-note)",
              }}
            >
              {ready.declarations.map((d) => (
                <li key={d} style={{ marginBottom: "var(--s-2)" }}>
                  {d}
                </li>
              ))}
            </ol>
          </Foldable>
        </section>
      )}
    </>
  );
}
