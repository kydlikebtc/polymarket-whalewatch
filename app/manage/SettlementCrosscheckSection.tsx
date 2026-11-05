"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  CrosscheckReport,
  MarketLine,
} from "../../lib/settlementCrosscheck";
import { Foldable, SectionHead } from "./bits";
import {
  aheadLine,
  BUCKET_HINT,
  BUCKET_LABEL,
  BUCKET_ORDER,
  durationText,
  headline,
  lagLine,
  lagText,
  localText,
  populationLine,
  recordsText,
  resStateText,
  runLine,
  runStale,
  shortCid,
  sourceText,
  STANDING_LABEL,
  STANDING_ORDER,
  tokenPricesText,
  tokStateText,
} from "./settlementCrosscheckView";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「阈值重推」tab 里的结算口径核对报告(第二轮 U16,2026-11-05,lib/settlementCrosscheck.ts)。
//
// 回答一件事:本站按 gamma 结算的结果,和 Polymarket v2 的 /v2/resolutions、/v2/tokens
// 是不是说的一回事、差多少时间 —— 这是将来换结算源的前提(规划里的关口二)。卡顶一句话
// 是核对到的结论;下面是按格数、按来源数、时间差,和逐条的清单。上游答复由引擎每 10 分钟
// 补一轮,这里只读;报告不改任何结算和已发布的数字。

const dash = <span className="faint">—</span>;
const orDash = (v: string | null): ReactNode => (v == null ? dash : v);

