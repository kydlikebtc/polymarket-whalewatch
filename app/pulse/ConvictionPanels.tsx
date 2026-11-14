"use client";

import { useMemo } from "react";
import { catLabel } from "../../lib/categoryLabel";
import {
  CONVICTION_MIN_VOLUME_USD,
  type ConvictionReport,
} from "../../lib/convictionIndex";
import { Gauge } from "../charts/Gauge";
import { TimePanes } from "../charts/TimePanes";
import { usdShort } from "../format";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { ConvictionChips, usd } from "./boards";
import {
  axisFor,
  convictionBand,
  convictionDelta,
  seriesPoints,
  type DayAxis,
} from "./convictionView";

// /pulse 顶上的确信指数(图表化 V15,2026-11-13;Coinglass「恐慌贪婪指数」的对应物):左边是
// 全站的半圆仪表、它落在哪一档、较前一天和较 7 天前、四个分量,下面是近 90 天的走势;右边是
// 成交最大的几个品类各一张小卡,近 30 天的走势,刻度都是 0–100,卡和卡直接比。数是
// /api/pulse 的 conviction(lib/convictionIndex.ts:site 和 categories),图模型在
// ./convictionView.ts。读数没有好坏:不上涨跌色。只是展示。

const LINE = "var(--ww-series-1)";

type T = (zh: string, params?: Record<string, string | number>) => string;

const signed = (n: number | null): string =>
  n == null ? "—" : n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0";

export function ConvictionPanels({
  conviction,
  locale,
}: {
  /** 老的缓存 payload 里可能没有 site(按缺席处理)。 */
  conviction: ConvictionReport | null | undefined;
  locale: string;
}) {
  const { t } = useLang();
  const latestDay = conviction?.latestDay ?? null;
  const site = conviction?.site ?? null;
  const cats = conviction?.categories ?? [];
  const siteAxis = useMemo(
    () => (site && latestDay ? axisFor([site.series], latestDay) : null),
    [site, latestDay],
  );
  const catAxis = useMemo(
    () =>
      latestDay
        ? axisFor(
            cats.map((c) => c.series),
            latestDay,
          )
        : null,
    [cats, latestDay],
  );
  if (!conviction || !latestDay || (!site && cats.length === 0)) return null;

  const dateText = (sec: number): string =>
    new Date(sec * 1000).toLocaleDateString(locale, {
      month: "numeric",
      day: "numeric",
      timeZone: "UTC",
    });
  const min = usd(CONVICTION_MIN_VOLUME_USD);

  return (
    <div className="pulse-conv">
      <SitePanel
        t={t}
        site={site}
        axis={siteAxis}
        latestDay={latestDay}
        dateText={dateText}
        min={min}
      />
      {cats.length > 0 && catAxis ? (
        <Panel
          actions
          title={t("确信指数 · 按品类")}
          className="pulse-conv__cats"
          caveat={
            <p>
              {t(
                "成交最大的 {n} 个品类各一张卡，近 {d} 个有日聚合的日子，一天一个点；刻度都是 0–100，虚线是 50，卡和卡之间可以直接比高低。品类那天的日总量不到 {min} 没有分，线在那里断开。下面「确信指数」标签页列着每个品类的四个分量。",
                { n: cats.length, d: conviction.days, min },
              )}
            </p>
          }
        >
          <div className="pulse-conv__grid">
            {cats.map((c) => {
              const name = t(catLabel(c.key));
              const points = seriesPoints(catAxis, c.series);
              return (
                <div className="pulse-conv__card" key={c.key || "__other"}>
                  <div className="pulse-conv__cardhead">
                    <span className="pulse-conv__name">{name}</span>
                    <b>{c.score}</b>
                  </div>
                  <div className="pulse-conv__cardband">
                    {t(convictionBand(c.score))}
                  </div>
                  <TimePanes
                    spark
                    from={catAxis.from}
                    to={catAxis.to}
                    slots={catAxis.slots}
                    ariaLabel={t("{name}的确信指数，近 {d} 天，0–100", {
                      name,
                      d: catAxis.days.length,
                    })}
                    panes={[
                      {
                        kind: "line",
                        h: 40,
                        axis: (v) => String(v),
                        min: 0,
                        max: 100,
                        ref: 50,
                        series: [{ points, color: LINE, width: 1.5 }],
                      },
                    ]}
                    tip={(i) => (
                      <DayTip
                        t={t}
                        when={dateText(catAxis.slots[i].t0)}
                        score={points[i]?.v ?? null}
                        missing={t("那天这个品类的日总量不到 {min}，没有分", {
                          min,
                        })}
                      />
                    )}
                  />
                </div>
              );
            })}
          </div>
        </Panel>
      ) : null}
    </div>
  );
}

