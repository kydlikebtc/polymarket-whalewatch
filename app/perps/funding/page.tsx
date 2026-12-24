"use client";

import Link from "../../Link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PerpsInstrumentView } from "../../../lib/perps/board";
import { PERPS_CATEGORY_LABEL } from "../../../lib/perps/categories";
import type { FundingBoard, FundingRankRow } from "../../../lib/perps/funding";
import { TimePanes, type TimePane } from "../../charts/TimePanes";
import { DASH, toneOf, TONE_COLOR, usdShort } from "../../format";
import { HeatGrid, type HeatGridLine } from "../../heatmap/HeatGrid";
import { Panel, PanelEmpty } from "../../home/Panel";
import { useLang } from "../../i18n";
import { agoText } from "../../markets/marketColumns";
import {
  CaveatChip,
  LoadError,
  PageHead,
  RefreshControl,
  Segmented,
} from "../../ui";
import { buildQueryString, replaceUrlQuery } from "../../urlQuery";
import {
  fundingCell,
  fundingColLabels,
  fundingScale,
  parseFundingWindow,
  readCells,
  sliceFundingGrid,
  sortFundingRows,
  type FundingWindow,
} from "../fundingView";
import {
  fundingAnnualText,
  fundingHistoryEarlier,
  fundingIntervalKey,
  fundingRateText,
  perpsChartModel,
  perpsChartSince,
} from "../perpsView";

// 资金费率看板（Y7，T28，2026-12-17）：哪些永续品种的资金费率极端，以及它这几天怎么变的。三块：
//   ① 当期费率排行，正负各一列（/api/perps/funding，lib/perps/funding.ts readFundingBoard）；
//   ② 品种 × 小时的热力格，最近 7 天（或 48 小时），读本站的小时表 perps_series_1h，本站没读到的小时用上游的
//      资金费率结算记录补（Z2，perps_funding_hour），两边都没有的画斜线格；
//   ③ 选中一个品种的费率曲线（/api/perps/instrument/<slug>?range=7d，和品种页同一个读法）。
// 全部零上游。资金费率提醒（个人规则 perps_funding）在个人页「监控规则」里设，默认关。

const REFRESH_MS = 60_000;

function Rate({ v }: { v: number | null }) {
  if (v == null) return <>{DASH}</>;
  return (
    <span style={{ color: TONE_COLOR[toneOf(v)] }}>{fundingRateText(v)}</span>
  );
}

