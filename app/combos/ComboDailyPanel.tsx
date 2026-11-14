"use client";

import { useMemo } from "react";
import type { ComboDaily } from "../../lib/comboDaily";
import { TimePanes, type TimePane } from "../charts/TimePanes";
import { count, usdShort } from "../format";
import { Panel } from "../home/Panel";
import { useLang } from "../i18n";

// 组合单雷达的「每天的组合单买入」(图表化 V27,2026-11-14):指标条下面两格柱子,上一格每天
// 几笔、下一格每天多少钱,一格一个纵轴,共用横轴和十字线。数在 /api/combos 的 daily
// (lib/comboDaily.ts):收录的全部买入(≥ $1,000),和指标条的「近 24 小时」同一个口径,不跟筛选
// 走。第一天和今天只收了一部分,画浅。只是展示。

const DAY_SEC = 86_400;
const dayStart = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 1000;

export function ComboDailyPanel({
  daily,
  minUsd,
}: {
  daily: ComboDaily;
  /** 收录门槛(美元)。 */
  minUsd: number;
}) {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const partial = useMemo(() => new Set(daily.partial), [daily.partial]);
  const slots = useMemo(
    () =>
      daily.days.map((d, i) => {
        const t0 = dayStart(d);
        return { t0, t1: t0 + DAY_SEC, partial: partial.has(i) };
      }),
    [daily.days, partial],
  );
  const n = daily.days.length;
  if (n === 0) return null;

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
  const totalFills = daily.fills.reduce((a, b) => a + b, 0);
  const totalUsd = daily.usd.reduce((a, b) => a + b, 0);
  const wholeCount = (v: number): string =>
    Number.isInteger(v) ? count(v) : "";

  const panes: TimePane[] = [
    {
      kind: "bars",
      label: t("笔数"),
      h: 110,
      hNarrow: 90,
      values: daily.fills,
      axis: wholeCount,
    },
    {
      kind: "bars",
      label: t("金额"),
      h: 110,
      hNarrow: 90,
      values: daily.usd,
      axis: (v) => usdShort(v),
    },
  ];

  const caveat = (
    <>
      <p>
        {t(
          "每个 UTC 日一格：上面一格是那天收到的组合单买入有几笔，下面一格是加起来多少钱，一格一个纵轴。收的是金额 ≥ {min} 的买入，和上面「近 24 小时」同一个口径，不跟下面的筛选走。",
          { min: usdShort(minUsd) },
        )}
      </p>
      <p>
        {t(
          "成交留 90 天，所以最多画 90 天；从库里最早一笔画起。第一天（开始收或被清理切了一半）和今天（还没过完）只收了一部分，画浅，读数是下限。引擎停过的日子也会读少，图上分不出来。",
        )}
      </p>
      <p>{t("只是展示，不推送，不进信号和战绩。")}</p>
    </>
  );

  return (
    <Panel
      actions
      title={t("每天的组合单买入")}
      className="combo-daily"
      caveat={caveat}
      tools={
        <span className="scan-bubbles__scope">
          {t("{n} 天 · {k} 笔 · {usd}", {
            n,
            k: count(totalFills),
            usd: usdShort(totalUsd),
          })}
        </span>
      }
      note={
        <div>
          {t("从 {date} 起，第一天和今天只收了一部分，画浅。", {
            date: dateText(slots[0].t0),
          })}
        </div>
      }
    >
      <div className="lag-chart">
        <TimePanes
          from={slots[0].t0}
          to={slots[n - 1].t1}
          slots={slots}
          panes={panes}
          padL={52}
          tipInside
          tickSteps={[1, 2, 7, 14, 30]}
          tickLabel={(i) => dateText(slots[i].t0)}
          ariaLabel={t(
            "每天的组合单买入：上面一格是笔数，下面一格是金额，一天一格。用左右方向键逐格查看。",
          )}
          tip={(i) => (
            <>
              <div className="lag-tip__value">
                {`${dateText(slots[i].t0)} (UTC)`}
                {slots[i].partial ? ` · ${t("只收了一部分")}` : ""}
              </div>
              <div className="tp-tip__row">
                {t("笔数")}
                <b>{count(daily.fills[i])}</b>
              </div>
              <div className="tp-tip__row">
                {t("金额")}
                <b>${Math.round(daily.usd[i]).toLocaleString("en-US")}</b>
              </div>
              <div className="tp-tip__row">
                {t("钱包")}
                <b>{count(daily.wallets[i])}</b>
              </div>
            </>
          )}
        />
      </div>
    </Panel>
  );
}