/** 一张市场清单。`lag` 列只在时间差相关的清单里画。 */
function MarketTable({
  lines,
  lag,
}: {
  lines: MarketLine[];
  lag?: "local" | "ahead";
}) {
  if (lines.length === 0) return <div className="ds-empty">没有。</div>;
  return (
    <div className="ds-table-wrap" style={{ margin: "var(--s-3) var(--s-4)" }}>
      <table className="ds-table ds-table--compact">
        <thead>
          <tr>
            <th>市场</th>
            <th>本站</th>
            <th>/v2/resolutions</th>
            <th>/v2/tokens</th>
            {lag && (
              <th className="is-right">
                {lag === "ahead" ? "v2 已结了多久" : "本站比 v2"}
              </th>
            )}
            <th>本站记录</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.conditionId}>
              {/* 不带 data-label:手机上折成卡片时这一格做卡头(整行、左对齐)。 */}
              <td className="cell-wrap">
                {l.title ?? dash}
                <div className="ds-hint mono" title={l.conditionId}>
                  {shortCid(l.conditionId)}
                </div>
              </td>
              <td data-label="本站">
                {l.local == null &&
                l.localVerdicts.length === 0 &&
                l.localUnreadable === 0
                  ? "还没结"
                  : localText(l)}
              </td>
              {/* 读数和小字包在一个 div 里:手机卡片的格是 flex,散着放会左右排开。 */}
              <td data-label="/v2/resolutions">
                <div>
                  {l.res != null
                    ? sourceText(l.res, l.resVerdict, l.labels)
                    : orDash(resStateText(l))}
                  {l.resContested && (
                    <div className="ds-hint">有过质疑或争议</div>
                  )}
                </div>
              </td>
              <td data-label="/v2/tokens">
                <div>
                  {l.tok != null
                    ? sourceText(l.tok, l.tokVerdict, l.labels)
                    : orDash(tokStateText(l))}
                  {tokenPricesText(l) != null && (
                    <div className="ds-hint">结算价 {tokenPricesText(l)}</div>
                  )}
                </div>
              </td>
              {lag && (
                <td
                  className="is-right"
                  data-label={lag === "ahead" ? "v2 已结了多久" : "本站比 v2"}
                >
                  {lag === "ahead"
                    ? orDash(l.lagSec == null ? null : durationText(l.lagSec))
                    : orDash(lagText(l.lagSec))}
                </td>
              )}
              <td className="cell-wrap" data-label="本站记录">
                {recordsText(l)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function SettlementCrosscheckSection({
  token,
}: {
  token: string;
}) {
  const [report, setReport] = useState<CrosscheckReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/settlement-crosscheck", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as {
        report?: CrosscheckReport;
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
      const res = await fetch("/api/admin/settlement-crosscheck?download=1", {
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
        )?.[1] ?? "settlement-crosscheck.json";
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
          title="⚖️ 结算口径核对"
          hint="本站按 gamma 结算的结果，和 Polymarket v2 的两处结算记录逐个市场比。只给读数，换不换结算源由人看了再定。"
        />
        <div className="filter-bar">
          <button
            className="ds-btn"
            disabled={report == null}
            title="按格数、按来源、时间差、全部清单和口径都在这份 JSON 里"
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
            核对循环超过 30 分钟没跑了（每 10
            分钟一轮），下面停在上一次的读数上。看一下引擎是不是停了。
          </div>
        )}
        {report?.run?.firstError && report.run.failed > 0 && (
          <div
            className="ds-callout ds-callout--warn"
            style={{ marginBottom: "var(--s-3)" }}
          >
            上一轮有 {report.run.failed} 个市场有一边没问到，1
            小时后重试，上一次问到的读数留着。第一条错误：
            {report.run.firstError}
          </div>
        )}

        {view.kind === "loading" && (
          <div className="ds-empty">正在读取核对报告…</div>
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
                    <th>本站结算过的市场</th>
                    <th className="is-right">市场数</th>
                  </tr>
                </thead>
                <tbody>
                  {BUCKET_ORDER.map((b) => (
                    <tr key={b}>
                      <td className="cell-wrap">
                        {b === "mismatch" && view.data.buckets[b] > 0 ? (
                          <b>{BUCKET_LABEL[b]}</b>
                        ) : (
                          BUCKET_LABEL[b]
                        )}
                        <div className="ds-hint">{BUCKET_HINT[b]}</div>
                      </td>
                      <td className="is-right" data-label="市场数">
                        {view.data.buckets[b]}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="ds-table-wrap" style={{ marginTop: "var(--s-4)" }}>
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>接口（和本站比）</th>
                    {STANDING_ORDER.map((s) => (
                      <th key={s} className="is-right">
                        {STANDING_LABEL[s]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(
                    [
                      ["/v2/resolutions", view.data.bySource.resolutions],
                      ["/v2/tokens", view.data.bySource.tokens],
                    ] as const
                  ).map(([name, counts]) => (
                    <tr key={name}>
                      <td>{name}</td>
                      {STANDING_ORDER.map((s) => (
                        <td
                          key={s}
                          className="is-right"
                          data-label={STANDING_LABEL[s]}
                        >
                          {counts[s]}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="note-strip">
              结果一致与否只看谁赢（或五五开），不看到账金额；两个接口各自和本站比，一个市场在两张表里各占一格。
            </div>
            <div className="ds-hint" style={{ marginTop: "var(--s-3)" }}>
              {populationLine(view.data)}
              <br />
              {lagLine(view.data)}
              <br />
              {aheadLine(view.data)}
            </div>
          </>
        )}
      </section>

      {/* 逐条清单和口径都是第二层的读数:收进默认折叠的 Foldable,与持仓信号验证卡
        同一副姿态。结果不一致的那张默认展开 —— 它就是这份报告要找的东西。 */}
      {view.kind === "ready" && (
        <section
          className="ds-card"
          style={{ overflow: "hidden", marginBottom: "var(--s-5)" }}
        >
          <Foldable
            storageKey="manageCrosscheckMismatches"
            title="结果不一致"
            summary={`${view.data.buckets.mismatch} 个`}
            defaultOpen
          >
            <MarketTable lines={view.data.mismatches} lag="local" />
          </Foldable>
          <Foldable
            storageKey="manageCrosscheckUnresolved"
            title="本站结了、v2 还没结"
            summary={`${view.data.buckets.unresolved} 个`}
          >
            <MarketTable lines={view.data.unresolved} />
          </Foldable>
          <Foldable
            storageKey="manageCrosscheckMissing"
            title="v2 查不到或读不出"
            summary={`${view.data.buckets.missing + view.data.buckets.unreadable} 个`}
          >
            <MarketTable lines={view.data.missing} />
          </Foldable>
          <Foldable
            storageKey="manageCrosscheckLocalOdd"
            title="本站自己的记录对不上"
            summary={`${view.data.buckets.local_mixed + view.data.buckets.local_unreadable} 个`}
          >
            <MarketTable lines={view.data.localOdd} />
          </Foldable>
          <Foldable
            storageKey="manageCrosscheckAhead"
            title="v2 先结了、本站还在等"
            summary={`${view.data.aheadCount} 个`}
          >
            <MarketTable lines={view.data.aheadOfLocal} lag="ahead" />
          </Foldable>
          <Foldable
            storageKey="manageCrosscheckSlowest"
            title="时间差最大的"
            summary={`${view.data.slowest.length} 个`}
          >
            <MarketTable lines={view.data.slowest} lag="local" />
          </Foldable>
          <Foldable
            storageKey="manageCrosscheckRules"
            title="📖 口径（事先定好，不按结果改）"
            summary="范围、两个接口、时间差、重问节奏、只出报告"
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
