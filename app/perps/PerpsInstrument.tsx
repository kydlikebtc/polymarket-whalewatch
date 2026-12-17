"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  PERPS_TOP_POSITIONS,
  type PerpsInstrumentView,
  type PerpsPositionRow,
  type PerpsRange,
} from "../../lib/perps/board";
import { PERPS_CATEGORY_LABEL } from "../../lib/perps/categories";
import { TimePanes, type TimePane } from "../charts/TimePanes";
import { lastPointIn } from "../charts/timePanesGeometry";
import {
  count,
  DASH,
  pctChange,
  signedUsdShort,
  timesText,
  toneOf,
  TONE_COLOR,
  usdShort,
} from "../format";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { agoText, Dash, num } from "../markets/marketColumns";
import { DataTable, type DataColumn } from "../table/DataTable";
import type { SortState } from "../table/tableModel";
import {
  CaveatChip,
  LoadError,
  PageHead,
  Segmented,
  StatCard,
  Tag,
} from "../ui";
import { buildQueryString, replaceUrlQuery } from "../urlQuery";
import {
  fundingAnnualText,
  fundingRateText,
  perpsChartModel,
  perpsPriceText,
} from "./perpsView";

// 永续品种页（Y6，T27）：一个品种的读数、价格 / 未平仓 / 资金费率三格历史曲线（本站的小时表）和
// 最近一轮大户仓位前 20。第一屏由服务端读好传进来（./[symbol]/page.tsx），换时间范围时拉
// /api/perps/instrument/<symbol>?range=。清算地图是 T31 加的。

const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const DEFAULT_SORT: SortState = { key: "notional", dir: "desc" };

function Change({ v }: { v: number | null }) {
  if (v == null) return <Dash />;
  return <span style={{ color: TONE_COLOR[toneOf(v)] }}>{pctChange(v)}</span>;
}

