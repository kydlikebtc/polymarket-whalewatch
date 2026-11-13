"use client";

import type { ReactNode } from "react";
import type { HomeKpiTrend, WhaleHour } from "../../lib/kpiTrend";
import { CALENDAR_WINDOW_SEC } from "../../lib/overviewRules";
import { TimePanes, type TimePane } from "../charts/TimePanes";
import {
  lastPointIn,
  type Slot,
  type TimePoint,
} from "../charts/timePanesGeometry";
import { count, signedUsdShort, usdShort } from "../format";

// 指标条下面的小走势(图表化 V3,2026-11-13)。读数由页面给(首页是 /api/overview 的
// trend,品类页是 /api/category 的 detail.trend,未平仓量页是 /api/oi 的 global.recent;
// 数法写在 lib/kpiTrend.ts 的文件头),这里只把它摊成 TimePanes 的小走势:
//
//   - LevelSpark:一个读数随时间的线(未平仓量、24h 成交合计),下面垫浅灰。读数停了线就
//     停在那一刻,没读到的地方断开。
//   - WhaleSpark:每个整点小时一根灰柱(大单成交);没读全的小时(包括还没走完的这一小时)
//     画浅,是下限;没有读数的小时空着。
//   - SmartSpark:每小时一根正负柱(聪明钱净变动,加得多是绿、减得多是红)。只在首页。
//   - EndingSpark:往后数,每小时要截止或开赛的市场一根灰柱。只在首页。
//
// 横轴都是 25 个整点小时:前 24 个加上还没走完的这一小时(未来 24 小时那条往后数)。悬停、
// 点按、方向键看某一小时;提示框写那一小时的读数,时刻是访客自己的时区,不是今天的写
// 「昨天」「明天」(往前 24 小时和往后 24 小时都会跨一次零点)。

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

const blank = () => "";

/** 读数的间隔:全站未平仓量 10 分钟一格,整点合计一小时一格。 */
export const TEN_MINUTES = 600;
export const ONE_HOUR = 3600;

/** 小时段横轴:from 起 hours 个整点小时。 */
export interface SparkAxis {
  from: number;
  hours: number;
}

/** 现在所在的整点往前 24 小时起、25 个小时的横轴(和 lib/kpiTrend.ts 的 from 一样)。 */
export function dayAxis(nowSec: number): SparkAxis {
  return { from: Math.floor(nowSec / HOUR) * HOUR - 24 * HOUR, hours: 25 };
}

/**
 * 一个读数的线:values[i] 是 start + i × step 那一格的读数(没读数是 null),now 是接在最后
 * 的那个读数(比如这一轮快照的合计)。step 是一小时的,没读数的段写「这个整点没有拍到」。
 */
export function LevelSpark({
  axis,
  start,
  step,
  values,
  now = null,
  label,
  name,
  ctx,
}: {
  axis: SparkAxis;
  start: number;
  step: number;
  values: readonly (number | null)[];
  now?: { at: number; value: number } | null;
  /** 读屏念的图名。 */
  label: string;
  /** 提示框里那一行的名字。 */
  name: string;
  ctx: SparkCtx;
}) {
  const { t } = ctx;
  const when = stamps(ctx);
  const points: (TimePoint | null)[] = values.map((v, i) =>
    v == null ? null : { t: start + i * step, v },
  );
  if (now) points.push({ t: now.at, v: now.value });
  const sl = slots(axis.from, axis.hours);
  const to = axis.from + axis.hours * HOUR;
  if (!points.some((p) => p != null && p.t >= axis.from && p.t <= to)) {
    return null;
  }
  const hourly = step >= HOUR;
  return (
    <Spark
      from={axis.from}
      sl={sl}
      label={label}
      pane={{
        kind: "line",
        h: H,
        axis: blank,
        series: [{ points, width: 1.5, opacity: 0.75, fill: true }],
      }}
      tip={(i) => {
        const pt = lastPointIn(points, sl[i].t0, sl[i].t1);
        return pt ? (
          <>
            <div>{when.at(pt.t)}</div>
            <div className="tp-tip__row">
              {name}
              <b>{usdShort(pt.v)}</b>
            </div>
          </>
        ) : hourly ? (
          <>
            <div>{when.at(sl[i].t0)}</div>
            <div className="faint">{t("这个整点没有拍到")}</div>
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

/** 每个整点小时的大单:hours[i] 是 axis.from 起第 i 个小时;没有读数是 null。 */
export function WhaleSpark({
  axis,
  hours,
  label,
  ctx,
}: {
  axis: SparkAxis;
  hours: readonly (WhaleHour | null)[];
  label: string;
  ctx: SparkCtx;
}) {
  const { t, nowSec } = ctx;
  const when = stamps(ctx);
  if (!hours.some((h) => h != null)) return null;
  const sl = slots(axis.from, axis.hours, (i) => ({
    partial: hours[i] != null && !hours[i]!.whole,
  }));
  return (
    <Spark
      from={axis.from}
      sl={sl}
      label={label}
      pane={{
        kind: "bars",
        h: H,
        axis: blank,
        values: sl.map((_, i) => hours[i]?.usd ?? null),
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
                    {sl[i].t1 > nowSec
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
        axis: blank,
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
      pane={{ kind: "bars", h: H, axis: blank, values: e.hours }}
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
