"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AccumEvalReport } from "../../lib/orders/accumEval";
import {
  accumConclusion,
  accumEmptyText,
  buildAccumEvalLine,
  accumExcessLines,
  accumExpectedLines,
  accumHitLines,
  accumLedgerText,
  accumRetText,
  accumRowsLines,
  accumSettledLines,
  accumTierLabel,
  isEmptyAccumEval,
} from "./accumEvalView";
import { Foldable, SectionHead } from "./bits";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「合单校准」分区的「拆单累计评估」卡片（拆单聚合 S9）：拆单累计的提醒上线以来，结算后命中了
// 多少，和提醒时的市场价格预期比有没有超额。读 accum_alerts 现算，只读，不改拆单累计的规则和
// 推送，不改任何已发布的数字。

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
  /** 第一行加粗（全部档那一行）。 */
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

export default function AccumEvalCard({ token }: { token: string }) {
  const [report, setReport] = useState<AccumEvalReport | null>(null);
  // 建仓层并进来的那份（没有行时接口不带）。
  const [build, setBuild] = useState<AccumEvalReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/accum-eval", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as {
        report?: AccumEvalReport;
        build?: AccumEvalReport;
        error?: string;
      };
      if (!alive.current) return;
      if (!res.ok || !body.report) {
        setError(body.error ?? `HTTP ${res.status}`);
        return;
      }
      setReport(body.report);
      setBuild(body.build ?? null);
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
      const res = await fetch("/api/admin/accum-eval?download=1", {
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
        )?.[1] ?? "accum-eval.json";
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
  const empty = ready != null && isEmptyAccumEval(ready);
  const min = ready?.rules.minSample ?? 0;
  const sig = ready?.rules.significanceSd ?? 2;

  return (
    <>
      <section
        className="ds-card"
        style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
      >
        <SectionHead
          title="拆单累计评估"
          hint="拆单累计的提醒上线以来，结算后命中了多少，和提醒时的市场价格预期比有没有超额；按档位和规则版本分组。结论决定阶段 4 的建仓层怎么并。只读本地的提醒和回填好的结算结果，不调上游，不改拆单累计的规则和推送。"
        />
        <div className="filter-bar">
          <button
            className="ds-btn"
            disabled={report == null}
            title="各档、各版本的全部读数和口径都在这份 JSON 里"
            onClick={() => void download()}
          >
            ↓ 下载报告 JSON
          </button>
          {ready && !empty && (
            <span className="ds-hint">{accumLedgerText(ready)}</span>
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
          <div className="ds-empty">正在算拆单累计评估…</div>
        )}
        {view.kind === "error" && (
          <div className="ds-empty">加载失败：{view.message}</div>
        )}
        {ready && empty && <div className="ds-empty">{accumEmptyText()}</div>}
        {ready && !empty && (
          <>
            <div className="ds-table-wrap">
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>档位</th>
                    <th className="is-right">提醒</th>
                    <th className="is-right">已结算</th>
                    <th className="is-right">命中率</th>
                    <th className="is-right">市场预期</th>
                    <th className="is-right">超额</th>
                    <th className="is-right">每 $1 回报（均价）</th>
                    <th className="is-right">每 $1 回报（提醒时）</th>
                  </tr>
                </thead>
                <tbody>
                  {ready.groups.map((g) => {
                    const total = g.tierUsd == null;
                    const hit = accumHitLines(g, min);
                    const expected = accumExpectedLines(g);
                    const excess = accumExcessLines(g);
                    const retAvg = accumRetText(g.retAvg.mean);
                    const retAt = accumRetText(g.retAt.mean);
                    return (
                      <tr key={`${g.ruleVersion}:${g.tierUsd ?? "all"}`}>
                        <td data-label="档位">
                          <Stack
                            start
                            bold={total}
                            lines={[accumTierLabel(g, ready)]}
                          />
                        </td>
                        <td className="is-right" data-label="提醒">
                          <Stack lines={accumRowsLines(g)} />
                        </td>
                        <td className="is-right" data-label="已结算">
                          <Stack lines={accumSettledLines(g)} />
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
                        <td
                          className="is-right"
                          data-label="每 $1 回报（均价）"
                        >
                          {retAvg ?? dash}
                        </td>
                        <td
                          className="is-right"
                          data-label="每 $1 回报（提醒时）"
                        >
                          {retAt ?? dash}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="note-strip">
              {`命中按钱包的买入均价判，和大额提醒的战绩同一个判法；市场预期是每条提醒按提醒时的价格（引擎那一轮窗口里这个结果最后一笔成交的价）该中的概率加起来；超额 = 实际中的 − 市场预期，绝对值不少于 ${sig} 个标准差才算超出运气范围，同一市场同一结果的提醒算一份。每 1 美元的回报 = 结算价 ÷ 买入价 − 1，不含手续费；「均价」按钱包自己的买入均价买入，「提醒时」按提醒时的价格买入，是看到推送马上跟的人大致的成本，偏乐观。升档的提醒在它升到的那一档再算一条。分出输赢的不到 ${min} 条写「样本不足」，不给命中率、市场预期、超额和回报。「—」是没有读数，不是 0。`}
            </div>
            <p
              style={{
                margin: "var(--s-4) 0 0",
                lineHeight: "var(--lh-snug)",
              }}
            >
              <b>结论：</b>
              {accumConclusion(ready)}
            </p>
            {build && (
              <p
                className="ds-hint"
                style={{
                  margin: "var(--s-2) 0 0",
                  lineHeight: "var(--lh-snug)",
                }}
              >
                {buildAccumEvalLine(build)}
              </p>
            )}
          </>
        )}
      </section>

      {ready && !empty && (
        <section
          className="ds-card"
          style={{ overflow: "hidden", marginBottom: "var(--s-5)" }}
        >
          <Foldable
            storageKey="manageAccumEvalRules"
            title="拆单累计评估的口径（事先定好，不按结果改）"
            summary="读哪些行、结算结果怎么补、命中和市场预期怎么算、什么算超出运气范围、结论怎么用"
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
