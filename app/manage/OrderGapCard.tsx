"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GapStatsReport, GateVerdict } from "../../lib/orders/gapStats";
import { Dot, Foldable, SectionHead } from "./bits";
import { count, money, pct } from "./orderCalibrationView";
import { gateBasis, gateReading } from "./orderEngineView";
import {
  betweenLines,
  c1Text,
  c3Basis,
  c3Text,
  coverageText,
  distributionRows,
  gapEmptyText,
  gapHeadline,
  gateReasonText,
  isEmptyGaps,
  missingDaysText,
  qualifiedLines,
  shareLines,
  smallOnlyLines,
  verdictLabel,
  verdictTone,
  windowText,
  withShare,
} from "./orderGapView";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「合单校准」分区的「成交间隔」卡片（拆单聚合 S7）：引擎在共识循环里攒的每日计数，给闸门 A
// 第 1、3 条的读数和判定。只读，不改任何已发布的数字。

const dash = <span className="faint">—</span>;

/** 一格里上下几行：包成一块，手机上折成卡片时整块靠在标签右边，不被拆成几列。 */
function Stack({
  lines,
  hintFrom = 1,
  strong,
  start = false,
}: {
  lines: readonly string[];
  hintFrom?: number;
  strong?: readonly boolean[];
  /** 左对齐的列（文字列）用；数字列靠右。 */
  start?: boolean;
}) {
  return (
    <span className={start ? "cell-stack cell-stack--start" : "cell-stack"}>
      {lines.map((line, i) => (
        <span key={i} className={i >= hintFrom ? "ds-hint" : undefined}>
          {strong?.[i] ? <b>{line}</b> : line}
        </span>
      ))}
    </span>
  );
}

function Verdict({ v }: { v: GateVerdict }) {
  return <Dot tone={verdictTone(v)}>{verdictLabel(v)}</Dot>;
}

