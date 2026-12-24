"use client";

import { useMemo } from "react";
import { TAIL_DEPTH_CENTS, type TailRow } from "../../lib/yieldRules";
import { ChartLegend, type LegendItem } from "../charts/ChartLegend";
import { ScatterChart, type ScatterAxis } from "../charts/ScatterChart";
import type { ScatterPoint } from "../charts/scatterGeometry";
import { count, priceCents, usdShort } from "../format";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { shortTitle } from "../oi/oiQuadrant";
import {
  aprTick,
  CURVE_LABEL_MIN_DEPTH,
  CURVE_LABELS,
  daysText,
  yieldCurve,
  type CurvePoint,
} from "./yieldCurve";
import { pctText } from "./yieldView";

// 尾盘年化页顶上的收益曲线(图表化 V19,2026-11-13):下面那张尾盘表里的市场(跟着离截止多久、
// 品类、自选走),横轴离截止的天数,纵轴扣过手续费的年化,两根轴都按对数;面积是领先一边
// 卖一往上 1¢ 以内挂的钱(能买进多少),没读到盘口的画最小的点。点是灰的(这一页不用涨跌色),
// 提议被质疑、在 UMA 投票、或者提议的是另一边的描一道琥珀圈。模型在 ./yieldCurve.ts。只是展示。

const R_MAX = 18;
const AMBER = "var(--ww-warn)";
const GREY = "var(--ww-series-other)";