function SitePanel({
  t,
  site,
  axis,
  latestDay,
  dateText,
  min,
}: {
  t: T;
  site: ConvictionReport["site"];
  axis: DayAxis | null;
  latestDay: string;
  dateText: (sec: number) => string;
  min: string;
}) {
  const caveat = (
    <>
      <p>
        {t(
          "全站确信指数：和下面品类那张表同一个公式，把所有品类的市场并成一桶。四个分量（阵营对峙、小单和鲸鱼的方向对立、价格动荡、量能异动）加权成 0–100：高是激辩（两边对峙、价格动荡、放量），低是确信（一边倒、平静）。",
        )}
      </p>
      <p>
        {t(
          "读的是每个 UTC 日收盘后重建的市场日聚合（单笔 ≥ $2k 的成交），所以最新一天是昨天（UTC）。全站日总量不到 {min} 的日子不给分，线在那里断开；全站自己不足 3 天的基线时，量能异动按 0.5 算。",
          { min },
        )}
      </p>
      <p>
        {t(
          "研究读数：说的是市场之间分歧大不大，不说该买什么。不进信号与战绩。",
        )}
      </p>
    </>
  );
  const title = t("确信指数 · 全站");
  if (!site) {
    return (
      <Panel title={title} className="pulse-conv__site" caveat={caveat}>
        <PanelEmpty>
          {t("{d}（UTC）全站的日总量不到 {min}，这一天不给分。", {
            d: latestDay,
            min,
          })}
        </PanelEmpty>
      </Panel>
    );
  }
  const band = t(convictionBand(site.score));
  const d1 = convictionDelta(site.series, latestDay, 1);
  const d7 = convictionDelta(site.series, latestDay, 7);
  const points = axis ? seriesPoints(axis, site.series) : [];
  return (
    <Panel actions title={title} className="pulse-conv__site" caveat={caveat}>
      <div className="pulse-conv__head">
        <Gauge
          value={site.score}
          width={240}
          valueText={String(site.score)}
          left={t("确信")}
          right={t("激辩")}
          label={t("全站确信指数 {v}，{band}；0 是确信，100 是激辩", {
            v: site.score,
            band,
          })}
        />
        <div className="pulse-conv__read">
          <div className="pulse-conv__band">{band}</div>
          <div className="muted">
            {t("{d}（UTC）全站 · {m} 个市场 · 成交 {usd}", {
              d: latestDay,
              m: site.markets,
              usd: usdShort(site.volumeUsd),
            })}
          </div>
          <div className="pulse-conv__deltas">
            {t("较前一天")} <b>{signed(d1)}</b> · {t("较 7 天前")}{" "}
            <b>{signed(d7)}</b>
          </div>
          <ConvictionChips c={site.components} />
        </div>
      </div>
      {axis && axis.slots.length > 1 ? (
        <div className="lag-chart">
          <TimePanes
            from={axis.from}
            to={axis.to}
            slots={axis.slots}
            padL={34}
            tipInside
            tickSteps={[7, 14, 30]}
            tickLabel={(i) => dateText(axis.slots[i].t0)}
            ariaLabel={t(
              "全站确信指数近 {d} 天的走势，0–100，虚线是 50。用左右方向键逐天查看。",
              { d: axis.days.length },
            )}
            panes={[
              {
                kind: "line",
                h: 120,
                hNarrow: 100,
                label: t("近 {d} 天", { d: axis.days.length }),
                axis: (v) => String(v),
                min: 0,
                max: 100,
                ref: 50,
                series: [{ points, color: LINE }],
              },
            ]}
            tip={(i) => (
              <DayTip
                t={t}
                when={`${dateText(axis.slots[i].t0)} (UTC)`}
                score={points[i]?.v ?? null}
                missing={t("那天全站的日总量不到 {min}，或者本站没有聚合", {
                  min,
                })}
              />
            )}
          />
        </div>
      ) : null}
    </Panel>
  );
}

function DayTip({
  t,
  when,
  score,
  missing,
}: {
  t: T;
  when: string;
  score: number | null;
  missing: string;
}) {
  return (
    <>
      <div className="lag-tip__value">{when}</div>
      {score == null ? (
        <div className="faint">{missing}</div>
      ) : (
        <div className="tp-tip__row">
          {t("确信指数")}
          <b>
            {score} · {t(convictionBand(score))}
          </b>
        </div>
      )}
    </>
  );
}
