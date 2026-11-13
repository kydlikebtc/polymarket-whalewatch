"use client";

import { useMemo } from "react";
import type { FlowCatDaily } from "../../lib/flowCatDaily";
import { ChartLegend, type LegendItem } from "../charts/ChartLegend";
import { TimePanes, type TimePane } from "../charts/TimePanes";
import { signedUsdShort } from "../format";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { usdPlain } from "../markets/marketColumns";
import { layerColor, slotTotal } from "../oi/catStackView";
import { catLabelFineT } from "../ui";
import { flowCatModel } from "./flowCatView";

// 资金流向页页尾「按品类的每天净流」(图表化 V18,2026-11-13;Coinglass「ETF 每日净流入按基金」
// 的对应物):近 30 个 UTC 日,一天一根,这 30 天大单买卖最多的 4 个品类各一层(系列色),其余
// 并成灰的「其他」;净买入是正的往上堆、负的往下堆。最小金额跟着筛选条走,时间窗、品类不管
// 它。数在 /api/flow 的 cats(lib/flowCatDaily.ts),图模型在 ./flowCatView.ts。只是展示。

export function FlowCatDailyPanel({
  cats,
  locale,
}: {
  cats: FlowCatDaily | null;
  locale: string;
}) {
  const { t } = useLang();
  const m = useMemo(() => (cats ? flowCatModel(cats) : null), [cats]);
  const min = cats ? usdPlain(cats.minUsd) : "";
  const title = cats
    ? t("大单每天净买入 · 按品类（单笔 ≥ {min}）", { min })
    : t("大单每天净买入 · 按品类");

  const name = (key: string | null): string =>
    key == null ? t("其他") : catLabelFineT(t, key, null);
  const dateText = (sec: number): string =>
    new Date(sec * 1000).toLocaleDateString(locale, {
      month: "numeric",
      day: "numeric",
      timeZone: "UTC",
    });
  const hourText = (sec: number): string =>
    new Date(sec * 1000).toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "UTC",
    });

  const caveat = (
    <>
      <p>
        {t(
          "一个 UTC 日一根：那一天单笔不小于最小金额的大单，每个品类主动买入减主动卖出，正的往上堆、负的往下堆。和上面品类表的「净买入」是同一个口径，只是按天分开。市场按它的事件归品类。",
        )}
      </p>
      <p>
        {t(
          "这 30 天大单买卖最多的 4 个品类各占一层，其余品类、没有品类的事件、不在快照字典里的小市场和短周期涨跌盘并成灰色的「其他」，所以几层加起来是全站这一档的净买入。",
        )}
      </p>
      <p>
        {t(
          "只算读全了的整点小时：一天里有小时没读全（或者今天还没过完），那根画浅一点，是读到的那些小时的合计；一个读全的小时都没有的那天不画。最小金额跟着筛选条走，时间窗和品类不管它。只是展示，不进信号与战绩。",
        )}
      </p>
    </>
  );

  if (!cats || !m || m.lastIdx < 0) {
    return (
      <Panel title={title} className="fl-cat-daily" caveat={caveat}>
        <PanelEmpty>{t("还没有读全的小时")}</PanelEmpty>
      </Panel>
    );
  }

  const keys = cats.keys;
  const legend: LegendItem[] = keys.map((k, i) => ({
    label: (
      <>
        {name(k)} <b>{signedUsdShort(m.sums[i])}</b>
      </>
    ),
    color: layerColor(k, i),
    shape: "box",
  }));
  const days = m.slots.filter((s) => !s.missing).length;
  const total = m.sums.reduce((a, b) => a + b, 0);

  const panes: TimePane[] = [
    {
      kind: "stack",
      shape: "bars",
      signed: true,
      h: 220,
      hNarrow: 170,
      axis: (v) => signedUsdShort(v),
      series: keys.map((k, i) => ({
        values: m.values[i],
        color: layerColor(k, i),
        label: name(k),
      })),
    },
  ];

  const anyPartial = m.slots.some((s) => s.partial);
  const notes: string[] = [];
  if (anyPartial) {
    notes.push(t("浅色的柱子是下限：那一天有小时没读全，或者还没过完。"));
  }
  notes.push(
    t("最后一根到 {time}（UTC）为止。", {
      time: `${dateText(cats.end - 1)} ${hourText(cats.end)}`,
    }),
  );

  return (
    <Panel
      actions
      title={title}
      className="fl-cat-daily"
      caveat={caveat}
      note={
        <>
          {notes.map((n) => (
            <div key={n}>{n}</div>
          ))}
        </>
      }
    >
      <ChartLegend
        items={legend}
        note={t("{n} 天合计 {v}", { n: days, v: signedUsdShort(total) })}
      />
      <div className="lag-chart">
        <TimePanes
          from={m.slots[0].t0}
          to={m.slots[m.slots.length - 1].t1}
          slots={m.slots}
          panes={panes}
          padL={58}
          tipInside
          tickSteps={[1, 2, 7, 14, 30]}
          tickLabel={(i) => dateText(m.slots[i].t0)}
          ariaLabel={t(
            "大单每天净买入按品类的正负堆叠柱，近 {n} 个 UTC 日，一天一根。用左右方向键逐天查看。",
            { n: m.slots.length },
          )}
          tip={(i) => {
            const s = m.slots[i];
            const sum = slotTotal(m.values, i);
            const read = cats.hours[i];
            return (
              <>
                <div className="lag-tip__value">{dateText(s.t0)} (UTC)</div>
                {s.missing ? (
                  <div className="tp-tip__row">
                    {t("这一天的小时都没读全，不知道")}
                  </div>
                ) : (
                  <>
                    {keys.map((k, j) => {
                      const v = m.values[j][i];
                      return (
                        <div className="tp-tip__row" key={k ?? "other"}>
                          <span className="fl-cat-daily__tipname">
                            <span
                              className="fl-cat-daily__sw"
                              style={{ background: layerColor(k, j) }}
                              aria-hidden
                            />
                            {name(k)}
                          </span>
                          <b>{v == null ? "—" : signedUsdShort(v)}</b>
                        </div>
                      );
                    })}
                    <div className="tp-tip__row">
                      {t("合计净买入")}
                      <b>{sum == null ? "—" : signedUsdShort(sum)}</b>
                    </div>
                    {s.partial ? (
                      <div className="tp-tip__row">
                        {t("读全了 {h} / 24 小时，是下限", { h: read })}
                      </div>
                    ) : null}
                  </>
                )}
              </>
            );
          }}
        />
      </div>
    </Panel>
  );
}
