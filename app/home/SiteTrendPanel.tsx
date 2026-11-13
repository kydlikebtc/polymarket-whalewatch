"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SiteTrend } from "../../lib/siteTrend";
import { TimePanes, type TimePane } from "../charts/TimePanes";
import { DASH, pctChange, signedUsdShort, usdShort } from "../format";
import { useLang } from "../i18n";
import { Toned } from "../markets/marketColumns";
import { browserDays } from "../oi/oiView";
import { InlineLoadError, Segmented } from "../ui";
import { Panel, PanelEmpty } from "./Panel";
import {
  defaultTrendRange,
  lowerBound,
  midnightSlots,
  TREND_RANGES,
  trendModel,
  trendSince,
  trendSummary,
  type Coverage,
  type TrendRange,
  type TrendSlot,
} from "./siteTrendView";

// 首页「全站走势」(图表化 V6,2026-11-13;脑暴里叫「全站脉搏」,和导航里的「市场脉搏」
// 撞名,所以改了):三格上下排、共用一条时间轴和一条悬停竖条(TimePanes),
//   - 全站未平仓量(线,下面垫浅灰,线头标最新的数);
//   - 成交(灰柱,一小时或一天一根);
//   - 大单净买入(以 0 为轴的正负柱,绿是买得多、红是卖得多)。
// 看多久(近 24 小时 / 近 7 天 / 近 30 天)是这一块自己的状态,不进地址栏;没点过就跟着
// 默认走(记录满 3 天以后从近 24 小时换成近 7 天)。数全是全站的,不跟顶上的筛选条走。
//
// 它自己拉 /api/site-trend(读数最快 5 分钟换一次,服务端缓存 60 秒),一分钟一次,标签页
// 在后台时不拉;拉不到就留着上一份、挂一条错误。图模型在 ./siteTrendView.ts(有测试)。

const REFRESH_MS = 60_000;
/** 未平仓量的变化不到 0.05% 算持平(同指标条)。 */
const FLAT_PCT = 0.0005;
/** 净买入四舍五入到整美元以后是 0 算持平。 */
const FLAT_USD = 0.5;

type T = (zh: string, params?: Record<string, string | number>) => string;

function rangeLabel(r: TrendRange, t: T): string {
  if (r === "1d") return t("近 24 小时");
  if (r === "7d") return t("近 7 天");
  return t("近 30 天");
}