export default function OrderGapCard({ token }: { token: string }) {
  const [report, setReport] = useState<GapStatsReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/order-gaps", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as {
        report?: GapStatsReport;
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
      const res = await fetch("/api/admin/order-gaps?download=1", {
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
        )?.[1] ?? "order-gaps.json";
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
  const empty = ready != null && isEmptyGaps(ready);
  const missing = ready && !empty ? missingDaysText(ready) : null;
  const reason = ready && !empty ? gateReasonText(ready) : null;

  return (
    <>
      <section
        className="ds-card"
        style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
      >
        <SectionHead
          title="成交间隔"
          hint="同一钱包、同一结果、同一方向的相邻成交隔多久，按各个候选间隔会切出几张合单、其中几张全是小单。用的是共识循环每 5 分钟已经拉到的成交（每笔 2,000 美元以上），不多打上游。闸门 A 的第 1、3 条看这里。"
        />
        <div className="filter-bar">
          <button
            className="ds-btn"
            disabled={report == null}
            title="分布、四个候选间隔和闸门 A 的读数、口径都在这份 JSON 里"
            onClick={() => void download()}
          >
            ↓ 下载报告 JSON
          </button>
          {ready && !empty && (
            <span className="ds-hint">
              {windowText(ready)}。{coverageText(ready)}
            </span>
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
          <div className="ds-empty">正在读成交间隔的计数…</div>
        )}
        {view.kind === "error" && (
          <div className="ds-empty">加载失败：{view.message}</div>
        )}
        {ready && empty && (
          <div className="ds-empty">{gapEmptyText(ready)}</div>
        )}
        {ready && !empty && (
          <>
            <p
              style={{ margin: "0 0 var(--s-4)", lineHeight: "var(--lh-snug)" }}
            >
              <b>{gapHeadline(ready)}</b>
            </p>
            {missing && (
              <div
                className="ds-callout ds-callout--warn"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {missing}
              </div>
            )}

            <div className="ds-table-wrap">
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>闸门 A</th>
                    <th>读数</th>
                    <th>判定</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>
                      <Stack
                        start
                        lines={[
                          "1. 合并间隔站得住",
                          `相隔是间隔 1 到 2 倍的成交不到 ${Math.round(ready.rules.betweenMax * 100)}%`,
                        ]}
                      />
                    </td>
                    <td data-label="读数">{c1Text(ready)}</td>
                    <td data-label="判定">
                      <Verdict v={ready.gateA.c1.verdict} />
                    </td>
                  </tr>
                  <tr>
                    <td>
                      <Stack
                        start
                        lines={[
                          "2. 金额说得全",
                          "影子期的通知覆盖率不低于 90%",
                        ]}
                      />
                    </td>
                    <td data-label="读数">
                      <Stack
                        start
                        lines={[
                          gateReading(ready.gateA.c2),
                          `${gateBasis(ready.gateA.c2, ready.rules.days)}；口径在「管线」的合单引擎卡上`,
                        ]}
                      />
                    </td>
                    <td data-label="判定">
                      <Verdict v={ready.gateA.c2.verdict} />
                    </td>
                  </tr>
                  <tr>
                    <td>
                      <Stack
                        start
                        lines={[
                          "3. 全小单合单不刷屏",
                          `全小单 / 含过门槛单笔不超过 ${Math.round(ready.rules.smallOnlyMax * 100)}%`,
                        ]}
                      />
                    </td>
                    <td data-label="读数">
                      <Stack start lines={[c3Text(ready), c3Basis(ready)]} />
                    </td>
                    <td data-label="判定">
                      <Verdict v={ready.gateA.c3.verdict} />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            {reason && (
              <p className="ds-hint" style={{ margin: "var(--s-2) 0 0" }}>
                {reason}
              </p>
            )}

            <div className="ds-table-wrap" style={{ marginTop: "var(--s-4)" }}>
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>间隔 g</th>
                    <th className="is-right">间隔以内（累计）</th>
                    <th className="is-right">间隔的 1 到 2 倍</th>
                    <th className="is-right">合单</th>
                    <th className="is-right">过门槛的合单</th>
                    <th className="is-right">含过门槛单笔</th>
                    <th className="is-right">全小单</th>
                  </tr>
                </thead>
                <tbody>
                  {ready.candidates.map((c) => {
                    const isDefault = c.gapSec === ready.rules.defaultGapSec;
                    const between = betweenLines(c, ready);
                    return (
                      <tr key={c.gapSec}>
                        <td>
                          {isDefault ? (
                            <b>{c.gapSec} 秒（默认）</b>
                          ) : (
                            `${c.gapSec} 秒`
                          )}
                        </td>
                        <td className="is-right" data-label="间隔以内（累计）">
                          <Stack lines={shareLines(c.within)} hintFrom={2} />
                        </td>
                        <td className="is-right" data-label="间隔的 1 到 2 倍">
                          <Stack
                            lines={between.lines}
                            hintFrom={2}
                            strong={between.under}
                          />
                        </td>
                        <td className="is-right" data-label="合单">
                          {count(c.sessions.all.n)} 张
                        </td>
                        <td className="is-right" data-label="过门槛的合单">
                          <Stack lines={qualifiedLines(c)} />
                        </td>
                        <td className="is-right" data-label="含过门槛单笔">
                          {count(c.sessions.anchored.n)} 张
                        </td>
                        <td className="is-right" data-label="全小单">
                          <Stack lines={smallOnlyLines(c)} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="ds-table-wrap" style={{ marginTop: "var(--s-4)" }}>
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>和同键上一笔的间隔</th>
                    <th className="is-right">笔数</th>
                    <th className="is-right">金额</th>
                    <th className="is-right">累计笔数</th>
                    <th className="is-right">累计金额</th>
                  </tr>
                </thead>
                <tbody>
                  {distributionRows(ready).map((row) => (
                    <tr key={row.key}>
                      <td>{row.label}</td>
                      <td className="is-right" data-label="笔数">
                        {withShare(count(row.n), row.shareN)}
                      </td>
                      <td className="is-right" data-label="金额">
                        {withShare(money(row.usd), row.shareUsd)}
                      </td>
                      <td className="is-right" data-label="累计笔数">
                        {pct(row.cumN) ?? dash}
                      </td>
                      <td className="is-right" data-label="累计金额">
                        {pct(row.cumUsd) ?? dash}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="note-strip">
              {`占比的分母是全部能进合单的成交，包括窗口里没有上一笔的。「间隔的 1 到 2 倍」那列加粗的是不到 ${Math.round(ready.rules.betweenMax * 100)}% 的那一样；第 1 条要按笔数和按金额都找到这样的间隔，取较大的那个。窗口里只有每笔 2,000 美元以上的成交，更小的拆单看不到。合单在收单那天计，间隔按成交那天计。「—」是没有读数，不是 0。`}
            </div>
          </>
        )}
      </section>

      {ready && !empty && (
        <section
          className="ds-card"
          style={{ overflow: "hidden", marginBottom: "var(--s-5)" }}
        >
          <Foldable
            storageKey="manageOrderGapRules"
            title="成交间隔的口径（事先定好，不按结果改）"
            summary={`${count(ready.rules.days)} 个整天、四个候选间隔、闸门 A 三条怎么判`}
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
