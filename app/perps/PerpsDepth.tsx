"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { PerpsDepthView } from "../../lib/perps/depth";
import { TimePanes, type TimePane } from "../charts/TimePanes";
import { pctChange, usdShort } from "../format";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { agoText } from "../markets/marketColumns";
import { LoadError, Segmented } from "../ui";
import {
  bpsAxis,
  bpsText,
  DEPTH_DEFAULT_BAND,
  DEPTH_FULL_SAMPLES,
  depthBars,
  depthModel,
  depthSummary,
  hasBook,
  spreadLine,
  type DepthChartBand,
} from "./depthView";
import { perpsPriceText } from "./perpsView";

// 品种页「盘口深度（近 7 天）」（Z8）：打开品种页时拉一次 /api/perps/depth/<品种>（按需读上游 info/book-depth，
// 每个品种缓存 30 分钟，全站每分钟最多 6 次）。上面一格是离中间价 ±5 / 20 / 100 bp 以内的买盘挂单（往上，绿）
// 和卖盘挂单（往下，红），下面一格是买一卖一价差（bp），都是上游每小时的平均。拿不到额度或者上游在限流时写
// 「稍后再试」和一颗「重试」，不自动重试（全站额度很小，别让开着的页面一起去抢）。

type Loaded =
  | { kind: "loading" }
  | { kind: "view"; view: PerpsDepthView }
  | { kind: "error"; error: string };

