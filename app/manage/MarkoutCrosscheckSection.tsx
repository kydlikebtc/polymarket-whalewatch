"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { MarkLine, MarkoutReport } from "../../lib/markoutCrosscheck";
import { Foldable, SectionHead } from "./bits";
import {
  BUCKET_HINT,
  BUCKET_LABEL,
  BUCKET_ORDER,
  bucketTotal,
  diffCells,
  diffText,
  followLines,
  headline,
  hitRateText,
  itemText,
  MARK_COLUMN,
  MARK_LABEL,
  MARK_ORDER,
  MARK_SHORT,
  nearLabel,
  offsetText,
  populationLine,
  priceText,
  rangeText,
  runLine,
  runStale,
  verdictText,
  winLabel,
} from "./markoutCrosscheckView";
import { sectionView } from "./sectionGate";
import { authHeaders, timeText } from "./shared";

// 「阈值重推」tab 里的 markout 价格源核对报告(第二轮 U17,2026-11-05,lib/markoutCrosscheck.ts)。
//
// 回答一件事:本站发布的 markout(2026-12-11 之前是 CLOB 取的价)和 Polymarket v2 的 /v2/prices-history 按同一条
// 规矩重算的,是不是一个数、会不会改判定 —— 这是将来换价格源的前提(规划里的关口二)。卡顶
// 一句话是核对到的结论;下面是按格数、差多少、命中率两边各算一遍、跟单仓的两个平均,和逐条
// 的清单。v2 的读数由引擎每 10 分钟补一轮,这里只读;报告不改任何已发布的数字。

const dash = <span className="faint">—</span>;
const orDash = (v: string | null): ReactNode => (v == null ? dash : v);

