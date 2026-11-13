"use client";

import { useMemo } from "react";
import type { CalendarWaveItem } from "../../lib/calendarBoard";
import {
  CALENDAR_PAGE_DAYS,
  CALENDAR_WAVE_DAYS,
} from "../../lib/calendarRules";
import { ChartLegend, type LegendItem } from "../charts/ChartLegend";
import { TimePanes, type TimePane } from "../charts/TimePanes";
import { count, usdShort } from "../format";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { layerColor, slotTotal } from "../oi/catStackView";
import { catLabelFineT } from "../ui";
import { calendarWave } from "./calendarWave";

// 日历顶上的「结算潮」(图表化 V13,2026-11-13;Coinglass「期权到期分布」的对应物):往后 30 天
// 每天截止或开赛的事件的未平仓量,按品类堆。按访客的天分,一天的数和表里那一天「未平仓量」
// 那一列加起来一样(同一个按事件并的算法)。点一根柱子(手指点两下)把下面的表筛到那一天;
// 表只列 7 天,更远的只看。不跟筛选条走:这是全站的分布。模型在 ./calendarWave.ts。只是展示。

export function CalendarWave({
  wave,
  nowSec,
  offsetMin,
  locale,
  dayLabel,
  onPickDay,
}: {
  wave: readonly CalendarWaveItem[];
  nowSec: number;
  offsetMin: number;
  locale: string;
  /** 和表上日期条同一个写法(今天、明天、11/16 周日)。 */
  dayLabel: (i: number) => string;
  /** 点了第 i 天(只给表里列着的那几天)。 */
  onPickDay: (i: number) => void;
}) {
  const { t } = useLang();
  const m = useMemo(
    () => calendarWave(wave, nowSec, offsetMin),
    [wave, nowSec, offsetMin],
  );
  const name = (key: string | null): string =>
    key == null ? t("其他") : catLabelFineT(t, key, null);
  const shortDate = (i: number): string =>
    new Date((m.slots[i].t0 + 43_200) * 1000).toLocaleDateString(locale, {
      month: "numeric",
      day: "numeric",
    });

  const caveat = (
    <>
      <p>
        {t(
          "往后 {n} 天，每天截止（比赛盘是开赛）的事件的未平仓量，按你这台设备的时区分天。一个事件同一天几个市场并成一份：有整个事件的未平仓量就用它，没有就把市场的加起来，和下面表里「未平仓量」那一列是同一个算法。",
          { n: CALENDAR_WAVE_DAYS },
        )}
      </p>
      <p>
        {t(
          "这 {n} 天未平仓量最多的 4 个品类各占一层，其余品类和没有品类的并成灰色的「其他」。只算这一轮行情快照里的市场（成交前 1,000 名，不含短周期盘），更小的市场不在里面；截止时间是写明的那个，结算往往更晚。",
          { n: CALENDAR_WAVE_DAYS },
        )}
      </p>
      <p>
        {t(
          "点一根柱子（手机上点两下）把下面的表筛到那一天；表只列 {d} 天，更远的只能在这里看。这张图是全站的分布，不跟筛选条走。只是展示，不进信号与战绩。",
          { d: CALENDAR_PAGE_DAYS },
        )}
      </p>
    </>
  );

  const total = m.values.reduce(
    (a, layer) => a + layer.reduce((s, v) => s + v, 0),
    0,
  );
  if (total <= 0) {
    return (
      <Panel title={t("结算潮")} className="cal-wave" caveat={caveat}>
        <PanelEmpty>
          {t("往后 {n} 天没有读得到未平仓量的截止或开赛。", {
            n: CALENDAR_WAVE_DAYS,
          })}
        </PanelEmpty>
      </Panel>
    );
  }

  const legend: LegendItem[] = m.keys.map((k, i) => ({
    label: (
      <>
        {name(k)} <b>{usdShort(m.values[i].reduce((s, v) => s + v, 0))}</b>
      </>
    ),
    color: layerColor(k, i),
    shape: "box",
  }));
  const panes: TimePane[] = [
    {
      kind: "stack",
      shape: "bars",
      h: 200,
      hNarrow: 150,
      axis: (v) => usdShort(v),
      series: m.keys.map((k, i) => ({
        values: m.values[i],
        color: layerColor(k, i),
        label: name(k),
      })),
    },
  ];
  const unknown = m.unknown.reduce((a, b) => a + b, 0);

  return (
    <Panel
      actions
      title={t("结算潮")}
      className="cal-wave"
      caveat={caveat}
      note={
        unknown > 0 ? (
          <div>
            {t("另有 {n} 个事件没有未平仓量读数，不在柱子里（表里照列）。", {
              n: count(unknown),
            })}
          </div>
        ) : undefined
      }
    >
      <ChartLegend
        items={legend}
        note={t("{n} 天合计 {v}", {
          n: CALENDAR_WAVE_DAYS,
          v: usdShort(total),
        })}
      />
      <TimePanes
        from={m.slots[0].t0}
        to={m.slots[m.slots.length - 1].t1}
        slots={m.slots}
        panes={panes}
        padL={56}
        tipInside
        tickSteps={[1, 2, 7, 14]}
        tickLabel={shortDate}
        ariaLabel={t(
          "结算潮：往后 {n} 天每天截止或开赛的事件的未平仓量，按品类堆叠。用左右方向键逐天查看，回车把下面的表筛到那一天。",
          { n: CALENDAR_WAVE_DAYS },
        )}
        onOpen={(i) => {
          if (i < CALENDAR_PAGE_DAYS) onPickDay(i);
        }}
        tip={(i) => {
          const sum = slotTotal(m.values, i) ?? 0;
          return (
            <>
              <div className="lag-tip__value">{dayLabel(i)}</div>
              {m.keys.map((k, j) =>
                m.values[j][i] > 0 ? (
                  <div className="tp-tip__row" key={k ?? "other"}>
                    <span className="cal-wave__tipname">
                      <span
                        className="cal-wave__sw"
                        style={{ background: layerColor(k, j) }}
                        aria-hidden
                      />
                      {name(k)}
                    </span>
                    <b>{usdShort(m.values[j][i])}</b>
                  </div>
                ) : null,
              )}
              <div className="tp-tip__row">
                {t("合计")}
                <b>{usdShort(sum)}</b>
              </div>
              <div className="tp-tip__row">
                {t("事件数")}
                <b>{count(m.events[i])}</b>
              </div>
              <div className="tp-tip__row">
                {i < CALENDAR_PAGE_DAYS
                  ? t("点一下把下面的表筛到这一天")
                  : t("表里只列 {d} 天", { d: CALENDAR_PAGE_DAYS })}
              </div>
            </>
          );
        }}
      />
    </Panel>
  );
}
