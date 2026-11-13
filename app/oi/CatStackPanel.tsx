"use client";

import { useMemo, useState } from "react";
import type { OiCatStack } from "../../lib/oiCatStack";
import type { OiChartRange } from "../../lib/oiRules";
import { ChartLegend, type LegendItem } from "../charts/ChartLegend";
import { TimePanes, type TimePane } from "../charts/TimePanes";
import { usdShort } from "../format";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { catLabelFineT, Segmented } from "../ui";
import { catStackModel, catTicks, layerColor, slotTotal } from "./catStackView";
import { chartRanges, defaultChartRange } from "./oiView";

// 全站未平仓量按品类(图表化 V17,2026-11-13;Coinglass「按交易所的持仓」的对应物):一张
// 堆叠面积,最近一个整点最大的 4 个品类各一层(系列色),其余并成灰的「其他」,右端直接标名。
// 可以切成占比(每一格堆满 100%)。区间和「全站走势」同几档,是这一块自己的状态。数在
// /api/oi 的 cats(lib/oiCatStack.ts),图模型在 ./catStackView.ts。不跟筛选条走:这是全站
// 的分布。只是展示。

type T = (zh: string, params?: Record<string, string | number>) => string;
type Mode = "usd" | "share";

function rangeLabel(r: OiChartRange, t: T): string {
  if (r === "1d") return t("近 24 小时");
  if (r === "7d") return t("近 7 天");
  if (r === "30d") return t("近 30 天");
  return t("全部");
}

const pct = (f: number): string => `${(f * 100).toFixed(1)}%`;

