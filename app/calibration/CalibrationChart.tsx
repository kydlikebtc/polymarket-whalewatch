"use client";

import { useMemo } from "react";
import type { CalibrationBand } from "../../lib/calibration";
import { ChartLegend, type LegendItem } from "../charts/ChartLegend";
import { ScatterChart, type ScatterAxis } from "../charts/ScatterChart";
import type { ScatterPoint } from "../charts/scatterGeometry";
import { count } from "../format";
import { Panel } from "../home/Panel";
import { useLang } from "../i18n";
import {
  calibrationPoints,
  calibrationVerdict,
  gapText,
  pct,
} from "./calibrationView";

// /calibration 的校准曲线(图表化 V29,2026-11-14):下面那张表换成图。一个赔率带一个点,
// 横轴是带里的隐含均值,纵轴是实际发生率,虚线是 y = x(价格 = 实际发生率,完全校准),须线是
// 按市场聚簇的 95% 区间,面积是观察数;隐含均值落在区间外的(表里的「显著」)描一道琥珀圈,
// 旁边写带名。点只有一种(一个系列,用第一个系列色),琥珀圈是提醒,不是涨跌。右边列出显著的
// 带,窄屏排到图下面。分组跟着页上的「总体 / 各品类」走。读数在 ./calibrationView.ts(有测试)。

const COLOR = "var(--ww-series-1)";
const AMBER = "var(--ww-warn)";
const DIAG = "var(--ww-text-faint)";
const TICKS = [0, 0.2, 0.4, 0.6, 0.8, 1];

const tick = (v: number): string => `${Math.round(v * 100)}%`;

export function CalibrationChart({
  bands,
}: {
  /** 当前分组里有观察的带(和下面的表同一批)。 */
  bands: readonly CalibrationBand[];
}) {
  const { t } = useLang();
  const pts = useMemo(() => calibrationPoints(bands), [bands]);
  const points = useMemo<ScatterPoint[]>(
    () =>
      pts.map((p) => {
        const b = p.band;
        const sp: ScatterPoint = {
          x: b.implied,
          y: b.observed,
          yLo: b.ciLo,
          yHi: b.ciHi,
          size: b.n,
          color: COLOR,
        };
        if (p.significant) {
          sp.ring = AMBER;
          sp.label = b.band;
          sp.labelSide = p.labelSide;
        }
        return sp;
      }),
    [pts],
  );
  if (pts.length === 0) return null;

  const x: ScatterAxis = {
    min: 0,
    max: 1,
    ticks: TICKS,
    fmt: tick,
    title: t("告警时的隐含概率"),
  };
  const y: ScatterAxis = {
    min: 0,
    max: 1,
    ticks: TICKS,
    fmt: tick,
    title: t("实际发生率"),
  };

  const legend: LegendItem[] = [
    { label: t("一个赔率带，面积是观察数"), color: COLOR, shape: "dot" },
    {
      label: t("完全校准（价格 = 实际发生率）"),
      color: DIAG,
      shape: "dashed",
    },
    { label: t("显著：隐含均值在区间外"), color: AMBER, shape: "ring" },
  ];

  const sig = pts.filter((p) => p.significant);
  const verdictText = (b: CalibrationBand): string => {
    const v = calibrationVerdict(b);
    return v === "under"
      ? t("被低估")
      : v === "over"
        ? t("被高估")
        : t("区间内");
  };

  return (
    <Panel
      actions
      title={t("校准曲线")}
      className="cal-curve"
      caveat={
        <>
          <p>
            {t(
              "和下面那张表同一份读数，换成图。每个赔率带一个点：横轴是这一带里告警那一刻价格的均值（市场自己说的概率，卖出的告警按 1 − 价格算），纵轴是这一带里最后真的发生的比例。点落在虚线上，说明这个价位定价准；在虚线上方是实际比价格说的更常发生（被低估），下方是被高估。",
            )}
          </p>
          <p>
            {t(
              "须线是 95% 区间，按市场数聚簇（同一个市场的几条告警是同一次结果）；面积是观察数，点越小区间越宽。琥珀圈是隐含均值落在区间之外的带，和表里的「显著」同一个判据。",
            )}
          </p>
          <p>
            {t(
              "样本是本站告警触发那一刻的价格，不是随机抽样，见页头的选择偏差声明。悬停、点按或用方向键看一个带的读数。",
            )}
          </p>
        </>
      }
    >
      <ChartLegend items={legend} note={t("须线 = 95% 区间")} />
      <div className="cal-curve__body">
        <div className="cal-curve__plot">
          <ScatterChart
            points={points}
            x={x}
            y={y}
            diag
            height={420}
            heightNarrow={320}
            rMin={3}
            rMax={16}
            padL={44}
            ariaLabel={t(
              "校准曲线：{n} 个赔率带，横轴是告警时的隐含概率，纵轴是实际发生率，虚线是完全校准，须线是 95% 区间。用左右方向键逐个查看。",
              { n: count(pts.length) },
            )}
            tip={(i) => {
              const p = pts[i];
              if (!p) return null;
              const b = p.band;
              return (
                <>
                  <div className="cal-curve__tip-head">
                    {b.band} · {verdictText(b)}
                  </div>
                  <div className="tp-tip__row">
                    {t("观察数")}
                    <b>
                      {count(b.n)} · {t("{n} 个市场", { n: count(b.markets) })}
                    </b>
                  </div>
                  <div className="tp-tip__row">
                    {t("隐含均值")}
                    <b>{pct(b.implied)}</b>
                  </div>
                  <div className="tp-tip__row">
                    {t("实际发生率")}
                    <b>{pct(b.observed)}</b>
                  </div>
                  <div className="tp-tip__row">
                    {t("95% 区间（聚簇）")}
                    <b>
                      {pct(b.ciLo)}–{pct(b.ciHi)}
                    </b>
                  </div>
                  <div className="tp-tip__row">
                    {t("偏差")}
                    <b>{gapText(b.gap)}</b>
                  </div>
                </>
              );
            }}
          />
        </div>
        <div className="cal-curve__side">
          <div className="cal-curve__side-head">{t("显著偏离的赔率带")}</div>
          {sig.length === 0 ? (
            <p className="cal-curve__none">
              {t(
                "这一组没有：每个赔率带的隐含均值都在 95% 区间以内，价格和实际发生率分不出差别。",
              )}
            </p>
          ) : (
            <ul className="cal-curve__list">
              {sig.map(({ band: b }) => (
                <li key={b.band}>
                  <span className="cal-curve__ring" aria-hidden />
                  <div>
                    <div>
                      <b>{b.band}</b> {verdictText(b)}{" "}
                      <span className="cal-curve__gap">{gapText(b.gap)}</span>
                    </div>
                    <div className="cal-curve__sub">
                      {t(
                        "实际 {o}，价格说 {i}，区间 {lo}–{hi}；{n} 条 · {m} 个市场",
                        {
                          o: pct(b.observed),
                          i: pct(b.implied),
                          lo: pct(b.ciLo),
                          hi: pct(b.ciHi),
                          n: count(b.n),
                          m: count(b.markets),
                        },
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Panel>
  );
}
