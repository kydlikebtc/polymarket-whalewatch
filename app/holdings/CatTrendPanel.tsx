"use client";

import { useMemo, useState } from "react";
import type { HoldingsCatTrend } from "../../lib/holdingsCatTrend";
import { ChartLegend, type LegendItem } from "../charts/ChartLegend";
import { TimePanes, type TimePane } from "../charts/TimePanes";
import { usdShort } from "../format";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { layerColor, slotTotal } from "../oi/catStackView";
import { catLabelFineT, Segmented } from "../ui";

// 持仓榜的「聪明钱敞口 · 按品类」(图表化 V25):按天存档(每天最后一张快照里 ≥ 2 个池内钱包押着
// 的市场的一边)按事件的品类加,一张堆叠面积,最后一天最大的 4 个品类各一层(系列色),其余并成
// 灰的「其他」;可以切成占比。一天一格(UTC),那天没有存档就断开。数在 /api/holdings 的
// catTrend(lib/holdingsCatTrend.ts)。和上面的仓位地图一样不跟筛选走。只是展示。

type Mode = "usd" | "share";

const DAY_SEC = 86_400;
const pct = (f: number): string => `${(f * 100).toFixed(1)}%`;
const dayStart = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 1000;

export function CatTrendPanel({ trend }: { trend: HoldingsCatTrend }) {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [mode, setMode] = useState<Mode>("usd");
  const slots = useMemo(
    () =>
      trend.days.map((d) => {
        const t0 = dayStart(d);
        return { t0, t1: t0 + DAY_SEC };
      }),
    [trend.days],
  );

  const name = (key: string | null): string =>
    key == null ? t("其他") : catLabelFineT(t, key, null);
  const thisYear = new Date().getUTCFullYear();
  const dateText = (sec: number): string => {
    const d = new Date(sec * 1000);
    return d.toLocaleDateString(locale, {
      ...(d.getUTCFullYear() !== thisYear ? { year: "numeric" } : {}),
      month: "numeric",
      day: "numeric",
      timeZone: "UTC",
    });
  };

  const caveat = (
    <>
      <p>
        {t(
          "本站每个 UTC 日存一份持仓快照（那天最后一张），只存至少 2 个池内钱包押着的市场的一边，留 180 天。这里把每天那一份的现值按市场所在事件的品类加起来：看的是聪明钱扎堆的那部分仓位在品类之间怎么挪，不是池子的全部敞口，只有一个钱包押着的仓不在里面。",
        )}
      </p>
      <p>
        {t(
          "最后一天现值最大的 4 个品类各占一层，从下往上由大到小，其余的品类、没有品类的和查不到事件的并成灰色的「其他」。「占比」把每一天堆满 100%，看的是分布，不是多少。那一天没有存档就断开。",
        )}
      </p>
      <p>
        {t(
          "现值是那张快照里的市值（份额 × 当时的价），价格涨跌也会让面积变大变小，不一定是加仓减仓。和上面的仓位地图一样不跟筛选走。只是展示，不进信号与战绩。",
        )}
      </p>
    </>
  );

  const tools = (
    <Segmented<Mode>
      ariaLabel={t("金额还是占比")}
      options={[
        { label: t("金额"), value: "usd" },
        { label: t("占比"), value: "share" },
      ]}
      value={mode}
      onChange={setMode}
    />
  );

  const lastIdx = trend.days.length - 1;
  if (lastIdx < 0 || trend.keys.length === 0) {
    return (
      <Panel
        title={t("聪明钱敞口 · 按品类")}
        className="hd-cat-trend"
        caveat={caveat}
      >
        <PanelEmpty>
          {t("还没有按天的持仓存档：每天第一次快照之后就有第一格。")}
        </PanelEmpty>
      </Panel>
    );
  }

  const keys = trend.keys;
  const lastTotal = slotTotal(trend.values, lastIdx) ?? 0;
  const legend: LegendItem[] = keys.map((k, i) => {
    const v = trend.values[i][lastIdx] ?? 0;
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
        values: trend.values[i],
        color: layerColor(k, i),
        label: name(k),
      })),
    },
  ];

  return (
    <Panel
      actions
      title={t("聪明钱敞口 · 按品类")}
      className="hd-cat-trend"
      caveat={caveat}
      tools={tools}
      note={
        <div>
          {t("按天存档从 {date} 起，{n} 天。", {
            date: dateText(slots[0].t0),
            n: trend.days.length,
          })}
        </div>
      }
    >
      <ChartLegend
        items={legend}
        note={t("{date} 合计 {v}", {
          date: dateText(slots[lastIdx].t0),
          v: usdShort(lastTotal),
        })}
      />
      <div className="lag-chart">
        <TimePanes
          from={slots[0].t0}
          to={slots[lastIdx].t1}
          slots={slots}
          panes={panes}
          padL={56}
          tipInside
          tickSteps={[1, 2, 7, 14, 30]}
          tickLabel={(i) => dateText(slots[i].t0)}
          ariaLabel={t(
            "聪明钱敞口按品类的堆叠面积，一天一格。用左右方向键逐格查看。",
          )}
          tip={(i) => {
            const total = slotTotal(trend.values, i);
            return (
              <>
                <div className="lag-tip__value">
                  {`${dateText(slots[i].t0)} (UTC)`}
                </div>
                {keys.map((k, j) => {
                  const v = trend.values[j][i];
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
                  <b>{total == null ? t("那天没有存档") : usdShort(total)}</b>
                </div>
              </>
            );
          }}
        />
      </div>
    </Panel>
  );
}