export function SiteTrendPanel({ locale }: { locale: string }) {
  const { t } = useLang();
  const [d, setD] = useState<SiteTrend | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<TrendRange | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const res = await fetch("/api/site-trend");
      const j = (await res.json()) as SiteTrend & { error?: string };
      if (!res.ok || j.error) throw new Error(j.error ?? `HTTP ${res.status}`);
      if (mine !== seq.current) return;
      setD(j);
      setError(null);
    } catch (e) {
      if (mine !== seq.current) return;
      // 留着上一份,只把错误挂出来。
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [load]);

  const since = d ? trendSince(d) : null;
  const range = picked ?? defaultTrendRange(since, d?.nowSec ?? 0);
  const m = useMemo(
    () => (d ? trendModel(d, range, browserDays) : null),
    [d, range],
  );
  const tz = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
    } catch {
      return null;
    }
  }, []);

  const thisYear = new Date((d?.nowSec ?? 0) * 1000).getFullYear();
  const shortDate = (sec: number): string =>
    new Date(sec * 1000).toLocaleDateString(locale, {
      month: "numeric",
      day: "numeric",
    });
  const dateText = (sec: number): string => {
    const dt = new Date(sec * 1000);
    return dt.toLocaleDateString(locale, {
      ...(dt.getFullYear() !== thisYear ? { year: "numeric" } : {}),
      month: "numeric",
      day: "numeric",
      weekday: "short",
    });
  };
  const hourText = (sec: number): string =>
    new Date(sec * 1000).toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

  const tools = (
    <Segmented<TrendRange>
      ariaLabel={t("看多久")}
      options={TREND_RANGES.map((r) => ({ label: rangeLabel(r, t), value: r }))}
      value={range}
      onChange={setPicked}
    />
  );

  const caveat = (
    <>
      <p>
        {t(
          "全站未平仓量是 Polymarket 给的全站读数（所有市场），每 10 分钟读一次，和未平仓量页的走势图是同一份。",
        )}
      </p>
      <p>
        {t(
          "成交只算行情快照里的市场（成交最大的 1,000 个）：每个市场这一小时的累计成交减上一小时的，加起来。刚进前 1,000 的市场头一个小时减不了，所以比 Polymarket 全站的成交小；还没走完的这一小时算到最新一轮快照为止。",
        )}
      </p>
      <p>
        {t(
          "大单净买入是单笔 $2,000 以上的主动买入减主动卖出，和指标条上的「大单成交」是同一批成交。买哪一边都算买入：买 No 也是买入。",
        )}
      </p>
      <p>
        {t(
          "「近 24 小时」「近 7 天」一小时一段，「近 30 天」一天一段，按这台设备的时区分日子。三样都是全站的数，不跟顶上的筛选条走。只是读数，不是信号。",
        )}
      </p>
    </>
  );

  const loading = !d && !error;
  const empty = d != null && since == null;
  if (!m || empty) {
    return (
      <Panel
        title={t("全站走势")}
        className="ov-panel--trend"
        tools={tools}
        caveat={caveat}
      >
        {error ? (
          <InlineLoadError error={error} onRetry={() => void load()} />
        ) : null}
        {loading ? (
          <PanelEmpty>{t("加载中…")}</PanelEmpty>
        ) : empty ? (
          <PanelEmpty>
            {t(
              "还没有读数。引擎每 10 分钟读一次全站未平仓量、每 5 分钟存一轮行情快照，过了整点这里就有柱了。",
            )}
          </PanelEmpty>
        ) : null}
      </Panel>
    );
  }

  const hourly = m.unit === "hour";
  const s = trendSummary(m);
  const oiChange =
    s.oiFirst && s.oiLast && s.oiFirst.t < s.oiLast.t
      ? s.oiLast.v - s.oiFirst.v
      : null;
  const anyPartial = m.slots.some((x) => x.partial);
  const anyMissing = m.slots.some((x) => x.missing);
  const latest = d?.oi.latest ?? null;

  const panes: TimePane[] = [
    {
      kind: "line",
      h: 150,
      hNarrow: 110,
      label: t("全站未平仓量"),
      axis: usdShort,
      series: [
        {
          points: m.oiLine,
          fill: true,
          opacity: 0.75,
          label: s.oiLast ? usdShort(s.oiLast.v) : undefined,
        },
      ],
    },
    {
      kind: "bars",
      h: 76,
      hNarrow: 56,
      label: hourly ? t("每小时成交") : t("每天成交"),
      axis: usdShort,
      values: m.slots.map((x) => x.vol.value),
    },
    {
      kind: "diverging",
      h: 76,
      hNarrow: 56,
      label: t("大单净买入（≥ $2k）"),
      axis: signedUsdShort,
      values: m.slots.map((x) =>
        x.whale.buy != null && x.whale.sell != null
          ? x.whale.buy - x.whale.sell
          : null,
      ),
    },
  ];

  const head = (x: TrendSlot): string => {
    if (hourly) {
      const span = `${shortDate(x.t0)} ${hourText(x.t0)}–${hourText(x.t1)}`;
      return x.open ? t("{head}（还没走完）", { head: span }) : span;
    }
    return x.open
      ? t("{head}（今天，还没过完）", { head: dateText(x.t0) })
      : dateText(x.t0);
  };
  /** 一格没有数的时候说为什么:还没开始记,还是没读到。 */
  const why = (c: Coverage): string =>
    c.span === 0 ? t("本站这时候还没开始记录") : t("没有读数");
  /** 下限是怎么来的。 */
  const lowerWhy = (x: TrendSlot, c: Coverage): string | null => {
    if (!lowerBound(c)) return null;
    if (hourly) {
      return x.open
        ? t("这一小时还没走完，是下限")
        : t("这一小时只读到一部分，是下限");
    }
    if (x.open && c.read === c.span && c.before === 0 && c.short <= 1) {
      return t("今天还没过完，是下限");
    }
    return t("读全了 {r} / {n} 个小时，是下限", {
      r: c.read - c.short,
      n: c.span + c.before,
    });
  };

  const sinceNote =
    since != null && since > m.from
      ? t("本站从 {date} 起记录，更早的没有存。", {
          date: `${shortDate(since)} ${hourText(since)}`,
        })
      : null;
  const legend = t(
    "线是全站未平仓量；灰柱是成交；绿柱、红柱是大单买得多、卖得多。",
  );

  return (
    <Panel
      actions
      title={t("全站走势")}
      className="ov-panel--trend"
      tools={tools}
      caveat={caveat}
      note={
        <>
          <div>
            {legend}
            {anyPartial
              ? ` ${t("浅色的柱是下限：那一段还没走完，或者有小时没读全。")}`
              : null}
            {anyMissing
              ? ` ${t("灰底那一段什么都没读到：断开，不补 0。")}`
              : null}
          </div>
          {sinceNote ? <div>{sinceNote}</div> : null}
          {!hourly && tz ? (
            <div>{t("按这台设备的时区（{tz}）分日子。", { tz })}</div>
          ) : null}
        </>
      }
    >
      {error ? (
        <InlineLoadError error={error} onRetry={() => void load()} />
      ) : null}
      <div className="lag-summary">
        <span>
          {t("未平仓量")} <b>{latest ? usdShort(latest.value) : DASH}</b>
          {oiChange != null && s.oiFirst ? (
            <>
              {t("，这一段")}{" "}
              <Toned
                value={oiChange / s.oiFirst.v}
                dead={FLAT_PCT}
                text={t("{usd}（{pct}）", {
                  usd: signedUsdShort(oiChange),
                  pct: pctChange(oiChange / s.oiFirst.v),
                })}
              />
            </>
          ) : null}
        </span>
        <span>
          {t("这一段成交")}{" "}
          <b>
            {s.vol == null
              ? DASH
              : s.volLower
                ? `≥ ${usdShort(s.vol)}`
                : usdShort(s.vol)}
          </b>
        </span>
        <span>
          {t("大单净买入")}{" "}
          {s.buy == null || s.sell == null ? (
            <b>{DASH}</b>
          ) : (
            <>
              <Toned
                value={s.buy - s.sell}
                dead={FLAT_USD}
                text={signedUsdShort(s.buy - s.sell)}
              />{" "}
              {t("（买 {b} · 卖 {s}）", {
                b: usdShort(s.buy),
                s: usdShort(s.sell),
              })}
            </>
          )}
        </span>
        {latest?.stale ? (
          <span style={{ color: "var(--ww-warn)" }}>
            {t("未平仓量读数停在 {time}", { time: hourText(latest.at) })}
          </span>
        ) : null}
      </div>
      <TimePanes
        from={m.from}
        to={m.to}
        slots={m.slots}
        panes={panes}
        ariaLabel={t(
          "全站走势，{range}：全站未平仓量、成交、大单净买入。用左右方向键逐段查看。",
          { range: rangeLabel(m.range, t) },
        )}
        tickSteps={hourly ? [1, 2, 3, 6, 12] : [1, 2, 3, 5, 7, 14]}
        ticks={range === "7d" ? midnightSlots(m, browserDays) : undefined}
        tickLabel={(i) => {
          const x = m.slots[i];
          if (!hourly) return shortDate(x.t0);
          // 近 7 天:写的是 0 点所在那一小时,标它是哪一天。
          return range === "7d"
            ? shortDate(browserDays.start(x.t1 - 1))
            : hourText(x.t0);
        }}
        tip={(i) => {
          const x = m.slots[i];
          const net =
            x.whale.buy != null && x.whale.sell != null
              ? x.whale.buy - x.whale.sell
              : null;
          const volLower = lowerWhy(x, x.vol);
          const whaleLower = lowerWhy(x, x.whale);
          return (
            <>
              <div className="lag-tip__value">{head(x)}</div>
              <div className="tp-tip__row">
                {t("全站未平仓量")}
                <b>{x.oi ? usdShort(x.oi.v) : DASH}</b>
              </div>
              <div className="tp-tip__row">
                {t("成交")}
                <b>
                  {x.vol.value == null
                    ? why(x.vol)
                    : volLower
                      ? `≥ ${usdShort(x.vol.value)}`
                      : usdShort(x.vol.value)}
                </b>
              </div>
              <div className="tp-tip__row">
                {t("大单净买入")}
                <b>{net == null ? why(x.whale) : signedUsdShort(net)}</b>
              </div>
              {x.whale.buy != null && x.whale.sell != null ? (
                <div className="tp-tip__row">
                  {t("大单 买 / 卖")}
                  <b>
                    {usdShort(x.whale.buy)} / {usdShort(x.whale.sell)}
                  </b>
                </div>
              ) : null}
              {volLower || whaleLower ? (
                <div className="faint">
                  {volLower === whaleLower
                    ? volLower
                    : [
                        volLower ? t("成交：{why}", { why: volLower }) : null,
                        whaleLower
                          ? t("大单：{why}", { why: whaleLower })
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                </div>
              ) : null}
              {x.missing ? (
                <div className="faint">{t("这一段什么都没读到")}</div>
              ) : null}
            </>
          );
        }}
      />
    </Panel>
  );
}
