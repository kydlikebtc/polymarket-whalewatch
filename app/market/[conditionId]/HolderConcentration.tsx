"use client";

import { useMemo } from "react";
import { SplitBar, SplitSwatch } from "../../charts/Bars";
import { ChartLegend, type LegendItem } from "../../charts/ChartLegend";
import { TimePanes, type TimePane } from "../../charts/TimePanes";
import type { TimePoint } from "../../charts/timePanesGeometry";
import { count, usdShort } from "../../format";
import { useLang } from "../../i18n";
import { compactNum } from "./costDistribution";
import {
  holderConcentration,
  rankTicks,
  TOP_K,
  type ConcCompareSide,
  type ConcSideIn,
} from "./holderConcentration";

// 市场卡 03 持仓透视的「两边对比和集中度」(图表化 V10,2026-11-14),在卡内 KPI 和持有人
// 成本分布之间。读 03 段已经拉回来的那份名单,不多打上游。左边两根对比条(两边前 N 名的市值、
// 份额),颜色是结果的身份色(第一个结果、第二个结果),和表里的对比条一样;右边每边一条累计
// 份额线(前 k 名占这一边名单份额的多少),图例里写前 10 名那一点。读数在
// ./holderConcentration.ts(有测试)。

const COLORS = ["var(--ww-series-1)", "var(--ww-series-2)"] as const;

const pct = (v: number): string =>
  v > 0 && v < 0.01 ? "<1%" : `${Math.round(v * 100)}%`;

export function HolderConcentration({
  sides,
  limitPerSide,
}: {
  sides: readonly ConcSideIn[];
  limitPerSide: number;
}) {
  const { t } = useLang();
  const c = useMemo(() => holderConcentration(sides), [sides]);
  if (c.curves.length === 0) return null;

  const slots = Array.from({ length: c.ranks }, (_, i) => ({
    t0: i,
    t1: i + 1,
  }));
  const colorOf = (side: number) => COLORS[side] ?? "var(--ww-series-other)";
  const panes: TimePane[] = [
    {
      kind: "line",
      h: 150,
      hNarrow: 130,
      min: 0,
      max: 1,
      axis: (v) => `${Math.round(v * 100)}%`,
      series: c.curves.map((cv) => ({
        points: [
          { t: 0, v: 0 },
          ...cv.cum.map((v, i): TimePoint => ({ t: i + 0.5, v })),
        ],
        color: colorOf(cv.side),
      })),
    },
  ];
  const legend: LegendItem[] = c.curves.map((cv) => ({
    label:
      cv.topK != null
        ? t("{o} · 前 {k} 名占 {p}", { o: cv.label, k: TOP_K, p: pct(cv.topK) })
        : t("{o} · 名单只有 {n} 人", { o: cv.label, n: count(cv.n) }),
    color: colorOf(cv.side),
    shape: "line",
  }));

  return (
    <div className="mc-conc">
      <div className="mc-cost__head">
        <span className="mc-cost__title">{t("两边对比和集中度")}</span>
        <span className="mc-cost__hint">
          {t("每边前 {n} 名；集中度是前 k 名占这一边名单份额的多少", {
            n: limitPerSide,
          })}
        </span>
      </div>
      {/* 只有一边在名单里:没有两边可比,集中度线占满一行。 */}
      <div className="mc-conc__grid" data-one={c.compare ? undefined : "1"}>
        {c.compare ? <CompareBlock pair={c.compare} /> : null}
        <div className="mc-conc__curve">
          <ChartLegend items={legend} note={t("横轴是名次")} />
          <div className="mc-conc__chart">
            <TimePanes
              from={0}
              to={c.ranks}
              slots={slots}
              panes={panes}
              padL={44}
              tipInside
              ticks={rankTicks(c.ranks)}
              tickLabel={(i) => String(i + 1)}
              ariaLabel={t(
                "持有人集中度：每边按名次累加份额，读数是前几名占这一边名单份额的多少。用左右方向键逐个名次查看。",
              )}
              tip={(i) => (
                <>
                  <div className="lag-tip__value">
                    {t("前 {k} 名", { k: i + 1 })}
                  </div>
                  {c.curves.map((cv) => (
                    <div className="tp-tip__row" key={cv.side}>
                      <span>
                        <SplitSwatch side={cv.side === 1 ? 1 : 0} />
                        {cv.label}
                      </span>
                      <b>
                        {i < cv.n
                          ? pct(cv.cum[i])
                          : t("名单只有 {n} 人", { n: count(cv.n) })}
                      </b>
                    </div>
                  ))}
                </>
              )}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function CompareBlock({
  pair,
}: {
  pair: readonly [ConcCompareSide, ConcCompareSide];
}) {
  const { t } = useLang();
  const [a, b] = pair;
  const share = (x: number, y: number) => (x + y > 0 ? x / (x + y) : null);
  const row = (
    key: string,
    name: string,
    va: number,
    vb: number,
    fmt: (v: number) => string,
  ) => {
    const sa = share(va, vb);
    return (
      <div className="mc-conc__row" key={key}>
        <div className="mc-conc__row-name">{name}</div>
        <div className="mc-conc__ends">
          <span>
            <SplitSwatch side={0} />
            {a.label} <b>{fmt(va)}</b>
            {sa != null ? <span className="muted"> {pct(sa)}</span> : null}
          </span>
          <span>
            {sa != null ? <span className="muted">{pct(1 - sa)} </span> : null}
            <b>{fmt(vb)}</b> {b.label}
            <SplitSwatch side={1} />
          </span>
        </div>
        <SplitBar a={va} b={vb} />
      </div>
    );
  };
  const missing = a.valueMissing + b.valueMissing;
  return (
    <div className="mc-conc__cmp">
      {row("value", t("市值"), a.valueUsd, b.valueUsd, usdShort)}
      {row("shares", t("份额"), a.shares, b.shares, compactNum)}
      <div className="mc-conc__notes">
        <p className="mc-conc__note">
          {t(
            "市值按这一边的现价算，便宜的一边同样多的份额市值更少。两边的总份额一样多（两个结果的份额是成对铸出来的），所以哪一边前几名的份额多，那一边的份额就更多攥在这几个人手里。",
          )}
        </p>
        {missing > 0 ? (
          <p className="mc-conc__note">
            {t("没读到现价、市值里没算的：{n} 人。", { n: count(missing) })}
          </p>
        ) : null}
      </div>
    </div>
  );
}
