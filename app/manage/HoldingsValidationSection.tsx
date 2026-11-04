"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  GroupCell,
  HoldingsValidationReport,
} from "../../lib/holdingsValidation";
import { Foldable, SectionHead } from "./bits";
import {
  countsLine,
  coverageLine,
  headline,
  HORIZON_LABEL,
  intervalText,
  priceText,
  pts,
  runLine,
  runStale,
  VERDICT_LABEL,
} from "./holdingsValidationView";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「阈值重推」tab 里的持仓信号验证报告(2026-11-04,lib/holdingsValidation.ts)。
//
// 回答一件事:持仓榜要不要发信号。卡顶一句话就是事先定好的判定档(持有到结算)
// 的结论;下面是四档读数、存档覆盖、分组(只描述)和最近的事件。数据由引擎每小时
// 补一轮,这里只读;报告不改任何已发布的数字。

const dash = <span className="faint">—</span>;
const orDash = (v: string | null): ReactNode => (v == null ? dash : v);

function Cell({ c }: { c: GroupCell }) {
  return (
    <>
      <td className="is-right" data-label="事件 / 市场">
        {c.n} / {c.markets}
      </td>
      <td className="is-right" data-label="均值 [95% 区间]">
        {orDash(intervalText(c))}
      </td>
    </>
  );
}

