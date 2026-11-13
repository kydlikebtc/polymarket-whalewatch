"use client";

import type { ReactNode } from "react";
import type { HomeKpiTrend } from "../../lib/kpiTrend";
import { CALENDAR_WINDOW_SEC } from "../../lib/overviewRules";
import { TimePanes, type TimePane } from "../charts/TimePanes";
import {
  lastPointIn,
  type Slot,
  type TimePoint,
} from "../charts/timePanesGeometry";
import { count, signedUsdShort, usdShort } from "../format";

// 首页指标条下面的小走势(图表化 V3,2026-11-13)。读数从 /api/overview 的 trend 来
// (lib/kpiTrend.ts,每条的数法写在那个文件头),这里只把它摊成 TimePanes 的小走势:
//
//   - 全站未平仓量、24h 成交合计:一条正文色的线,下面垫浅灰。读数停了线就停在那一刻。
//   - 大单成交:每个整点小时一根灰柱;没读全的小时(包括还没走完的这一小时)画浅,是下限;
//     没有读数的小时空着。
//   - 聪明钱净变动:每小时一根正负柱(加得多是绿、减得多是红)。
//   - 未来 24 小时:往后数,每小时要截止或开赛的市场一根灰柱。
//
// 悬停、点按、方向键看某一小时;提示框写那一小时的读数,时刻是访客自己的时区,不是今天
// 的写「昨天」「明天」(往前 24 小时和往后 24 小时都会跨一次零点)。图都是全站的,不跟
// 筛选走(和上面的数一样)。

const H = 30;
const HOUR = 3600;

type T = (zh: string, params?: Record<string, string | number>) => string;

/** 每条小走势都要的:翻译、写时刻、这份读数的生成时刻。 */
export interface SparkCtx {
  t: T;
  clock: (sec: number) => string;
  /** /api/overview 的 nowSec:「今天」按它算,未来 24 小时的窗口从它起。 */
  nowSec: number;
}

/** 访客时区里的第几天(只拿来比两天差几天)。 */
function localDay(sec: number): number {
  const d = new Date(sec * 1000);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
}

/** 时刻(和一段时刻)前面按需要加「昨天」「明天」。 */
function stamps({ t, clock, nowSec }: SparkCtx) {
  const today = localDay(nowSec);
  const day = (sec: number): string => {
    const diff = localDay(sec) - today;
    return diff === -1 ? `${t("昨天")} ` : diff === 1 ? `${t("明天")} ` : "";
  };
  return {
    at: (sec: number): string => `${day(sec)}${clock(sec)}`,
    span: (t0: number, t1: number): string =>
      `${day(t0)}${clock(t0)}–${clock(t1)}`,
  };
}

function slots(
  from: number,
  n: number,
  flag?: (i: number) => Partial<Slot>,
): Slot[] {
  return Array.from({ length: n }, (_, i) => ({
    t0: from + i * HOUR,
    t1: from + (i + 1) * HOUR,
    ...(flag ? flag(i) : null),
  }));
}

function Spark({
  from,
  sl,
  pane,
  label,
  tip,
}: {
  from: number;
  sl: Slot[];
  pane: TimePane;
  label: string;
  tip: (i: number) => ReactNode;
}) {
  return (
    <TimePanes
      spark
      from={from}
      to={from + sl.length * HOUR}
      slots={sl}
      panes={[pane]}
      ariaLabel={label}
      tip={tip}
    />
  );
}

const axis = () => "";

export function OiSpark({
  trend,
  ctx,
}: {
  trend: HomeKpiTrend;
  ctx: SparkCtx;
}) {
  const { t } = ctx;
  const when = stamps(ctx);
  const points: (TimePoint | null)[] = trend.oi.map((v, i) =>
    v == null ? null : { t: trend.from + i * 600, v },
  );
  if (!points.some((p) => p != null)) return null;
  const sl = slots(trend.from, 25);
  return (
    <Spark
      from={trend.from}
      sl={sl}
      label={t("全站未平仓量近 24 小时的走势")}
      pane={{
        kind: "line",
        h: H,
        axis,
        series: [{ points, width: 1.5, opacity: 0.75, fill: true }],
      }}
      tip={(i) => {
        const pt = lastPointIn(points, sl[i].t0, sl[i].t1);
        return pt ? (
          <>
            <div>{when.at(pt.t)}</div>
            <div className="tp-tip__row">
              {t("全站未平仓量")}
              <b>{usdShort(pt.v)}</b>
            </div>
          </>
        ) : (
          <>
            <div>{when.span(sl[i].t0, sl[i].t1)}</div>
            <div className="faint">{t("这一小时没有读数")}</div>
          </>
        );
      }}
    />
  );
}