export default function PerpsFundingPage() {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [board, setBoard] = useState<FundingBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [win, setWin] = useState<FundingWindow>(168);
  const [pick, setPick] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [curve, setCurve] = useState<PerpsInstrumentView | null>(null);
  const [curveError, setCurveError] = useState<string | null>(null);
  const [curveBusy, setCurveBusy] = useState(false);
  const seq = useRef(0);
  const curveSeq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await fetch("/api/perps/funding");
      const j = (await res.json()) as FundingBoard & { error?: string };
      if (!res.ok || j.error) throw new Error(j.error ?? `HTTP ${res.status}`);
      if (mine !== seq.current) return;
      setBoard(j);
      setError(null);
      setUpdatedAt(new Date().toLocaleTimeString(locale, { hour12: false }));
    } catch (e) {
      if (mine !== seq.current) return;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [locale]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [auto, load]);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setWin(parseFundingWindow(q.get("win")));
    const s = q.get("symbol");
    if (s && /^[a-z0-9._-]{1,40}$/.test(s)) setPick(s);
    setHydrated(true);
  }, []);
  useEffect(() => {
    if (!hydrated) return;
    const pairs: [string, string][] = [];
    if (win === 48) pairs.push(["win", "48h"]);
    if (pick) pairs.push(["symbol", pick]);
    replaceUrlQuery(buildQueryString(pairs));
  }, [win, pick, hydrated]);

  const grid = useMemo(() => {
    if (!board) return null;
    const s = sliceFundingGrid(board.hours, board.grid, win);
    return { hours: s.hours, rows: sortFundingRows(s.rows) };
  }, [board, win]);

  // 曲线默认画热力格最上面那一行（这段时间费率最极端的品种）。
  const selected =
    pick && board?.grid.some((r) => r.slug === pick)
      ? pick
      : (grid?.rows.find((r) => r.peak != null)?.slug ?? null);

  const loadCurve = useCallback(async (slug: string) => {
    const mine = ++curveSeq.current;
    setCurveBusy(true);
    try {
      const res = await fetch(
        `/api/perps/instrument/${encodeURIComponent(slug)}?range=7d`,
      );
      const j = (await res.json()) as PerpsInstrumentView & { error?: string };
      if (!res.ok || j.error) throw new Error(j.error ?? `HTTP ${res.status}`);
      if (mine !== curveSeq.current) return;
      setCurve(j);
      setCurveError(null);
    } catch (e) {
      if (mine !== curveSeq.current) return;
      setCurveError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === curveSeq.current) setCurveBusy(false);
    }
  }, []);
  useEffect(() => {
    if (selected) void loadCurve(selected);
  }, [selected, loadCurve, board?.asOf]);

  const when = (sec: number, withTime = true) => {
    const d = new Date(sec * 1000);
    return withTime
      ? d.toLocaleString(locale, {
          month: "numeric",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        })
      : d.toLocaleDateString(locale, { month: "numeric", day: "numeric" });
  };

  const heat = useMemo(() => {
    if (!grid) return null;
    const scale = fundingScale(grid.rows);
    const labels = fundingColLabels(
      grid.hours,
      (ts) => new Date(ts * 1000).getHours(),
      (ts) => when(ts, false),
    );
    const lines: HeatGridLine[] = grid.rows.map((r) => {
      const read = readCells(r.cells);
      return {
        key: r.slug,
        head: (
          <button
            type="button"
            className="hgrid__pick"
            aria-pressed={r.slug === selected}
            onClick={() => setPick(r.slug)}
            title={t("看 {name} 的费率曲线", { name: r.display })}
          >
            {r.display}
          </button>
        ),
        summary: t(
          "{name}：{n} 小时里读到 {read} 小时，绝对值最大的一小时 {peak}",
          {
            name: r.display,
            n: grid.hours.length,
            read,
            peak: fundingRateText(r.peak),
          },
        ),
        strip: {
          cells: r.cells.map((v) => fundingCell(v, scale)),
          titleOf: (i: number) => {
            const v = r.cells[i];
            return `${r.display} · ${when(grid.hours[i])} · ${
              v == null ? t("本站没读到") : fundingRateText(v)
            }`;
          },
        },
        total: fundingRateText(r.peak),
      };
    });
    return { scale, labels, lines };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grid, selected, t, locale]);

  const model = useMemo(
    () =>
      curve
        ? perpsChartModel(
            curve.points,
            "7d",
            curve.updatedAt,
            perpsChartSince(curve),
          )
        : null,
    [curve],
  );
  const curveTicks = useMemo(
    () =>
      model?.periods.flatMap((p, i) =>
        new Date(p.t0 * 1000).getHours() === 0 ? [i] : [],
      ),
    [model],
  );
  const panes = useMemo<TimePane[]>(
    () =>
      model
        ? [
            {
              kind: "diverging",
              h: 150,
              label: t("资金费率（每期）"),
              values: model.funding,
              axis: (v) => `${v.toFixed(3)}%`,
            },
          ]
        : [],
    [model, t],
  );

  const rankTable = (rows: FundingRankRow[], empty: string) =>
    rows.length === 0 ? (
      <PanelEmpty>{empty}</PanelEmpty>
    ) : (
      <table className="cat-table pf-rank__table">
        <thead>
          <tr>
            <th scope="col">{t("品种")}</th>
            <th scope="col" className="is-right">
              {t("每期费率")}
            </th>
            <th scope="col" className="is-right">
              {t("年化")}
            </th>
            <th scope="col" className="is-right">
              {t("未平仓")}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const iv = fundingIntervalKey(r.fundingIntervalSec);
            return (
              <tr key={r.slug}>
                <td>
                  <Link href={`/perps/${encodeURIComponent(r.slug)}`}>
                    {r.display}
                  </Link>
                  <div className="mk-cell__sub">
                    {t(PERPS_CATEGORY_LABEL[r.category])}
                  </div>
                </td>
                <td
                  className="is-right num"
                  title={
                    r.fundingIntervalAssumed
                      ? t("没读到结算间隔，按每小时一期算年化。")
                      : t("结算间隔：{iv}", {
                          iv: t(iv.key, iv.n != null ? { n: iv.n } : undefined),
                        })
                  }
                >
                  <Rate v={r.fundingRate} />
                </td>
                <td className="is-right num">
                  {fundingAnnualText(r.fundingAnnual)}
                  {r.fundingIntervalAssumed ? "*" : ""}
                </td>
                <td className="is-right num">{usdShort(r.oiUsd)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    );

  const nowSec = board?.updatedAt ?? Math.floor(Date.now() / 1000);
  const curveRow = curve?.row;
  return (
    <main className="ds-main ds-main--wide">
      <PageHead
        title={t("资金费率看板")}
        aside={
          <CaveatChip label={t("研究读数 · 不是建议")}>
            <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
              <li>
                {t(
                  "资金费率是永续合约多空双方之间定期互付的费用：费率为正时多头付给空头，为负时空头付给多头。Polymarket 永续每小时结算一期，这里的「每期」就是每小时。",
                )}
              </li>
              <li>
                {t(
                  "排行用上游行情里的当期费率，本站每分钟读一次。热力格和曲线读本站自己记的小时表：每个整点小时记最后一次读到的费率；本站没读到的小时用上游的资金费率结算记录补（第一次见到一个品种时往回补 30 天），两边都没有的画成斜线格，不当成 0。",
                )}
              </li>
              <li>
                {t(
                  "年化是每期费率 × 一年的期数，不算复利，只是换个单位方便比，不是收益承诺。",
                )}
              </li>
              <li>
                {t(
                  "这一页不发告警、不进战绩。资金费率提醒是个人规则，在个人页「监控规则」里设，付费档可用，站点开关默认关。",
                )}
              </li>
            </ul>
          </CaveatChip>
        }
        desc={t(
          "哪些永续品种的资金费率最极端，以及最近 7 天每小时怎么变的。点热力格左边的品种名看它的曲线。",
        )}
        actions={
          <RefreshControl
            updatedAt={updatedAt}
            loading={loading}
            failed={error != null}
            auto={auto}
            onAutoChange={setAuto}
            intervalLabel={t("每 60 秒自动刷新")}
            onRefresh={() => void load()}
          />
        }
      />

      {error ? (
        <LoadError
          error={error}
          staleAt={board ? updatedAt : null}
          autoRetry={auto}
          onRetry={() => void load()}
        />
      ) : null}
      {!board && !error ? <div className="ds-empty">{t("加载中…")}</div> : null}

      {board && board.asOf == null ? (
        <div className="ds-empty">
          {t(
            "还没有永续行情。引擎的永续采集循环启动后大约 1 分钟出第一轮，之后每分钟一轮。",
          )}
        </div>
      ) : null}

      {board && board.asOf != null && grid && heat ? (
        <>
          {board.stale ? (
            <div
              className="ds-callout ds-callout--warn"
              style={{ marginBottom: "var(--s-4)" }}
            >
              {t(
                "永续行情停在 {ago}，表里是那一刻的数。采集恢复之后这里会自己接上。",
                { ago: agoText(board.asOf, nowSec, t) },
              )}
            </div>
          ) : null}

          <div className="pf-rank">
            <Panel
              title={t("正费率最高")}
              note={t("多头付给空头。前 {n} 个。", {
                n: board.positive.length,
              })}
            >
              {rankTable(board.positive, t("现在没有正费率的品种。"))}
            </Panel>
            <Panel
              title={t("负费率最深")}
              note={t("空头付给多头。前 {n} 个。", {
                n: board.negative.length,
              })}
            >
              {rankTable(board.negative, t("现在没有负费率的品种。"))}
            </Panel>
          </div>

          <Panel
            title={t("每小时费率热力")}
            className="pf-heat"
            tools={
              <Segmented<FundingWindow>
                ariaLabel={t("时间窗")}
                options={[
                  { value: 168, label: t("近 7 天") },
                  { value: 48, label: t("近 48 小时") },
                ]}
                value={win}
                onChange={setWin}
              />
            }
            note={
              <>
                <div>
                  <span
                    className="hgrid__swatch"
                    data-cover="full"
                    data-tone="up"
                    style={{ ["--ink" as string]: "64%" }}
                  />{" "}
                  {t("正（多付空）")}{" "}
                  <span
                    className="hgrid__swatch"
                    data-cover="full"
                    data-tone="down"
                    style={{ ["--ink" as string]: "64%" }}
                  />{" "}
                  {t("负（空付多）")}{" "}
                  <span className="hgrid__swatch" data-cover="none" />{" "}
                  {t("本站没读到")}
                  {" · "}
                  {t("颜色越深绝对值越大，到 {cap} 最深。", {
                    cap: fundingRateText(heat.scale).replace(/^\+/, "±"),
                  })}
                </div>
                <div>
                  {board.recordedSince != null
                    ? fundingHistoryEarlier(
                        board.recordedSince,
                        board.historySince,
                      )
                      ? t(
                          "本站记录始于 {time}；更早的格子用上游的资金费率结算记录补（往回最多 30 天），两边都没有的是斜线格。右边一列是这段时间绝对值最大的一小时。",
                          { time: when(board.recordedSince) },
                        )
                      : t(
                          "本站记录始于 {time}，更早的小时是斜线格。右边一列是这段时间绝对值最大的一小时。",
                          { time: when(board.recordedSince) },
                        )
                    : board.historySince != null
                      ? t(
                          "本站还没有整点小时的读数；格子是上游的资金费率结算记录（往回最多 30 天）。",
                        )
                      : t("本站还没有整点小时的读数。")}
                </div>
              </>
            }
          >
            {grid.rows.length === 0 ? (
              <PanelEmpty>{t("还没有品种。")}</PanelEmpty>
            ) : (
              <HeatGrid
                cols={grid.hours.length}
                labels={heat.labels}
                lines={heat.lines}
                corner={t("品种")}
                totalHead={t("最极端")}
                ariaLabel={t("各品种每小时资金费率，{n} 小时", {
                  n: grid.hours.length,
                })}
                className="hgrid--funding"
              />
            )}
          </Panel>

          <Panel
            title={
              curveRow
                ? t("{name} 的费率曲线", { name: curveRow.display })
                : t("费率曲线")
            }
            busy={curveBusy}
            tools={
              curveRow ? (
                <Link href={`/perps/${encodeURIComponent(curveRow.slug)}`}>
                  {t("品种页")} →
                </Link>
              ) : undefined
            }
            note={
              curve?.recordedSince != null
                ? fundingHistoryEarlier(
                    curve.recordedSince,
                    curve.fundingHistorySince,
                  )
                  ? t(
                      "近 7 天，每小时一段。本站从 {time} 开始记这个品种，更早的资金费率是上游的结算记录。",
                      { time: when(curve.recordedSince) },
                    )
                  : t("近 7 天，每小时一段。本站从 {time} 开始记这个品种。", {
                      time: when(curve.recordedSince),
                    })
                : curve?.fundingHistorySince != null
                  ? t(
                      "近 7 天，每小时一段。资金费率是上游的结算记录，本站还没记满一个整点小时。",
                    )
                  : undefined
            }
          >
            {curveError ? (
              <LoadError
                error={curveError}
                onRetry={() => selected && void loadCurve(selected)}
              />
            ) : selected == null ? (
              <PanelEmpty>
                {t("还没有费率读数：采集满一个整点小时后出第一段。")}
              </PanelEmpty>
            ) : model == null ? (
              <PanelEmpty>
                {curve
                  ? t(
                      "本站还没有这个品种的小时读数：采集满一个整点小时后出第一段。",
                    )
                  : t("加载中…")}
              </PanelEmpty>
            ) : (
              <TimePanes
                from={model.from}
                to={model.to}
                slots={model.slots}
                panes={panes}
                padL={70}
                ariaLabel={t(
                  "{name} 近 7 天每小时的资金费率，{n} 段里读到 {read} 段。用左右方向键逐段查看。",
                  {
                    name: curveRow?.display ?? "",
                    n: model.periods.length,
                    read: model.periods.filter((p) => p.fundingRate != null)
                      .length,
                  },
                )}
                tickSteps={[24, 48, 72, 168]}
                ticks={curveTicks}
                tickLabel={(i) => when(model.periods[i].t0, false)}
                tip={(i) => {
                  const p = model.periods[i];
                  return (
                    <>
                      <div className="lag-tip__value">{when(p.t0)}</div>
                      {p.fundingRate == null ? (
                        <div className="ds-hint">{t("这一段本站没读到")}</div>
                      ) : (
                        <div>
                          {t("资金费率 {v}", {
                            v: fundingRateText(p.fundingRate),
                          })}
                        </div>
                      )}
                    </>
                  );
                }}
              />
            )}
          </Panel>

          <div className="note-strip">
            <div>
              {t(
                "资金费率提醒：费率绝对值超过门槛（默认每小时 {pct}%）时通知你，同一品种 6 小时内只通知一次。在个人页「监控规则」里设。",
                { pct: board.thresholdPct },
              )}{" "}
              <Link href="/me?tab=monitoring">{t("去设置")} →</Link>
            </div>
            <div>
              {t("行情 {ago}。", { ago: agoText(board.asOf, nowSec, t) })}
            </div>
          </div>
        </>
      ) : null}
    </main>
  );
}