export function PerpsInstrumentPage({
  initial,
}: {
  initial: PerpsInstrumentView;
}) {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [view, setView] = useState(initial);
  const [range, setRange] = useState<PerpsRange>(initial.range);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT);
  const seq = useRef(0);
  const r = view.row;

  const load = useCallback(
    async (next: PerpsRange) => {
      const mine = ++seq.current;
      setBusy(true);
      try {
        const res = await fetch(
          `/api/perps/instrument/${encodeURIComponent(r.slug)}?range=${next}`,
        );
        const j = (await res.json()) as PerpsInstrumentView & {
          error?: string;
        };
        if (!res.ok || j.error)
          throw new Error(j.error ?? `HTTP ${res.status}`);
        if (mine !== seq.current) return;
        setView(j);
        setError(null);
      } catch (e) {
        if (mine !== seq.current) return;
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (mine === seq.current) setBusy(false);
      }
    },
    [r.slug],
  );

  const pickRange = (next: PerpsRange) => {
    setRange(next);
    replaceUrlQuery(buildQueryString(next === "7d" ? [] : [["range", next]]));
    void load(next);
  };

  const nowSec = view.updatedAt;
  const model = useMemo(
    () => perpsChartModel(view.points, view.range, nowSec, view.recordedSince),
    [view, nowSec],
  );

  const when = (sec: number, unit: "hour" | "day") => {
    const d = new Date(sec * 1000);
    return unit === "day"
      ? d.toLocaleDateString(locale, { month: "numeric", day: "numeric" })
      : d.toLocaleString(locale, {
          month: "numeric",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        });
  };

  // 按小时画时只在本地 0 点所在的那一小时写日期（和资金流向页一样），不然一天里会写好几个同样的日期。
  const hourTicks = useMemo(
    () =>
      model?.unit === "hour"
        ? model.periods.flatMap((p, i) =>
            new Date(p.t0 * 1000).getHours() === 0 ? [i] : [],
          )
        : undefined,
    [model],
  );

  const panes = useMemo<TimePane[]>(() => {
    if (!model) return [];
    return [
      {
        kind: "line",
        h: 140,
        label: t("标记价（每段收盘）"),
        series: [{ points: model.price }],
        axis: (v) => perpsPriceText(v),
      },
      {
        kind: "line",
        h: 90,
        label: t("未平仓（美元）"),
        series: [{ points: model.oi, fill: true, opacity: 0.75 }],
        axis: (v) => usdShort(v),
      },
      {
        kind: "diverging",
        h: 70,
        label: t("资金费率（每期）"),
        values: model.funding,
        axis: (v) => `${v.toFixed(3)}%`,
      },
    ];
  }, [model, t]);

  const columns = useMemo<DataColumn<PerpsPositionRow>[]>(
    () => [
      {
        key: "account",
        label: t("账户"),
        locked: true,
        card: "head",
        firstDir: "asc",
        sortValue: (p) => p.account,
        render: (p) => (
          <span className="cell-stack cell-stack--start" title={p.account}>
            <span className="mono">{shortAddr(p.account)}</span>
            {p.rank != null ? (
              <span className="cell-sub">
                {t("上游榜第 {n}", { n: p.rank })}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        key: "side",
        label: t("方向"),
        firstDir: "asc",
        sortValue: (p) => p.side,
        render: (p) =>
          p.side == null ? (
            <Dash />
          ) : (
            <Tag variant={p.side === "long" ? "up" : "down"}>
              {p.side === "long" ? t("多头") : t("空头")}
            </Tag>
          ),
      },
      {
        key: "notional",
        label: t("名义价值"),
        tip: t("仓位合约数 × 标记价，美元。"),
        align: "right",
        sortValue: (p) => p.notional,
        bar: { kind: "amount", value: (p) => p.notional },
        render: (p) => num(usdShort(p.notional)),
      },
      {
        key: "entry",
        label: t("开仓均价"),
        align: "right",
        sortValue: (p) => p.entryPrice,
        render: (p) => num(perpsPriceText(p.entryPrice)),
      },
      {
        key: "pnl",
        label: t("未实现盈亏"),
        align: "right",
        sortValue: (p) => p.unrealizedPnl,
        render: (p) =>
          p.unrealizedPnl == null ? (
            <Dash />
          ) : (
            <span style={{ color: TONE_COLOR[toneOf(p.unrealizedPnl)] }}>
              {signedUsdShort(p.unrealizedPnl)}
            </span>
          ),
      },
      {
        key: "lev",
        label: t("杠杆"),
        tip: t("上游大户仓位榜给的杠杆；没给是「—」。"),
        align: "right",
        minor: true,
        sortValue: (p) => p.leverage,
        render: (p) => num(timesText(p.leverage)),
      },
    ],
    [t],
  );

  const whaleTotal =
    r.whaleLongUsd != null && r.whaleShortUsd != null
      ? r.whaleLongUsd + r.whaleShortUsd
      : null;

  return (
    <main className="ds-main">
      <PageHead
        crumb={<Link href="/perps">{t("永续总表")}</Link>}
        title={r.display}
        aside={
          <CaveatChip label={t("研究读数 · 不是建议")}>
            <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
              <li>
                {t(
                  "曲线是本站自己记下的小时读数：每小时最后一分钟的标记价、未平仓和资金费率。本站没读到的小时断开，不是 0。",
                )}
              </li>
              <li>
                {t(
                  "大户仓位来自上游的大户仓位榜，本站每 5 分钟读一轮；这里列最近一轮名义价值最大的 {n} 个。",
                  { n: PERPS_TOP_POSITIONS },
                )}
              </li>
              <li>
                {t(
                  "这一页不发告警、不进战绩，永续数据也不进数据接口和 CSV 导出。",
                )}
              </li>
            </ul>
          </CaveatChip>
        }
        desc={
          <>
            {t(PERPS_CATEGORY_LABEL[r.category])}
            {r.baseAsset ? ` · ${r.baseAsset}` : ""}
            {r.maxLeverage != null
              ? ` · ${t("最高 {n} 倍", { n: r.maxLeverage })}`
              : ""}{" "}
            {r.closeOnly ? <Tag variant="warn">{t("只能平仓")}</Tag> : null}
          </>
        }
      />

      {error ? (
        <LoadError error={error} onRetry={() => void load(range)} />
      ) : null}

      <section className="kpi kpi--four" style={{ marginBottom: "var(--s-5)" }}>
        <StatCard label={t("标记价")}>
          <div className="kpi-value">{perpsPriceText(r.markPrice)}</div>
          <div className="kpi-sub">
            {t("1h {a} · 24h {b}", {
              a: pctChange(r.change1h),
              b: pctChange(r.change24h),
            })}
          </div>
        </StatCard>
        <StatCard label={t("未平仓")}>
          <div className="kpi-value">{usdShort(r.oiUsd)}</div>
          <div className="kpi-sub">
            {t("24h {v}", { v: pctChange(r.oiChange24h) })}
          </div>
        </StatCard>
        <StatCard label={t("资金费率")}>
          <div
            className="kpi-value"
            style={{ color: TONE_COLOR[toneOf(r.fundingRate)] }}
          >
            {fundingRateText(r.fundingRate)}
          </div>
          <div className="kpi-sub">
            {t("年化 {v}", { v: fundingAnnualText(r.fundingAnnual) })}
            {r.fundingIntervalAssumed ? "*" : ""}
          </div>
        </StatCard>
        <StatCard label={t("大户多空")}>
          <div className="kpi-value">
            {whaleTotal == null
              ? DASH
              : `${usdShort(r.whaleLongUsd)} / ${usdShort(r.whaleShortUsd)}`}
          </div>
          <div className="kpi-sub">
            {r.longCount != null || r.shortCount != null
              ? t("持多 {l} 人 · 持空 {s} 人", {
                  l: count(r.longCount),
                  s: count(r.shortCount),
                })
              : t("多 / 空")}
          </div>
        </StatCard>
      </section>

      <Panel
        title={t("历史曲线")}
        busy={busy}
        tools={
          <Segmented<PerpsRange>
            ariaLabel={t("时间范围")}
            options={[
              { value: "7d", label: t("近 7 天") },
              { value: "30d", label: t("近 30 天") },
              { value: "all", label: t("全部") },
            ]}
            value={range}
            onChange={pickRange}
          />
        }
        note={
          view.recordedSince != null
            ? t("本站从 {time} 开始记这个品种。", {
                time: when(view.recordedSince, "hour"),
              })
            : undefined
        }
      >
        {model == null ? (
          <PanelEmpty>
            {t("本站还没有这个品种的小时读数：采集满一个整点小时后出第一段。")}
          </PanelEmpty>
        ) : (
          <TimePanes
            from={model.from}
            to={model.to}
            slots={model.slots}
            panes={panes}
            padL={70}
            ariaLabel={t(
              "{name} 的标记价、未平仓和资金费率，{n} 段里读到 {read} 段。用左右方向键逐段查看。",
              { name: r.display, n: model.periods.length, read: model.read },
            )}
            tickSteps={
              model.unit === "hour" ? [24, 48, 72, 168] : [7, 14, 30, 60]
            }
            ticks={hourTicks}
            tickLabel={(i) => when(model.periods[i].t0, "day")}
            tip={(i) => {
              const p = model.periods[i];
              const price = lastPointIn(model.price, p.t0, p.t1);
              return (
                <>
                  <div className="lag-tip__value">{when(p.t0, model.unit)}</div>
                  {p.markClose == null &&
                  p.oiUsd == null &&
                  p.fundingRate == null ? (
                    <div className="ds-hint">{t("这一段本站没读到")}</div>
                  ) : (
                    <>
                      <div>
                        {t("标记价 {v}", {
                          v: perpsPriceText(price?.v ?? p.markClose),
                        })}
                      </div>
                      <div>{t("未平仓 {v}", { v: usdShort(p.oiUsd) })}</div>
                      <div>
                        {t("资金费率 {v}", {
                          v: fundingRateText(p.fundingRate),
                        })}
                      </div>
                    </>
                  )}
                </>
              );
            }}
          />
        )}
      </Panel>

      <h2 className="perps-h2">
        {t("大户仓位前 {n}", { n: PERPS_TOP_POSITIONS })}
      </h2>
      <DataTable<PerpsPositionRow>
        id="perps-positions"
        ariaLabel={t("大户仓位前 {n}", { n: PERPS_TOP_POSITIONS })}
        columns={columns}
        rows={view.positions}
        rowKey={(p) => `${p.account}|${p.side}`}
        sort={sort}
        onSort={setSort}
        exportable={false}
        empty={
          <div className="ds-empty">
            {view.positionsRound == null
              ? t("还没读过大户仓位：采集循环每 5 分钟读一轮。")
              : t("最近一轮没有读到这个品种的大户仓位。")}
          </div>
        }
        footer={
          view.positionsRound != null ? (
            <div className="note-strip">
              {t("大户仓位读于 {ago}。", {
                ago: agoText(view.positionsRound, nowSec, t),
              })}
            </div>
          ) : undefined
        }
      />
      <div className="note-strip">
        <div>
          {t(
            "「—」是没有读数，不是 0。带 * 的年化是没读到结算间隔、按每小时一期算的。",
          )}
        </div>
      </div>
    </main>
  );
}