export function Vol24Spark({
  trend,
  now,
  ctx,
}: {
  trend: HomeKpiTrend;
  /** 这一轮快照的合计(指标条上那个数)和它的时刻;没有是 null。 */
  now: { at: number; value: number } | null;
  ctx: SparkCtx;
}) {
  const { t } = ctx;
  const when = stamps(ctx);
  const points: (TimePoint | null)[] = trend.vol24.map((v, i) =>
    v == null ? null : { t: trend.from + i * HOUR, v },
  );
  if (now) points.push({ t: now.at, v: now.value });
  if (!points.some((p) => p != null)) return null;
  const sl = slots(trend.from, 25);
  return (
    <Spark
      from={trend.from}
      sl={sl}
      label={t("24h 成交合计近 24 小时的走势")}
      pane={{
        kind: "line",
        h: H,
        axis,
        series: [{ points, width: 1.5, opacity: 0.75, fill: true }],
      }}
      tip={(i) => {
        const pt = lastPointIn(points, sl[i].t0, sl[i].t1);
        return pt ? (
          <>
            <div>{when.at(pt.t)}</div>
            <div className="tp-tip__row">
              {t("24h 成交合计")}
              <b>{usdShort(pt.v)}</b>
            </div>
          </>
        ) : (
          <>
            <div>{when.at(sl[i].t0)}</div>
            <div className="faint">{t("这个整点没有拍到")}</div>
          </>
        );
      }}
    />
  );
}

export function WhaleSpark({
  trend,
  ctx,
}: {
  trend: HomeKpiTrend;
  ctx: SparkCtx;
}) {
  const { t } = ctx;
  const when = stamps(ctx);
  const hours = trend.whale;
  if (!hours.some((h) => h != null)) return null;
  const last = hours.length - 1;
  const sl = slots(trend.from, hours.length, (i) => ({
    partial: hours[i] != null && !hours[i]!.whole,
  }));
  return (
    <Spark
      from={trend.from}
      sl={sl}
      label={t("大单成交每小时的合计")}
      pane={{
        kind: "bars",
        h: H,
        axis,
        values: hours.map((h) => (h == null ? null : h.usd)),
      }}
      tip={(i) => {
        const h = hours[i];
        return (
          <>
            <div>{when.span(sl[i].t0, sl[i].t1)}</div>
            {h ? (
              <>
                <div className="tp-tip__row">
                  {t("大单合计")}
                  <b>{usdShort(h.usd)}</b>
                </div>
                <div className="tp-tip__row">
                  {t("笔数")}
                  <b>{count(h.fills)}</b>
                </div>
                {h.whole ? null : (
                  <div className="faint">
                    {i === last
                      ? t("这一小时还没走完")
                      : t("这一小时没读全，是下限")}
                  </div>
                )}
              </>
            ) : (
              <div className="faint">{t("这一小时没有读数")}</div>
            )}
          </>
        );
      }}
    />
  );
}

export function SmartSpark({
  trend,
  ctx,
}: {
  trend: HomeKpiTrend;
  ctx: SparkCtx;
}) {
  const { t } = ctx;
  const when = stamps(ctx);
  const s = trend.smart;
  if (!s || !s.hours.some((h) => h != null)) return null;
  const sl = slots(s.from, s.hours.length);
  return (
    <Spark
      from={s.from}
      sl={sl}
      label={t("聪明钱每小时的净变动")}
      pane={{
        kind: "diverging",
        h: H,
        axis,
        values: s.hours.map((h) => (h == null ? null : h.net)),
      }}
      tip={(i) => {
        const h = s.hours[i];
        const t0 = Math.max(sl[i].t0, s.since);
        const t1 = Math.min(sl[i].t1, s.through);
        return (
          <>
            <div>{when.span(t0, t1)}</div>
            {h ? (
              <>
                <div className="tp-tip__row">
                  {t("净变动")}
                  <b>{signedUsdShort(h.net)}</b>
                </div>
                <div className="tp-tip__row">
                  {t("笔数")}
                  <b>{count(h.moves)}</b>
                </div>
              </>
            ) : (
              <div className="faint">{t("没有记下 $1,000 以上的变动")}</div>
            )}
          </>
        );
      }}
    />
  );
}

export function EndingSpark({
  trend,
  ctx,
}: {
  trend: HomeKpiTrend;
  ctx: SparkCtx;
}) {
  const { t, nowSec } = ctx;
  const when = stamps(ctx);
  const e = trend.ending;
  if (!e || !e.hours.some((n) => n > 0)) return null;
  const last = e.hours.length - 1;
  // 头尾两个小时只有一部分在窗口里:画浅。
  const sl = slots(e.from, e.hours.length, (i) => ({
    partial: i === 0 || i === last,
  }));
  return (
    <Spark
      from={e.from}
      sl={sl}
      label={t("未来 24 小时每小时截止或开赛的市场")}
      pane={{ kind: "bars", h: H, axis, values: e.hours }}
      tip={(i) => {
        const t0 = Math.max(sl[i].t0, nowSec);
        const t1 = Math.min(sl[i].t1, nowSec + CALENDAR_WINDOW_SEC);
        return (
          <>
            <div>{when.span(t0, t1)}</div>
            <div className="tp-tip__row">
              {t("截止或开赛")}
              <b>{t("{n} 个市场", { n: count(e.hours[i]) })}</b>
            </div>
          </>
        );
      }}
    />
  );
}
