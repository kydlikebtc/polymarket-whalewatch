"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GateBReport } from "../../lib/orders/recordLayers";
import { WalletLink } from "../ui";
import { Foldable, SectionHead } from "./bits";
import {
  diffText,
  explainText,
  gateBCriteria,
  gateBDeclarations,
  gateBEmptyText,
  gateBRuleLabel,
  gateBVerdict,
  layerBrief,
  shortWallet,
} from "./gateBView";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「合单校准」分区的「闸门 B」卡片（拆单聚合 S23，P21）：合单口径的战绩能不能当主口径用。三条标准：
// 和逐笔并排满 30 天、合单口径下已结算的市场不少于 100 个、两层超额差得最多的 20 个钱包都解释得了。
// 只读；三条都过也只写一句「可以当主口径用」，切不切由运营者定，默认不切。

const dash = <span className="faint">—</span>;

function Lines({ lines }: { lines: readonly string[] | null }) {
  if (lines == null) return dash;
  return (
    <span className="cell-stack">
      {lines.map((line, i) =>
        i === 0 ? (
          <span key={i}>{line}</span>
        ) : (
          <span key={i} className="ds-hint">
            {line}
          </span>
        ),
      )}
    </span>
  );
}

export default function GateBCard({ token }: { token: string }) {
  const [report, setReport] = useState<GateBReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/orders/gate-b", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as {
        report?: GateBReport;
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
      const res = await fetch("/api/admin/orders/gate-b?download=1", {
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
        )?.[1] ?? "order-gate-b.json";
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

  return (
    <>
      <section
        className="ds-card"
        style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
      >
        <SectionHead
          title="闸门 B · 合单口径能不能当主口径"
          hint="大额和聪明钱提醒的战绩按合单口径和逐笔口径并排看。三条都过，说明合单口径可以当主口径用；切不切由运营者定，默认不切。只读本地的提醒、结算结果和合单，不调上游。"
        />
        <div className="filter-bar">
          <button
            className="ds-btn"
            disabled={report == null}
            title="三条读数、差得最多的钱包和口径都在这份 JSON 里"
            onClick={() => void download()}
          >
            ↓ 下载报告 JSON
          </button>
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
          <div className="ds-empty">正在算闸门 B…</div>
        )}
        {view.kind === "error" && (
          <div className="ds-empty">加载失败：{view.message}</div>
        )}
        {ready && (
          <>
            <div className="ds-table-wrap">
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>标准</th>
                    <th>现在</th>
                    <th>过没过</th>
                  </tr>
                </thead>
                <tbody>
                  {gateBCriteria(ready).map((c) => (
                    <tr key={c.key}>
                      <td className="cell-wrap" data-label="标准">
                        {c.label}
                      </td>
                      <td className="cell-wrap" data-label="现在">
                        {c.reading}
                      </td>
                      <td data-label="过没过">
                        {c.ok ? (
                          <span className="ds-tag ds-tag--up">过了</span>
                        ) : (
                          <span className="ds-tag">还没过</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* 口径标签：市场数和下面那张表的合单一列都是合单口径的读数。 */}
            <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
              {gateBRuleLabel(ready)}
            </div>
            <div className="ds-callout" style={{ marginTop: "var(--s-3)" }}>
              {ready.empty ? gateBEmptyText() : gateBVerdict(ready)}
            </div>
          </>
        )}
        {ready && !ready.empty && ready.wallets.length > 0 && (
          <div className="ds-table-wrap" style={{ marginTop: "var(--s-4)" }}>
            <div className="card-bar">
              <span className="ds-label">两层差得最多的钱包</span>
              <span className="ds-hint">
                按合单层超额减逐笔层超额的绝对值排
              </span>
            </div>
            <table className="ds-table ds-table--compact">
              <thead>
                <tr>
                  <th>钱包</th>
                  <th className="is-right">逐笔</th>
                  <th className="is-right">合单</th>
                  <th className="is-right">超额差</th>
                  <th>解释得了吗</th>
                </tr>
              </thead>
              <tbody>
                {ready.wallets.map((w) => (
                  <tr key={w.wallet}>
                    <td data-label="钱包">
                      <WalletLink address={w.wallet}>
                        {shortWallet(w.wallet)}
                      </WalletLink>
                    </td>
                    <td className="is-right" data-label="逐笔">
                      <Lines lines={layerBrief(w.fill)} />
                    </td>
                    <td className="is-right" data-label="合单">
                      <Lines lines={layerBrief(w.order)} />
                    </td>
                    <td className="is-right" data-label="超额差">
                      {diffText(w)}
                    </td>
                    <td data-label="解释得了吗">
                      {w.explainable ? (
                        explainText(w)
                      ) : (
                        <span className="ds-tag ds-tag--warn">
                          {explainText(w)}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {ready.unexplained.length > 0 ? (
              <div className="note-strip">
                {`解释不了的 ${ready.unexplained.length} 个钱包：${ready.unexplained
                  .map((w) => shortWallet(w.wallet))
                  .join(
                    "、",
                  )}。它们有逐笔样本落不进一张判出胜负的合单，或者胜负和那张合单不同（多半是结算价落在几笔成交价中间的非 0/1 结算），点开钱包对一下。`}
              </div>
            ) : null}
          </div>
        )}
      </section>

      {ready && (
        <section
          className="ds-card"
          style={{ overflow: "hidden", marginBottom: "var(--s-5)" }}
        >
          <Foldable
            storageKey="manageGateBRules"
            title="闸门 B 的口径（事先定好，不按结果改）"
            summary="读哪些行、合单层怎么折、三条标准怎么算、过了之后怎么办"
            flush
          >
            <ol
              style={{
                margin: 0,
                padding: "var(--s-4) var(--s-4) var(--s-4) 2.4em",
                lineHeight: "var(--lh-note)",
              }}
            >
              {gateBDeclarations(ready).map((d) => (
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
