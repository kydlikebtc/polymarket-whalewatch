"use client";

import { useMemo } from "react";
import type { AccumTimelinePoint } from "../../lib/accumAlerts";
import { ChartLegend, type LegendItem } from "../charts/ChartLegend";
import { ScatterChart, type ScatterAxis } from "../charts/ScatterChart";
import type { ScatterPoint } from "../charts/scatterGeometry";
import { count, usdShort } from "../format";
import { Panel } from "../home/Panel";
import { useLang } from "../i18n";
import {
  accumAxis,
  ACCUM_SIZE_REF_USD,
  accumStatusColor,
  ACCUM_STATUS_ORDER,
  dayTicks,
} from "./accumTimelineView";

// 拆单累计页「引擎推过的过档」上面的气泡时间轴(图表化 V27,2026-11-14):近 7 天引擎记下的每
// 一条过档一个泡泡,横轴是记下的时刻,纵轴是那一刻的留存成本(对数,四道横线就是四档),面积
// 和留存成本成正比;颜色是这个钱包在本站的身份(白名单、池内、候选、都不是)。数在
// /api/accumulation/pushes 的 timeline(lib/accumAlerts.ts readAccumTimeline),和下面的表
// 同一份记录,表只列最新 50 条。研究读数,不是信号。

const shortWallet = (w: string): string =>
  w.length > 12 ? `${w.slice(0, 6)}…${w.slice(-4)}` : w;

const STATUS_NAME: Record<string, string> = {
  whitelist: "白名单",
  pool: "池内",
  candidate: "候选",
  none: "都不是",
};

export function AccumTimeline({
  points,
  nowSec,
  days,
  truncated,
}: {
  points: readonly AccumTimelinePoint[];
  nowSec: number;
  days: number;
  truncated: boolean;
}) {
  const { t, lang, localPath } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const from = nowSec - days * 86_400;
  const maxExposure = points.reduce((m, p) => Math.max(m, p.exposureUsd), 0);
  const yAxis = accumAxis(maxExposure);
  const biggest = points.reduce(
    (b, p, i) => (b < 0 || p.exposureUsd > points[b].exposureUsd ? i : b),
    -1,
  );

  const scatter = useMemo<ScatterPoint[]>(
    () =>
      points.map((p, i): ScatterPoint => {
        const s: ScatterPoint = {
          x: p.createdAt,
          y: p.exposureUsd,
          size: p.exposureUsd,
          color: accumStatusColor(p.walletStatus),
        };
        if (i === biggest) {
          s.label = usdShort(p.exposureUsd);
          s.labelSide =
            (p.createdAt - from) / Math.max(1, nowSec - from) > 0.6 ? "l" : "r";
        }
        return s;
      }),
    [points, biggest, from, nowSec],
  );

  const counts = new Map<string, number>();
  for (const p of points) {
    counts.set(p.walletStatus, (counts.get(p.walletStatus) ?? 0) + 1);
  }
  const legend: LegendItem[] = ACCUM_STATUS_ORDER.filter((s) =>
    counts.has(s),
  ).map((s) => ({
    label: (
      <>
        {t(STATUS_NAME[s])} <b>{count(counts.get(s) ?? 0)}</b>
      </>
    ),
    color: accumStatusColor(s),
    shape: "dot",
  }));

  const day = (sec: number) =>
    new Date(sec * 1000).toLocaleDateString(locale, {
      month: "numeric",
      day: "numeric",
      timeZone: "UTC",
    });
  const stamp = (sec: number) =>
    new Date(sec * 1000).toLocaleString(locale, {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "UTC",
    });

  const x: ScatterAxis = {
    kind: "time",
    min: from,
    max: nowSec,
    ticks: dayTicks(from, nowSec),
    fmt: day,
  };
  const y: ScatterAxis = {
    kind: "log",
    min: yAxis.min,
    max: yAxis.max,
    ticks: yAxis.ticks,
    fmt: usdShort,
    title: t("留存成本（对数）"),
  };

  const caveat = (
    <>
      <p>
        {t(
          "一个泡泡是引擎记下的一条过档：横轴是记下的时刻（日期按 UTC），纵轴是那一刻的留存成本，按对数画；$25K、$50K、$100K、$250K 四道横线就是四档，泡泡落在哪两道线之间就是过了哪一档。面积和留存成本成正比，刻度固定，{ref} 画最大。",
          { ref: usdShort(ACCUM_SIZE_REF_USD) },
        )}
      </p>
      <p>
        {t(
          "颜色是记下那一刻这个钱包在本站的身份：白名单、池内（不在白名单）、发现页的候选，都不是的画灰。同一个钱包、市场、结果升档会再记一条，所以一串往上走的泡泡常常是同一个人在加。",
        )}
      </p>
      <p>
        {t(
          "和下面的表是同一份记录：表只列最新 50 条，这里画近 {d} 天的全部。悬停、点按或用方向键看一条；点一下泡泡（手机上点两下）在新标签页打开市场卡。研究读数，不是信号，不进战绩。",
          { d: days },
        )}
      </p>
    </>
  );

  return (
    <Panel
      actions
      title={t("过档时间轴")}
      className="accum-timeline"
      caveat={caveat}
      tools={
        <span className="scan-bubbles__scope">
          {t("近 {d} 天 {n} 条", { d: days, n: count(points.length) })}
        </span>
      }
      note={
        truncated ? (
          <div>
            {t("太多了：只画了最新的 {n} 条，更早的没画。", {
              n: count(points.length),
            })}
          </div>
        ) : undefined
      }
    >
      <ChartLegend
        items={legend}
        note={t("面积和留存成本成正比 · 点泡泡打开市场卡")}
      />
      <ScatterChart
        points={scatter}
        x={x}
        y={y}
        height={240}
        heightNarrow={190}
        sizeRef={ACCUM_SIZE_REF_USD}
        ariaLabel={t(
          "过档时间轴：近 {d} 天 {n} 条，横轴是记下的时刻，纵轴是留存成本（对数），面积和留存成本成正比。用左右方向键逐条查看，回车在新标签页打开市场卡。",
          { d: days, n: count(points.length) },
        )}
        tip={(i) => {
          const p = points[i];
          if (!p) return null;
          return (
            <>
              <div className="lag-tip__value">
                {stamp(p.createdAt)} UTC ·{" "}
                {t("过 {tier} 档", {
                  tier: usdShort(p.tierUsd),
                })}
              </div>
              <div className="scan-bubbles__market">
                {p.title || p.conditionId}
                {p.outcome ? ` · ${p.outcome}` : ""}
              </div>
              <div className="tp-tip__row">
                {t("留存成本")}
                <b>${Math.round(p.exposureUsd).toLocaleString("en-US")}</b>
              </div>
              <div className="tp-tip__row">
                {t("买入笔数")}
                <b>{p.buyCount}</b>
              </div>
              <div className="tp-tip__row">
                {t("钱包")}
                <b>
                  {shortWallet(p.wallet)} · {t(STATUS_NAME[p.walletStatus])}
                </b>
              </div>
            </>
          );
        }}
        onOpen={(i) => {
          const cid = points[i]?.conditionId;
          if (cid) {
            window.open(
              localPath(`/market/${cid}`),
              "_blank",
              "noopener,noreferrer",
            );
          }
        }}
      />
    </Panel>
  );
}