/** 一张读数清单。 */
function MarkTable({ lines }: { lines: MarkLine[] }) {
  if (lines.length === 0) return <div className="ds-empty">没有。</div>;
  return (
    <div className="ds-table-wrap" style={{ margin: "var(--s-3) var(--s-4)" }}>
      <table className="ds-table ds-table--compact">
        <thead>
          <tr>
            <th>读数</th>
            <th>目标时刻</th>
            <th className="is-right">本站</th>
            <th className="is-right">v2</th>
            <th className="is-right">差</th>
            <th>v2 附近的价</th>
            <th>判定</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={`${l.kind}:${l.refId}:${l.mark}`}>
              {/* 不带 data-label:手机上折成卡片时这一格做卡头(整行、左对齐)。 */}
              <td className="cell-wrap">
                {l.title ?? dash}
                {l.outcome && <span className="muted"> · {l.outcome}</span>}
                <div className="ds-hint">
                  {itemText(l)} · {MARK_SHORT[l.mark]}
                </div>
              </td>
              <td data-label="目标时刻">{timeText(l.targetTs)}</td>
              <td className="is-right" data-label="本站">
                {l.stored == null ? "没取到" : priceText(l.stored)}
              </td>
              {/* 读数和小字包在一个 div 里:手机卡片的格是 flex,散着放会左右排开。 */}
              <td className="is-right" data-label="v2">
                <div>
                  {l.error != null
                    ? "没问到"
                    : l.v2 == null
                      ? "没有点"
                      : priceText(l.v2)}
                  {offsetText(l.v2Ts, l.targetTs) != null && (
                    <div className="ds-hint">
                      {offsetText(l.v2Ts, l.targetTs)}
                    </div>
                  )}
                </div>
              </td>
              <td className="is-right" data-label="差">
                {orDash(diffText(l.diff))}
              </td>
              <td data-label="v2 附近的价">
                <div>
                  {rangeText(l.nearLo, l.nearHi) == null ? (
                    dash
                  ) : (
                    <>
                      {nearLabel(l.mark)} {rangeText(l.nearLo, l.nearHi)}
                    </>
                  )}
                  {rangeText(l.winLo, l.winHi) != null && (
                    <div className="ds-hint">
                      {winLabel(l.mark)} {rangeText(l.winLo, l.winHi)}
                    </div>
                  )}
                </div>
              </td>
              <td className="cell-wrap" data-label="判定">
                {verdictText(l)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function MarkoutCrosscheckSection({ token }: { token: string }) {
  const [report, setReport] = useState<MarkoutReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/markout-crosscheck", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as {
        report?: MarkoutReport;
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
      const res = await fetch("/api/admin/markout-crosscheck?download=1", {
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
        )?.[1] ?? "markout-crosscheck.json";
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
          title="📐 markout 价格源核对"
          hint="本站发布的 markout，和 /v2/prices-history 按同一条规矩重算的逐个比。2026-12-11 之前本站取的是 CLOB 的价；那天 CLOB 的价格历史下线，本站改从 v2 取，之后的读数两边同源。"
        />
        <div className="filter-bar">
          <button
            className="ds-btn"
            disabled={report == null}
            title="按格数、差多少、命中率、跟单平均、全部清单和口径都在这份 JSON 里"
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
            上一轮有 {report.run.failed} 个窗口没问到，1
            小时后重试。第一条错误：{report.run.firstError}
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
                {/* 两行表头:上面分告警成绩、跟单仓(组名居中压在自己那三列上),下面是短名 ——
                  列窄了,左边的说明不用挤成一长条。手机卡片不画表头,每格的 data-label 用全名。 */}
                <thead>
                  <tr>
                    <th rowSpan={2} style={{ width: "34%" }}>
                      已发布的读数
                    </th>
                    <th colSpan={3} style={{ textAlign: "center" }}>
                      告警成绩
                    </th>
                    <th colSpan={3} style={{ textAlign: "center" }}>
                      跟单仓
                    </th>
                  </tr>
                  <tr>
                    {MARK_ORDER.map((m) => (
                      <th key={m} className="is-right">
                        {MARK_COLUMN[m]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {BUCKET_ORDER.map((b) => (
                    <tr key={b}>
                      <td className="cell-wrap">
                        {b === "differ" && bucketTotal(view.data, b) > 0 ? (
                          <b>{BUCKET_LABEL[b]}</b>
                        ) : (
                          BUCKET_LABEL[b]
                        )}
                        <div className="ds-hint">{BUCKET_HINT[b]}</div>
                      </td>
                      {MARK_ORDER.map((m) => (
                        <td
                          key={m}
                          className="is-right"
                          data-label={MARK_LABEL[m]}
                        >
                          {view.data.buckets[m][b]}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="ds-table-wrap" style={{ marginTop: "var(--s-4)" }}>
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>差多少（两边都有值的）</th>
                    <th className="is-right">个数</th>
                    <th className="is-right">中位数</th>
                    <th className="is-right">90% 分位</th>
                    <th className="is-right">最多</th>
                    <th className="is-right">平均偏向（v2 − 本站）</th>
                  </tr>
                </thead>
                <tbody>
                  {MARK_ORDER.map((m) => {
                    const d = view.data.diffs[m];
                    const c = diffCells(d);
                    return (
                      <tr key={m}>
                        <td>{MARK_LABEL[m]}</td>
                        <td className="is-right" data-label="个数">
                          {d.n}
                        </td>
                        <td className="is-right" data-label="中位数">
                          {orDash(c.median)}
                        </td>
                        <td className="is-right" data-label="90% 分位">
                          {orDash(c.p90)}
                        </td>
                        <td className="is-right" data-label="最多">
                          {orDash(c.max)}
                        </td>
                        <td
                          className="is-right"
                          data-label="平均偏向（v2 − 本站）"
                        >
                          {orDash(c.bias)}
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
                    <th>告警方向命中率</th>
                    <th className="is-right">两边都有的告警</th>
                    <th className="is-right">本站</th>
                    <th className="is-right">按 v2</th>
                    <th className="is-right">命中、落空翻了</th>
                    <th className="is-right">平推变了</th>
                  </tr>
                </thead>
                <tbody>
                  {view.data.hitRates.map((h) => (
                    <tr key={h.mark}>
                      <td>{MARK_SHORT[h.mark]}</td>
                      <td className="is-right" data-label="两边都有的告警">
                        {h.compared}
                      </td>
                      <td className="is-right" data-label="本站">
                        {hitRateText(h.stored)}
                      </td>
                      <td className="is-right" data-label="按 v2">
                        {hitRateText(h.v2)}
                      </td>
                      <td className="is-right" data-label="命中、落空翻了">
                        {h.flips > 0 ? <b>{h.flips}</b> : h.flips}
                      </td>
                      <td className="is-right" data-label="平推变了">
                        {h.pushChanges}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="note-strip">
              命中率按 /alerts
              验证条同一套算法（同一信号的升级行只算最早一条、平推不进分母），只算两边都有读数的告警，所以和
              /alerts 上那几个数不一样；要看的是两列差多少。
            </div>
            <div className="ds-hint" style={{ marginTop: "var(--s-3)" }}>
              {followLines(view.data)[0]}
              <br />
              {followLines(view.data)[1]}
              <br />
              {populationLine(view.data)}
            </div>
          </>
        )}
      </section>

      {/* 逐条清单和口径都是第二层的读数:收进默认折叠的 Foldable,与结算口径核对卡同一副
        姿态。对不上的那张默认展开 —— 它就是这份报告要找的东西。 */}
      {view.kind === "ready" && (
        <section
          className="ds-card"
          style={{ overflow: "hidden", marginBottom: "var(--s-5)" }}
        >
          <Foldable
            storageKey="manageMarkoutDiffer"
            title="对不上的"
            summary={`${bucketTotal(view.data, "differ")} 个`}
            defaultOpen
          >
            <MarkTable lines={view.data.differ} />
          </Foldable>
          <Foldable
            storageKey="manageMarkoutChanges"
            title="按 v2 判定会变的"
            summary={`${view.data.verdictChangeCount.alerts + view.data.verdictChangeCount.positions} 个`}
          >
            <MarkTable lines={view.data.verdictChanges} />
          </Foldable>
          <Foldable
            storageKey="manageMarkoutExplained"
            title="差半分以上、网格或时点能解释的"
            summary={`${bucketTotal(view.data, "grid") + bucketTotal(view.data, "timing")} 个`}
          >
            <MarkTable lines={view.data.explained} />
          </Foldable>
          <Foldable
            storageKey="manageMarkoutV2Empty"
            title="v2 没数据的"
            summary={`${bucketTotal(view.data, "v2_empty")} 个`}
          >
            <MarkTable lines={view.data.v2Empty} />
          </Foldable>
          <Foldable
            storageKey="manageMarkoutGap"
            title="本站没取到、v2 有的"
            summary={`${bucketTotal(view.data, "gap_v2_has")} 个`}
          >
            <MarkTable lines={view.data.gapV2Has} />
          </Foldable>
          <Foldable
            storageKey="manageMarkoutRules"
            title="📖 口径（事先定好，不按结果改）"
            summary="范围、取点规矩、保留期、分格、判定、只出报告"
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
