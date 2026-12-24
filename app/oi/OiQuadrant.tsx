"use client";

import { useMemo } from "react";
import type { OiReading } from "../../lib/oiRules";
import { ChartLegend, type LegendItem } from "../charts/ChartLegend";
import { ScatterChart, type ScatterAxis } from "../charts/ScatterChart";
import type { ScatterPoint } from "../charts/scatterGeometry";
import {
  centsChange,
  count,
  pctChange,
  priceCents,
  signedUsdShort,
  usdShort,
} from "../format";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { useElementWidth } from "../useElementWidth";
import {
  pickQuadrant,
  QUAD_CAP,
  QUAD_CAP_NARROW,
  QUAD_LABELS,
  QUAD_NARROW_PX,
  QUAD_X_C,
  QUAD_Y_C,
  quadBound,
  readingColor,
  shortTitle,
} from "./oiQuadrant";
import type { OiMove } from "./oiView";

// 未平仓量页的「价格变化 × 未平仓量变化」四象限(图表化 V12,2026-11-13):下面那张表里的
// 市场(跟着品类、自选和搜索走),这一段成交最大的 60 个(窄屏 30 个),横轴是第一个结果的
// 价格变化,纵轴是未平仓量变化,面积是这一段的成交。四个角写读法:钱进来推涨、推跌,钱撤出
// 时涨、跌。泡泡的颜色是表里那一列读法(增减 ÷ 成交):蓝的新钱进场、橙的资金撤出、灰的其余。
// 「只是换手」不是纵轴上的一段,要看成交,所以不画成色带,只在颜色里。模型在 ./oiQuadrant.ts。
// 只是展示。

const R_MAX = 20;

type T = (zh: string, params?: Record<string, string | number>) => string;

function readingText(r: OiReading | null, t: T): string {
  if (r === "new_money") return t("新钱进场");
  if (r === "turnover") return t("只是换手");
  if (r === "outflow") return t("资金撤出");
  if (r === "mixed") return t("两者都有");
  return t("不判");
}

const signed = (v: number, unit: string): string =>
  v === 0 ? "0" : `${v > 0 ? "+" : "−"}${Math.abs(v)}${unit}`;