export function PerpsDepth({
  slug,
  display,
}: {
  slug: string;
  display: string;
}) {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [band, setBand] = useState<DepthChartBand>(DEPTH_DEFAULT_BAND);
  const [state, setState] = useState<Loaded>({ kind: "loading" });
  const [busy, setBusy] = useState(true);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setBusy(true);
    try {
      const res = await fetch(`/api/perps/depth/${encodeURIComponent(slug)}`, {
        cache: "no-store",
      });
      const j = (await res.json()) as PerpsDepthView & { error?: string };
      if (mine !== seq.current) return;
      // 429 的正文照样是一份读数（unavailable = budget / backoff），按读数画。
      if ((!res.ok && res.status !== 429) || j.instrumentId == null)
        throw new Error(j.error ?? `HTTP ${res.status}`);
      setState({ kind: "view", view: j });
    } catch (e) {
      if (mine !== seq.current) return;
      setState({
        kind: "error",
        error: e instanceof Error ? e.message : String(e),
      });
    } finally {
      if (mine === seq.current) setBusy(false);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  const view = state.kind === "view" ? state.view : null;
  const model = useMemo(
    () =>
      view?.points
        ? depthModel({
            from: view.from,
            to: view.to,
            updatedAt: view.updatedAt,
            points: view.points,
          })
        : null,
    [view],
  );
  const summary = useMemo(
    () => (model ? depthSummary(model, band) : null),
    [model, band],
  );

  const hourText = (sec: number) =>
    new Date(sec * 1000).toLocaleString(locale, {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  const dayText = (sec: number) =>
    new Date(sec * 1000).toLocaleDateString(locale, {
      month: "numeric",
      day: "numeric",
    });

  // 只在本地 0 点所在的那一小时写日期（和历史曲线一样）。
  const ticks = useMemo(
    () =>
      model?.hours.flatMap((h, i) =>
        new Date(h.t0 * 1000).getHours() === 0 ? [i] : [],
      ),
    [model],
  );

  const panes = useMemo<TimePane[]>(() => {
    if (!model) return [];
    const bars = depthBars(model, band);
    return [
      {
        kind: "updown",
        h: 150,
        hNarrow: 120,
        label: t("±{band} bp 以内的挂单：买盘往上 · 卖盘往下", {
          band,
        }),
        axis: (v) => usdShort(Math.abs(v)),
        up: bars.up,
        down: bars.down,
      },
      {
        kind: "line",
        h: 70,
        hNarrow: 56,
        label: t("买一卖一价差（bp）"),
        axis: bpsAxis,
        series: [{ points: spreadLine(model), opacity: 0.75 }],
      },
    ];
  }, [model, band, t]);

  const bandPicker = (
    <Segmented<DepthChartBand>
      ariaLabel={t("离中间价多远以内")}
      options={[
        { value: "5", label: "±5 bp" },
        { value: "20", label: "±20 bp" },
        { value: "100", label: "±100 bp" },
      ]}
      value={band}
      onChange={setBand}
    />
  );

  const retryButton = (
    <button type="button" className="ds-btn" onClick={() => void load()}>
      {t("重试")}
    </button>
  );

  let body: ReactNode;
  if (state.kind === "loading") {
    body = <PanelEmpty>{t("正在读上游的盘口深度…")}</PanelEmpty>;
  } else if (state.kind === "error") {
    body = <LoadError error={state.error} onRetry={() => void load()} />;
  } else if (view!.unavailable === "not_open") {
    body = <PanelEmpty>{t("还没开盘，没有盘口深度。")}</PanelEmpty>;
  } else if (
    view!.unavailable === "budget" ||
    view!.unavailable === "backoff"
  ) {
    body = (
      <PanelEmpty>
        <span
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: "var(--s-3)",
          }}
        >
          {view!.unavailable === "budget"
            ? t(
                "全站这一分钟读上游盘口深度的次数用完了，稍后再试（约 {n} 秒后）。",
                {
                  n: view!.retryAfterSec ?? 60,
                },
              )
            : t("上游在限流，稍后再试（约 {n} 秒后）。", {
                n: view!.retryAfterSec ?? 60,
              })}
          {retryButton}
        </span>
      </PanelEmpty>
    );
  } else if (view!.unavailable === "upstream") {
    body = (
      <LoadError
        error={view!.error ?? "upstream"}
        onRetry={() => void load()}
      />
    );
  } else if (!model || model.read === 0) {
    body = (
      <PanelEmpty>{t("上游近 7 天没有这个品种的盘口深度记录。")}</PanelEmpty>
    );
  } else {
    body = (
      <>
        {summary ? (
          <div className="lag-summary">
            <span>
              {t("最近整点（{time}）", { time: hourText(summary.at) })}{" "}
              <b>
                {t("买盘 {bid} · 卖盘 {ask} · 价差 {spread} bp", {
                  bid: usdShort(summary.bid),
                  ask: usdShort(summary.ask),
                  spread: bpsText(summary.spreadBps),
                })}
              </b>
              {summary.vsMedian != null ? (
                <>
                  {" · "}
                  {t("两边合计 {total}，较这 {n} 个小时的中位数 {pct}", {
                    total: usdShort(summary.bid + summary.ask),
                    n: summary.hours,
                    pct: pctChange(summary.vsMedian),
                  })}
                </>
              ) : null}
            </span>
          </div>
        ) : null}
        <TimePanes
          from={model.from}
          to={model.to}
          slots={model.slots}
          panes={panes}
          padL={62}
          ariaLabel={t(
            "{name} 近 7 天每小时的盘口深度（离中间价 ±{band} bp 以内的买盘和卖盘）和价差，{n} 个小时里有 {read} 个有读数。用左右方向键逐小时查看。",
            {
              name: display,
              band,
              n: model.hours.length,
              read: model.read,
            },
          )}
          tickSteps={[24, 48]}
          ticks={ticks}
          tickLabel={(i) => dayText(model.hours[i].t0)}
          tip={(i) => {
            const h = model.hours[i];
            const p = h.point;
            return (
              <>
                <div className="lag-tip__value">
                  {hourText(h.t0)}
                  {h.open ? ` ${t("（还没走完）")}` : ""}
                </div>
                {!hasBook(p) ? (
                  <div className="ds-hint">
                    {h.before
                      ? t("上游这时候还没有这个品种的盘口记录")
                      : h.open
                        ? t("这一小时上游还没给读数")
                        : t("上游这一小时没有两边都有挂单的读数")}
                  </div>
                ) : (
                  <>
                    <div>{t("买盘 {v}", { v: usdShort(p!.bid?.[band]) })}</div>
                    <div>{t("卖盘 {v}", { v: usdShort(p!.ask?.[band]) })}</div>
                    <div>{t("价差 {v} bp", { v: bpsText(p!.spreadBps) })}</div>
                    <div>{t("中间价 {v}", { v: perpsPriceText(p!.mid) })}</div>
                    {p!.samples != null && p!.samples < DEPTH_FULL_SAMPLES ? (
                      <div className="ds-hint">
                        {t("这一小时拍了 {n} / {full} 次盘口", {
                          n: p!.samples,
                          full: DEPTH_FULL_SAMPLES,
                        })}
                      </div>
                    ) : null}
                  </>
                )}
              </>
            );
          }}
        />
      </>
    );
  }

  const noteLines =
    view && model && model.read > 0
      ? [
          t(
            "上游每 30 秒拍一次盘口，这里是每小时的平均：离中间价 ±{band} bp 以内的买盘挂单（往上）和卖盘挂单（往下），美元；下面一格是买一卖一价差。画浅的是正在走的这一小时，灰底是上游没有两边挂单读数的小时。",
            { band },
          ),
          model.firstAt != null && model.firstAt > model.from
            ? t("上游从 {time} 起才有这个品种的盘口记录。", {
                time: hourText(model.firstAt),
              })
            : null,
          view.readAt != null
            ? t("读于 {ago}；每个品种 30 分钟向上游读一次。", {
                ago: agoText(
                  view.readAt,
                  Math.max(view.readAt, view.updatedAt),
                  t,
                ),
              })
            : null,
        ].filter((s): s is string => s != null)
      : null;

  return (
    <Panel
      title={t("盘口深度（近 7 天）")}
      busy={busy && state.kind !== "loading"}
      tools={bandPicker}
      note={
        noteLines ? (
          <>
            {noteLines.map((s) => (
              <div key={s}>{s}</div>
            ))}
          </>
        ) : undefined
      }
    >
      {body}
    </Panel>
  );
}