export function CatStackPanel({
  cats,
  nowSec,
  locale,
}: {
  cats: OiCatStack;
  nowSec: number;
  locale: string;
}) {
  const { t } = useLang();
  const ranges = chartRanges(cats.since, nowSec);
  const [picked, setPicked] = useState<OiChartRange | null>(null);
  const range =
    picked != null && ranges.includes(picked)
      ? picked
      : defaultChartRange(cats.since, nowSec);
  const [mode, setMode] = useState<Mode>("usd");
  const m = useMemo(() => catStackModel(cats, range), [cats, range]);

  const name = (key: string | null): string =>
    key == null ? t("其他") : catLabelFineT(t, key, null);

  const thisYear = new Date(nowSec * 1000).getFullYear();
  const dateText = (sec: number, utc: boolean): string => {
    const d = new Date(sec * 1000);
    const year = utc ? d.getUTCFullYear() : d.getFullYear();
    return d.toLocaleDateString(locale, {
      ...(year !== thisYear ? { year: "numeric" } : {}),
      month: "numeric",
      day: "numeric",
      ...(utc ? { timeZone: "UTC" } : {}),
    });
  };
  const hourText = (sec: number): string =>
    new Date(sec * 1000).toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

  const caveat = (
    <>
      <p>
        {t(
          "每个整点本站把行情快照（成交前 1,000 个市场）按品类加一次：一个事件的未平仓量只算一次（Polymarket 给的事件读数），按事件的品类归。所以几层加起来不是全站读数，是这些事件的那一部分，图下写着最近一个整点占全站多少。",
        )}
      </p>
      <p>
        {t(
          "最近一个整点未平仓量最大的 4 个品类各占一层，从下往上由大到小，其余的品类和没有品类的并成灰色的「其他」；层由最近一个整点定，换区间颜色不变。「占比」把每一格堆满 100%，看的是分布，不是多少。",
        )}
      </p>
      <p>
        {t(
          "「近 24 小时」到「近 30 天」一小时一格，「全部」一天一格（每个 UTC 日最后拍到的那个整点）。那个整点没拍到就断开。这张图是全站的分布，不跟筛选条走。只是展示，不进信号与战绩。",
        )}
      </p>
    </>
  );

  const tools = (
    <div className="oi-cat-stack__tools">
      <Segmented<Mode>
        ariaLabel={t("金额还是占比")}
        options={[
          { label: t("金额"), value: "usd" },
          { label: t("占比"), value: "share" },
        ]}
        value={mode}
        onChange={setMode}
      />
      <Segmented<OiChartRange>
        ariaLabel={t("看多久")}
        options={ranges.map((r) => ({ label: rangeLabel(r, t), value: r }))}
        value={range}
        onChange={setPicked}
      />
    </div>
  );

  if (!m || m.lastIdx < 0) {
    return (
      <Panel
        title={t("全站未平仓量 · 按品类")}
        className="oi-cat-stack"
        caveat={caveat}
        tools={tools}
      >
        <PanelEmpty>{t("还没有按品类的未平仓量读数。")}</PanelEmpty>
      </Panel>
    );
  }

  const keys = cats.keys;
  const lastTotal = slotTotal(m.values, m.lastIdx) ?? 0;
  const legend: LegendItem[] = keys.map((k, i) => {
    const v = m.values[i][m.lastIdx] ?? 0;
    return {
      label: (
        <>
          {name(k)} <b>{usdShort(v)}</b>{" "}
          <span className="muted">
            {lastTotal > 0 ? pct(v / lastTotal) : ""}
          </span>
        </>
      ),
      color: layerColor(k, i),
      shape: "box",
    };
  });

  const share = mode === "share";
  const panes: TimePane[] = [
    {
      kind: "stack",
      shape: "area",
      percent: share,
      h: 240,
      hNarrow: 180,
      axis: share ? (v) => `${Math.round(v * 100)}%` : (v) => usdShort(v),
      series: keys.map((k, i) => ({
        values: m.values[i],
        color: layerColor(k, i),
        label: name(k),
      })),
    },
  ];

  const latest = cats.latest;
  const notes: string[] = [];
  if (latest && latest.global != null && latest.global > 0) {
    notes.push(
      t(
        "最近一个整点（{time}）这几层合计 {v}，是全站读数（{g}）的 {p}；其余在没进行情快照的市场里。",
        {
          time: `${dateText(latest.ts, false)} ${hourText(latest.ts)}`,
          v: usdShort(latest.total),
          g: usdShort(latest.global),
          p: pct(latest.total / latest.global),
        },
      ),
    );
  }
  if (cats.since != null && cats.since > m.slots[0].t0) {
    notes.push(
      t("本站从 {date} 起按品类记录，更早的没有。", {
        date: `${dateText(cats.since, false)} ${hourText(cats.since)}`,
      }),
    );
  }

  const utc = m.unit === "utcDay";
  const ticks = catTicks(m);

  return (
    <Panel
      actions
      title={t("全站未平仓量 · 按品类")}
      className="oi-cat-stack"
      caveat={caveat}
      tools={tools}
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
      <ChartLegend
        items={legend}
        note={t("合计 {v}", { v: usdShort(lastTotal) })}
      />
      <div className="lag-chart">
        <TimePanes
          from={m.slots[0].t0}
          to={m.slots[m.slots.length - 1].t1}
          slots={m.slots}
          panes={panes}
          padL={56}
          tipInside
          ticks={ticks ?? undefined}
          tickSteps={utc ? [1, 2, 7, 14, 30] : [6, 12, 24, 48, 168]}
          tickLabel={(i) => dateText(m.slots[i].t0, utc)}
          ariaLabel={t(
            "全站未平仓量按品类的堆叠面积，{r}，{u}。用左右方向键逐格查看。",
            {
              r: rangeLabel(range, t),
              u: utc ? t("一天一格") : t("一小时一格"),
            },
          )}
          tip={(i) => {
            const s = m.slots[i];
            const total = slotTotal(m.values, i);
            return (
              <>
                <div className="lag-tip__value">
                  {utc
                    ? `${dateText(s.t0, true)} (UTC)`
                    : `${dateText(s.t0, false)} ${hourText(s.t0)}`}
                </div>
                {keys.map((k, j) => {
                  const v = m.values[j][i];
                  return (
                    <div className="tp-tip__row" key={k ?? "other"}>
                      <span className="oi-cat-stack__tipname">
                        <span
                          className="oi-cat-stack__sw"
                          style={{ background: layerColor(k, j) }}
                          aria-hidden
                        />
                        {name(k)}
                      </span>
                      <b>
                        {v == null
                          ? "—"
                          : share && total
                            ? `${pct(v / total)} · ${usdShort(v)}`
                            : usdShort(v)}
                      </b>
                    </div>
                  );
                })}
                <div className="tp-tip__row">
                  {t("合计")}
                  <b>{total == null ? t("没拍到") : usdShort(total)}</b>
                </div>
              </>
            );
          }}
        />
      </div>
    </Panel>
  );
}