export function OiQuadrant({
  moves,
  winLabel,
  ago,
}: {
  /** 表里这一批(品类、自选、搜索之后)。 */
  moves: readonly OiMove[];
  /** 时间窗的名字(「24h」「7 日」)和「24 小时前」那一段。 */
  winLabel: string;
  ago: string;
}) {
  const { t, localPath } = useLang();
  const [box, boxWidth] = useElementWidth();
  const cap =
    boxWidth != null && boxWidth < QUAD_NARROW_PX ? QUAD_CAP_NARROW : QUAD_CAP;
  const model = useMemo(() => pickQuadrant(moves, cap), [moves, cap]);
  const drawn = model.drawn;

  const points = useMemo<ScatterPoint[]>(
    () =>
      drawn.map((d, k): ScatterPoint => {
        const p: ScatterPoint = {
          x: d.x,
          y: d.y,
          size: d.size,
          color: readingColor(d.move.reading),
        };
        if (k < QUAD_LABELS) {
          const r = d.move.row;
          p.label = shortTitle(r.title || r.slug || r.conditionId);
          // 右半边的名字写在左边,不出图。
          p.labelSide = d.x > 0 ? "l" : "r";
        }
        return p;
      }),
    [drawn],
  );

  const xb = quadBound(
    drawn.map((d) => d.x),
    QUAD_X_C,
  );
  const yb = quadBound(
    drawn.map((d) => d.y),
    QUAD_Y_C,
  );
  const x: ScatterAxis = {
    kind: "symlog",
    c: QUAD_X_C,
    min: -xb,
    max: xb,
    fmt: (v) => signed(v, "¢"),
    title: t("{w} 价格变化", { w: winLabel }),
  };
  const y: ScatterAxis = {
    kind: "symlog",
    c: QUAD_Y_C,
    min: -yb,
    max: yb,
    fmt: (v) => signed(v, "%"),
    title: t("未平仓量变化"),
  };

  const legend: LegendItem[] = [
    { label: t("新钱进场"), color: readingColor("new_money"), shape: "dot" },
    { label: t("资金撤出"), color: readingColor("outflow"), shape: "dot" },
    {
      label: t("换手、两者都有或不判"),
      color: readingColor(null),
      shape: "dot",
    },
  ];

  const notes: string[] = [];
  if (model.eligible > drawn.length) {
    notes.push(
      t("只画了这一段成交最大的 {n} 个，其余 {m} 个只在下面的表里。", {
        n: count(drawn.length),
        m: count(model.eligible - drawn.length),
      }),
    );
  }
  if (model.missing > 0) {
    notes.push(
      t(
        "{n} 个市场缺 {ago}的读数、价格或成交的一头，没画（表里那一行是「—」）。",
        { n: count(model.missing), ago },
      ),
    );
  }

  const caveat = (
    <>
      <p>
        {t(
          "画的是下面那张表里的市场（成交前 500 名里读数新鲜的二元市场），跟着品类、只看自选和搜索走；这一段成交最大的 {n} 个（窄屏 {m} 个）。",
          { n: count(QUAD_CAP), m: count(QUAD_CAP_NARROW) },
        )}
      </p>
      <p>
        {t(
          "横轴是这一段第一个结果的价格变化：最新读数那一刻和 {ago}的行情快照各取 10 分钟以内最近的一轮相减。纵轴是未平仓量变化，和表里「增减 %」是同一个数。面积是这一段的成交（所有成交）。",
          { ago },
        )}
      </p>
      <p>
        {t(
          "两根轴都按对称对数画：价格 ±1¢、未平仓量 ±10% 以内是线性的，往外按数量级收，大动的市场不会把其余的挤成一团；范围对零对称，四个角就是四种情形。",
        )}
      </p>
      <p>
        {t(
          "颜色是表里那一列读法（增减 ÷ 成交）：蓝的新钱进场，橙的资金撤出，灰的只是换手、两者都有或成交不够不判。未平仓量涨了不一定是新钱，成交大的话只是换手，所以换手不是纵轴上的一段，看颜色。",
        )}
      </p>
      <p>
        {t(
          "悬停、点按或用方向键看一个市场；点一下泡泡（手机上点两下）在新标签页打开它的市场卡。只是展示，不进信号与战绩。",
        )}
      </p>
    </>
  );

  return (
    <Panel
      actions
      title={t("价格变化 × 未平仓量变化")}
      className="oi-quad"
      caveat={caveat}
      tools={
        drawn.length > 0 ? (
          <span className="oi-quad__scope">
            {t("{w} · 成交最大的 {n} 个", {
              w: winLabel,
              n: count(drawn.length),
            })}
          </span>
        ) : undefined
      }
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
      <div ref={box}>
        {drawn.length === 0 ? (
          <PanelEmpty>
            {moves.length === 0
              ? t("没有符合筛选的市场。")
              : t("还没有能和 {ago}比的市场：缺那时的读数或行情快照。", {
                  ago,
                })}
          </PanelEmpty>
        ) : (
          <>
            <ChartLegend
              items={legend}
              note={t("面积是这一段的成交 · 点泡泡打开市场卡")}
            />
            <ScatterChart
              points={points}
              x={x}
              y={y}
              height={340}
              heightNarrow={280}
              rMax={R_MAX}
              quads={{
                tl: t("↖ 新钱推跌"),
                tr: t("新钱推涨 ↗"),
                bl: t("↙ 撤钱推跌"),
                br: t("撤钱推涨 ↘"),
              }}
              ariaLabel={t(
                "价格变化 × 未平仓量变化：{n} 个市场，横轴是 {w} 第一个结果的价格变化，纵轴是未平仓量变化，面积是这一段的成交。用左右方向键逐个查看，回车在新标签页打开市场卡。",
                { n: count(drawn.length), w: winLabel },
              )}
              tip={(i) => {
                const d = drawn[i];
                if (!d) return null;
                const m = d.move;
                const r = m.row;
                return (
                  <>
                    <div className="oi-quad__market">
                      {r.title || r.slug || r.conditionId}
                    </div>
                    <div className="tp-tip__row">
                      {r.outcome0
                        ? t("{o} 价格变化", { o: r.outcome0 })
                        : t("价格变化")}
                      <b>{centsChange(m.dPrice)}</b>
                    </div>
                    <div className="tp-tip__row">
                      {t("现价")}
                      <b>{priceCents(r.price)}</b>
                    </div>
                    <div className="tp-tip__row">
                      {t("未平仓量")}
                      <b>
                        {pctChange(m.pct)}（{signedUsdShort(m.delta)}）
                      </b>
                    </div>
                    <div className="tp-tip__row">
                      {t("成交")}
                      <b>{usdShort(m.vol)}</b>
                    </div>
                    <div className="tp-tip__row">
                      {t("读法")}
                      <b>{readingText(m.reading, t)}</b>
                    </div>
                  </>
                );
              }}
              onOpen={(i) => {
                const cid = drawn[i]?.move.row.conditionId;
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
      </div>
    </Panel>
  );
}