export default function HoldingsValidationSection({
  token,
}: {
  token: string;
}) {
  const [report, setReport] = useState<HoldingsValidationReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/holdings-validation", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as {
        report?: HoldingsValidationReport;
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
      const res = await fetch("/api/admin/holdings-validation?download=1", {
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
        )?.[1] ?? "holdings-validation.json";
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
  const nowSec = Math.floor(Date.now() / 1000);

  return (
    <>
      <section
        className="ds-card"
        style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
      >
        <SectionHead
          title="🧭 持仓信号验证"
          hint="持仓榜要不要发信号，看持有到结算这一档的区间。这里只给读数，不改任何已发布的数字。"
        />
        <div className="filter-bar">
          <button
            className="ds-btn"
            disabled={report == null}
            title="四档读数、分组、全部口径都在这份 JSON 里"
            onClick={() => void download()}
          >
            ↓ 下载报告 JSON
          </button>
          {report && (
            <span className="ds-hint">{runLine(report.run, nowSec)}</span>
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
        {report && runStale(report.run, nowSec) && (
          <div
            className="ds-callout ds-callout--warn"
            style={{ marginBottom: "var(--s-3)" }}
          >
            验证循环超过 3
            小时没跑了（每小时一轮），下面停在上一次的读数上。看一下引擎是不是停了。
          </div>
        )}
        {report?.run?.firstError && report.run.seriesFailed > 0 && (
          <div
            className="ds-callout ds-callout--warn"
            style={{ marginBottom: "var(--s-3)" }}
          >
            上一轮有 {report.run.seriesFailed} 条价格史没取到，6
            小时后重试。第一条错误：
            {report.run.firstError}
          </div>
        )}

        {view.kind === "loading" && (
          <div className="ds-empty">正在读取验证报告…</div>
        )}
        {view.kind === "error" && (
          <div className="ds-empty">加载失败：{view.message}</div>
        )}
        {view.kind === "ready" && (
          <>
            <p
              style={{ margin: "0 0 var(--s-4)", lineHeight: "var(--lh-snug)" }}
            >
              <b>{headline(view.data)}</b>
            </p>
            <div className="ds-table-wrap">
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>档</th>
                    <th className="is-right">事件 / 市场</th>
                    <th className="is-right">扣费后（点）</th>
                    <th className="is-right">区间</th>
                    <th>读数</th>
                    <th className="is-right">还在等 / 没价格 / 费率不知道</th>
                  </tr>
                </thead>
                <tbody>
                  {view.data.horizons.map((h) => (
                    <tr key={h.key}>
                      <td data-label="档">
                        {h.primary ? (
                          <b>{HORIZON_LABEL[h.key]}</b>
                        ) : (
                          HORIZON_LABEL[h.key]
                        )}
                        <div className="ds-hint">
                          {h.primary
                            ? "判定档 · 95%"
                            : `佐证 · Bonferroni z=${h.z.toFixed(2)}`}
                        </div>
                      </td>
                      <td className="is-right" data-label="事件 / 市场">
                        {h.n} / {h.markets}
                      </td>
                      <td className="is-right" data-label="扣费后（点）">
                        {h.point == null ? dash : pts(h.point)}
                        {h.rawPoint != null && h.feePoint != null && (
                          <div className="ds-hint">
                            不扣费 {pts(h.rawPoint)} · 费 {pts(-h.feePoint)}
                          </div>
                        )}
                      </td>
                      <td className="is-right" data-label="区间">
                        {h.lo == null || h.hi == null
                          ? dash
                          : `[${pts(h.lo)}, ${pts(h.hi)}]`}
                      </td>
                      <td data-label="读数">{VERDICT_LABEL[h.verdict]}</td>
                      <td
                        className="is-right"
                        data-label="还在等 / 没价格 / 费率不知道"
                      >
                        {h.waiting} / {h.noPrice} / {h.feeUnknown}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="note-strip">
              {`单位是概率点：1 点 = 每份额 0.01 美元。「—」是还没有能算的事件，或只有一个市场、估不出区间，不是 0。不到 ${view.data.rules.minMarkets} 个市场一律读作样本不足。`}
            </div>
            <div className="ds-hint" style={{ marginTop: "var(--s-3)" }}>
              {coverageLine(view.data)}
              <br />
              {countsLine(view.data)}
            </div>
          </>
        )}
      </section>

      {/* 分组、最近的事件、口径都是第二层的读数:收进默认折叠的 Foldable,与
        阈值重推的使用说明同一副姿态(卡内标题条,卡本身不留内边距)。 */}
      {view.kind === "ready" && (
        <section
          className="ds-card"
          style={{ overflow: "hidden", marginBottom: "var(--s-5)" }}
        >
          <Foldable
            storageKey="manageHoldingsValidationGroups"
            title="分组（只描述，不判定）"
            summary="按钱包数、入场价、怎么凑齐的，看持有到结算和 7 天后卖"
          >
            {view.data.breakdowns.map((b) => (
              <div
                key={b.key}
                className="ds-table-wrap"
                style={{ margin: "var(--s-3) var(--s-4)" }}
              >
                <table className="ds-table ds-table--compact">
                  <thead>
                    <tr>
                      <th>{b.title}</th>
                      <th className="is-right">结算 · 事件 / 市场</th>
                      <th className="is-right">结算 · 均值 [95%]</th>
                      <th className="is-right">7 天 · 事件 / 市场</th>
                      <th className="is-right">7 天 · 均值 [95%]</th>
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((g) => (
                      <tr key={g.key}>
                        <td className="cell-wrap" data-label={b.title}>
                          {g.label}
                        </td>
                        <Cell c={g.settle} />
                        <Cell c={g.d7} />
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
            <div
              className="note-strip"
              style={{ margin: "0 var(--s-4) var(--s-3)" }}
            >
              分组是事后切的，组越多越容易碰巧看到一组「显著」，所以这里不下结论；要按某一组发，得先把它定成新的判定档，再攒一段新数据。
            </div>
          </Foldable>

          <Foldable
            storageKey="manageHoldingsValidationRecent"
            title="最近的事件"
            summary={`最近 ${view.data.recent.length} 个`}
          >
            {view.data.recent.length === 0 ? (
              <div className="ds-empty">还没有事件。</div>
            ) : (
              <div
                className="ds-table-wrap"
                style={{ margin: "var(--s-3) var(--s-4)" }}
              >
                <table className="ds-table ds-table--compact">
                  <thead>
                    <tr>
                      <th>日期</th>
                      <th>市场</th>
                      <th className="is-right">钱包</th>
                      <th className="is-right">入场</th>
                      <th className="is-right">1 天</th>
                      <th className="is-right">3 天</th>
                      <th className="is-right">7 天</th>
                      <th className="is-right">结算</th>
                      <th className="is-right">结算贡献</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.data.recent.map((e) => (
                      <tr key={`${e.conditionId}:${e.outcomeIndex}`}>
                        <td data-label="日期">{e.day}</td>
                        <td className="cell-wrap" data-label="市场">
                          {e.title}
                          <div className="ds-hint">{e.outcome}</div>
                        </td>
                        <td className="is-right" data-label="钱包">
                          {e.wallets}
                        </td>
                        <td className="is-right" data-label="入场">
                          {orDash(priceText(e.entryPrice))}
                          {e.entrySource === "snapshot" && (
                            <div className="ds-hint">快照价</div>
                          )}
                        </td>
                        <td className="is-right" data-label="1 天">
                          {orDash(priceText(e.price1d))}
                        </td>
                        <td className="is-right" data-label="3 天">
                          {orDash(priceText(e.price3d))}
                        </td>
                        <td className="is-right" data-label="7 天">
                          {orDash(priceText(e.price7d))}
                        </td>
                        <td className="is-right" data-label="结算">
                          {orDash(priceText(e.resolutionPrice))}
                        </td>
                        <td className="is-right" data-label="结算贡献">
                          {e.settleContrib == null
                            ? dash
                            : pts(e.settleContrib)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div
              className="note-strip"
              style={{ margin: "0 var(--s-4) var(--s-3)" }}
            >
              「—」是还没到时间、到了时间却没有价格、还没结算，或者费率不知道（结算贡献那一列），都不是
              0。
            </div>
          </Foldable>

          <Foldable
            storageKey="manageHoldingsValidationRules"
            title="📖 口径（事先定好，不按结果改）"
            summary="事件、入场、标记、费用、统计、判定"
            flush
          >
            <ol
              style={{
                margin: 0,
                padding: "var(--s-4) var(--s-4) var(--s-4) 2.4em",
                lineHeight: "var(--lh-note)",
              }}
            >
              {view.data.declarations.map((d) => (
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