export function YieldCurve({
  rows,
  locale,
}: {
  /** 下面尾盘表里这一批(离截止多久、品类、自选之后)。 */
  rows: readonly TailRow[];
  locale: string;
}) {
  const { t, localPath } = useLang();
  const model = useMemo(() => yieldCurve(rows), [rows]);
  const drawn = model.drawn;

  const points = useMemo<ScatterPoint[]>(
    () =>
      drawn.map((d: CurvePoint): ScatterPoint => {
        const p: ScatterPoint = {
          x: d.days,
          y: d.apr,
          size: d.depth,
          color: GREY,
        };
        if (d.attention) p.ring = AMBER;
        if (d.label) {
          const r = d.row;
          p.label = shortTitle(r.title || r.eventTitle || r.conditionId);
          p.labelSide = "r";
        }
        return p;
      }),
    [drawn],
  );

  // 范围按点往外撑一点,最左、最下的点不压在轴线上(对数轴缺省会取到整数量级)。
  const pad = (vals: number[], k: number) =>
    vals.length > 0
      ? { min: Math.min(...vals) / k, max: Math.max(...vals) * k }
      : {};
  const x: ScatterAxis = {
    ...pad(
      drawn.map((d) => d.days),
      1.25,
    ),
    kind: "log",
    fmt: (v) => daysText(v),
    title: t("离截止（天）"),
  };
  const y: ScatterAxis = {
    ...pad(
      drawn.map((d) => d.apr),
      1.5,
    ),
    kind: "log",
    fmt: (v) => aprTick(v),
    title: t("年化（扣过手续费）"),
  };

  const legend: LegendItem[] = [
    {
      label: t("尾盘市场，面积是卖一往上 {c}¢ 以内挂的钱", {
        c: TAIL_DEPTH_CENTS,
      }),
      color: GREY,
      shape: "dot",
    },
    {
      label: t("提议被质疑、在 UMA 投票，或者提议的是另一边"),
      color: AMBER,
      shape: "ring",
    },
  ];

  const notes: string[] = [];
  if (model.over > 0) {
    notes.push(
      t("只画了年化最高的 {n} 个，其余 {m} 个只在下面的表里。", {
        n: count(drawn.length),
        m: count(model.over),
      }),
    );
  }
  if (model.past > 0) {
    notes.push(
      t("{n} 个已经过了截止、在等结算，没有年化，没画。", {
        n: count(model.past),
      }),
    );
  }
  if (model.flat > 0) {
    notes.push(
      t("{n} 个扣过手续费以后没有收益，或者手续费读不懂，没画。", {
        n: count(model.flat),
      }),
    );
  }

  const endText = (sec: number): string =>
    new Date(sec * 1000).toLocaleString(locale, {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

  const caveat = (
    <>
      <p>
        {t(
          "画的是下面那张尾盘表里的市场，跟着「离截止多久」、品类和只看自选走。横轴是离写明的截止时间还有几天，纵轴是按卖一买进、拿到结算、扣过手续费的单利年化，两根轴都按对数画：离截止越近，同样的差价折出的年化越高，所以点大多沿着一条从左上到右下的线。",
        )}
      </p>
      <p>
        {t(
          "面积是领先那一边卖一往上 {c}¢ 以内挂着的钱，就是按差不多的价能买进多少；本站没读到盘口（或者读的不是现在领先的那一边）的画成最小的点。年化高、点又小的，多半只是挂着一点点。名字写在挂着至少 {d} 的点里年化最高的 {n} 个旁边。",
          {
            c: TAIL_DEPTH_CENTS,
            d: usdShort(CURVE_LABEL_MIN_DEPTH),
            n: CURVE_LABELS,
          },
        )}
      </p>
      <p>
        {t(
          "琥珀圈和表里琥珀色的标一样：提议被质疑、在 UMA 投票，或者提议的是另一边。悬停、点按或用方向键看一个市场；点一下（手机上点两下）在新标签页打开它的市场卡。只是展示，不是建议，不进信号与战绩。",
        )}
      </p>
    </>
  );

  return (
    <Panel
      actions
      title={t("尾盘收益曲线")}
      className="yd-curve"
      caveat={caveat}
      note={
        notes.length > 0 ? (
          <>
            {notes.map((n) => (
              <div key={n}>{n}</div>
            ))}
          </>
        ) : undefined
      }
    >
      {drawn.length === 0 ? (
        <PanelEmpty>
          {rows.length === 0
            ? t("没有符合筛选的尾盘市场。")
            : t("这一批里没有算得出年化的市场。")}
        </PanelEmpty>
      ) : (
        <>
          <ChartLegend
            items={legend}
            note={t("{n} 个市场", { n: count(drawn.length) })}
          />
          <ScatterChart
            points={points}
            x={x}
            y={y}
            height={320}
            heightNarrow={260}
            rMax={R_MAX}
            ariaLabel={t(
              "尾盘收益曲线：{n} 个市场，横轴是离截止的天数，纵轴是扣过手续费的年化，两根轴都是对数，面积是卖一附近挂的钱。用左右方向键逐个查看，回车在新标签页打开市场卡。",
              { n: count(drawn.length) },
            )}
            tip={(i) => {
              const d = drawn[i];
              if (!d) return null;
              const r = d.row;
              return (
                <>
                  <div className="yd-curve__market">
                    {r.title || r.eventTitle || r.conditionId}
                  </div>
                  <div className="tp-tip__row">
                    {r.outcome
                      ? t("买 {o} 的卖一", { o: r.outcome })
                      : t("买进价")}
                    <b>{priceCents(r.entry)}</b>
                  </div>
                  <div className="tp-tip__row">
                    {t("收益（扣费）")}
                    <b>{pctText(r.ret)}</b>
                  </div>
                  <div className="tp-tip__row">
                    {t("年化")}
                    <b>{pctText(d.apr)}</b>
                  </div>
                  <div className="tp-tip__row">
                    {t("截止")}
                    <b>{endText(r.endTs)}</b>
                  </div>
                  <div className="tp-tip__row">
                    {t("离截止")}
                    <b>{daysText(d.days)}</b>
                  </div>
                  <div className="tp-tip__row">
                    {t("卖一往上 {c}¢ 以内", { c: TAIL_DEPTH_CENTS })}
                    <b>
                      {d.depth != null ? usdShort(d.depth) : t("没读到盘口")}
                    </b>
                  </div>
                  {d.attention ? (
                    <div className="tp-tip__row">
                      {t("结算有争议，或者提议的是另一边")}
                    </div>
                  ) : null}
                </>
              );
            }}
            onOpen={(i) => {
              const cid = drawn[i]?.row.conditionId;
              if (cid) {
                window.open(
                  localPath(`/market/${cid}`),
                  "_blank",
                  "noopener,noreferrer",
                );
              }
            }}
          />
        </>
      )}
    </Panel>
  );
}
