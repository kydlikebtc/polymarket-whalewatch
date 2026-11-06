"use client";

// 市场卡第 04 段「未平仓量走势」(第二轮 U5,2026-11-04)。数据在
// /api/market/[cid]/oi(lib/oiHistory.ts):引擎每天 UTC 0 点后读一次未平仓量,
// 留 35 天;这里画近 7 / 14 / 30 天。要回答的是「钱是持续进来,还是只有一天」。
//
// 两个窗格共用一条横轴,不画双纵轴:上面是未平仓量(一条中性色的线,点落在每天的
// 快照上,缺一天的读数就断开),下面是那天的价格变化(柱子落在两次快照之间那一天,
// 涨绿跌红)。悬停或方向键逐天看,下面的逐日表是同一份数据的文字版。
//
// 只是展示:不进信号与战绩。负风险盘的读数跟着价格动,照画,但不给读法。

import { useEffect, useState } from "react";
import type {
  OiHistory,
  OiHistoryDay,
  OiHistoryPoint,
  OiHistoryRangeSummary,
} from "../../../lib/oiHistory";
import {
  OI_FLAT_PCT,
  OI_MIN_CHANGE_USD,
  OI_SET_DAYS,
  type OiHistoryRange,
  type OiReading,
} from "../../../lib/oiRules";
import { useLang } from "../../i18n";
import { InlineLoadError, Segmented } from "../../ui";
import { useElementWidth } from "../../useElementWidth";
import { SectionBar } from "./SectionBar";

type T = ReturnType<typeof useLang>["t"];

const DAY_MS = 86_400_000;
const shift = (day: string, n: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS)
    .toISOString()
    .slice(0, 10);
const daysBetween = (a: string, b: string): number =>
  Math.round(
    (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS,
  );
/** 「11-02」:快照的日子按 UTC 写。 */
const mmdd = (day: string): string => day.slice(5);

const usd = (n: number): string =>
  `$${Math.round(Math.abs(n)).toLocaleString("en-US")}`;
const signedUsd = (n: number): string =>
  `${n > 0 ? "+" : n < 0 ? "−" : ""}${usd(n)}`;
const signedPct = (r: number): string => {
  const p = Math.abs(r) * 100;
  return `${r > 0 ? "+" : r < 0 ? "−" : ""}${p < 10 ? p.toFixed(1) : Math.round(p)}%`;
};
const cents = (p: number): string => `${+(p * 100).toFixed(1)}¢`;
const signedCents = (d: number): string =>
  `${d > 0 ? "+" : d < 0 ? "−" : ""}${+(Math.abs(d) * 100).toFixed(1)}¢`;
/** 纵轴刻度:$1.2M / $412k / $980。 */
function usdAxis(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6) return `$${+(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M`;
  if (a >= 1e3) return `$${+(a / 1e3).toFixed(a >= 1e5 ? 0 : 1)}k`;
  return `$${Math.round(a)}`;
}

const priceDelta = (d: OiHistoryDay | undefined): number | null =>
  d != null && d.priceFirst != null && d.priceLast != null
    ? d.priceLast - d.priceFirst
    : null;

// 读法是本站的分类,不是涨跌,不上色(与脉搏榜同一个写法);四个分支各写一次
// 直接调用,coverage 闸才扫得到。
function readingText(r: OiReading | null, t: T): string | null {
  if (r == null) return null;
  return r === "new_money"
    ? t("新钱进场")
    : r === "turnover"
      ? t("只是换手")
      : r === "outflow"
        ? t("资金撤出")
        : t("两者都有");
}

interface Win {
  range: OiHistoryRange;
  summary: OiHistoryRangeSummary;
  /** 区间里的交易日,fromDay … toDay。 */
  dayList: string[];
  /** 快照日在 [fromDay, toDay + 1] 的读数。 */
  points: OiHistoryPoint[];
  /** 区间里相邻两天都有读数的日子。 */
  days: Map<string, OiHistoryDay>;
}

function windowOf(h: OiHistory, range: OiHistoryRange): Win | null {
  const summary = h.ranges.find((r) => r.range === range);
  if (!summary) return null;
  const snapTo = shift(summary.toDay, 1);
  return {
    range,
    summary,
    dayList: Array.from({ length: range }, (_, i) => shift(summary.fromDay, i)),
    points: h.points.filter((p) => p.day >= summary.fromDay && p.day <= snapTo),
    days: new Map(
      h.days
        .filter((d) => d.day >= summary.fromDay && d.day <= summary.toDay)
        .map((d) => [d.day, d]),
    ),
  };
}

/**
 * 摆哪几档:7 天总有;更长的那档要这个市场的读数比上一档的起点还早,否则和上一
 * 档画出来一样(与复盘「数据不满 24 小时不给 24 小时档」同一个做法)。
 */
function rangeOptions(h: OiHistory): OiHistoryRange[] {
  const out: OiHistoryRange[] = [7];
  const first = h.firstSnapDay;
  if (first == null) return out;
  const from = (r: OiHistoryRange) =>
    h.ranges.find((x) => x.range === r)?.fromDay;
  const f7 = from(7);
  const f14 = from(14);
  if (f7 != null && first < f7) out.push(14);
  if (f14 != null && first < f14) out.push(30);
  return out;
}

const OI_H = 120;
const PRICE_H = 56;
const GAP = 24;
const PAD = { l: 56, r: 12, t: 10 };
const FONT = 11;

function OiChart({ h, w, t }: { h: OiHistory; w: Win; t: T }) {
  const [box, boxWidth] = useElementWidth();
  const [cursor, setCursor] = useState<number | null>(null);
  const W = Math.max(280, Math.round(boxWidth ?? 640));
  const n = w.dayList.length;
  const x0 = PAD.l;
  const x1 = W - PAD.r;
  const dayW = (x1 - x0) / n;
  // 快照 i(fromDay + i 那天 0 点后)落在第 i 条日界上;交易日 i 画在两条日界中间。
  const bx = (i: number) => x0 + i * dayW;
  const cx = (i: number) => x0 + (i + 0.5) * dayW;
  const snapIndex = (day: string) => daysBetween(w.summary.fromDay, day);

  // 上窗格:未平仓量。纵轴按区间里的最低、最高读数各留 8%,不从 0 起 —— 线图
  // 不需要零基线,从 0 起的话一天几个百分点的进出全压成一条平线;刻度写明实数。
  const yA0 = PAD.t;
  const yA1 = PAD.t + OI_H;
  const vals = w.points.map((p) => p.value);
  let lo = vals.length > 0 ? Math.min(...vals) : 0;
  let hi = vals.length > 0 ? Math.max(...vals) : 1;
  if (!(hi > lo)) {
    const pad = Math.max(1, Math.abs(hi) * 0.01);
    lo -= pad;
    hi += pad;
  }
  const padV = (hi - lo) * 0.08;
  lo = Math.max(0, lo - padV);
  hi += padV;
  const sy = (v: number) => yA1 - ((v - lo) / (hi - lo)) * OI_H;
  let line = "";
  let prev: OiHistoryPoint | null = null;
  for (const p of w.points) {
    const xy = `${bx(snapIndex(p.day)).toFixed(1)},${sy(p.value).toFixed(1)}`;
    line +=
      prev != null && shift(prev.day, 1) === p.day ? ` L${xy}` : ` M${xy}`;
    prev = p;
  }

  // 下窗格:那天的价格变化(第一笔到最后一笔 ≥$2k 成交),对称刻度,至少 ±2¢,
  // 免得几分钱的晃动被放大成满格。
  const yB0 = yA1 + GAP;
  const yB1 = yB0 + PRICE_H;
  const yMid = (yB0 + yB1) / 2;
  const deltas = w.dayList.map((d) => priceDelta(w.days.get(d)));
  const maxAbs = Math.max(0.02, ...deltas.map((d) => Math.abs(d ?? 0)));
  const by = (d: number) => yMid - (d / maxAbs) * (PRICE_H / 2);
  const barW = Math.max(2, Math.min(14, dayW * 0.55));
  const H = yB1 + FONT + 12;

  // 横轴:按宽度隔几天写一个日子,从最近一天往回数。
  const every = Math.max(1, Math.ceil((n * 44) / (x1 - x0)));
  const labelled = w.dayList
    .map((d, i) => ({ d, i }))
    .filter(({ i }) => (n - 1 - i) % every === 0);

  const dayAt = (clientX: number, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const frac = (((clientX - r.left) / r.width) * W - x0) / (x1 - x0);
    return Math.min(n - 1, Math.max(0, Math.floor(frac * n)));
  };

  const cur = cursor != null ? w.dayList[cursor] : null;
  const curDay = cur != null ? w.days.get(cur) : undefined;
  const half = Math.min(120, (x1 - x0) / 2);
  const tipLeft =
    cursor != null ? Math.min(Math.max(cx(cursor), x0 + half), x1 - half) : 0;
  const s = w.summary;

  return (
    <div className="lag-chart">
      <div
        ref={box}
        className="lag-chart__plot"
        role="group"
        tabIndex={0}
        aria-label={t(
          "近 {n} 天未平仓量：{change}，涨 {up} 天、跌 {down} 天。用左右方向键逐天查看。",
          {
            n: w.range,
            change: s.change == null ? "—" : signedUsd(s.change),
            up: s.upDays,
            down: s.downDays,
          },
        )}
        onPointerMove={(e) => setCursor(dayAt(e.clientX, e.currentTarget))}
        onPointerLeave={() => setCursor(null)}
        onFocus={() => setCursor((c) => c ?? n - 1)}
        onBlur={() => setCursor(null)}
        onKeyDown={(e) => {
          const base = cursor ?? n - 1;
          const next =
            e.key === "ArrowLeft"
              ? base - 1
              : e.key === "ArrowRight"
                ? base + 1
                : e.key === "Home"
                  ? 0
                  : e.key === "End"
                    ? n - 1
                    : null;
          if (next == null) return;
          e.preventDefault();
          setCursor(Math.min(n - 1, Math.max(0, next)));
        }}
      >
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden>
          {cursor != null && (
            <rect
              x={bx(cursor)}
              y={yA0}
              width={dayW}
              height={yB1 - yA0}
              fill="var(--ww-text)"
              opacity={0.06}
            />
          )}
          {/* 上窗格的顶线、底线:发丝网格。 */}
          <line x1={x0} x2={x1} y1={yA0} y2={yA0} stroke="var(--ww-gridline)" />
          <line x1={x0} x2={x1} y1={yA1} y2={yA1} stroke="var(--ww-border)" />
          <text
            x={x0 - 6}
            y={yA0 + 4}
            textAnchor="end"
            fontSize={FONT}
            fill="var(--ww-text-muted)"
          >
            {usdAxis(hi)}
          </text>
          <text
            x={x0 - 6}
            y={yA1}
            textAnchor="end"
            fontSize={FONT}
            fill="var(--ww-text-muted)"
          >
            {usdAxis(lo)}
          </text>
          <path
            d={line}
            fill="none"
            stroke="var(--ww-text)"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            opacity={0.75}
          />
          {w.points.map((p) => {
            const i = snapIndex(p.day);
            const hot = cursor != null && (i === cursor || i === cursor + 1);
            return (
              <circle
                key={p.day}
                cx={bx(i)}
                cy={sy(p.value)}
                r={hot ? 4.5 : 3}
                fill="var(--ww-text)"
                stroke="var(--ww-surface)"
                strokeWidth={2}
              />
            );
          })}

          {/* 下窗格:那天的价格变化。 */}
          <text x={x0} y={yB0 - 8} fontSize={FONT} fill="var(--ww-text-muted)">
            {h.outcome
              ? t("{o} 当天价格变化", { o: h.outcome })
              : t("当天价格变化")}
          </text>
          <line x1={x0} x2={x1} y1={yMid} y2={yMid} stroke="var(--ww-border)" />
          <text
            x={x0 - 6}
            y={yB0 + 8}
            textAnchor="end"
            fontSize={FONT}
            fill="var(--ww-text-muted)"
          >
            {signedCents(maxAbs)}
          </text>
          <text
            x={x0 - 6}
            y={yB1}
            textAnchor="end"
            fontSize={FONT}
            fill="var(--ww-text-muted)"
          >
            {signedCents(-maxAbs)}
          </text>
          {deltas.map((d, i) => {
            if (d == null) return null;
            const yv = by(d);
            const top = Math.min(yv, yMid);
            const hgt = Math.max(1.5, Math.abs(yv - yMid));
            return (
              <rect
                key={w.dayList[i]}
                x={cx(i) - barW / 2}
                y={d >= 0 ? top : yMid}
                width={barW}
                height={hgt}
                rx={Math.min(2, hgt / 2)}
                fill={
                  d > 0
                    ? "var(--ww-up)"
                    : d < 0
                      ? "var(--ww-down)"
                      : "var(--ww-text-muted)"
                }
              />
            );
          })}
          {labelled.map(({ d, i }) => (
            <text
              key={d}
              x={cx(i)}
              y={H - 2}
              textAnchor="middle"
              fontSize={FONT}
              fill="var(--ww-text-muted)"
            >
              {mmdd(d)}
            </text>
          ))}
        </svg>
        {cur != null && (
          <div
            className="lag-tip lag-tip--wide"
            role="status"
            style={{ left: tipLeft }}
          >
            <div className="lag-tip__value">{t("{d}（UTC）", { d: cur })}</div>
            {curDay ? (
              <>
                <div className="lag-tip__value">
                  {t("未平仓量 {a} → {b}", {
                    a: usd(curDay.oiStart),
                    b: usd(curDay.oiEnd),
                  })}
                </div>
                <div className="ds-hint">
                  {signedUsd(curDay.change)}
                  {curDay.changePct != null
                    ? t("（{p}）", { p: signedPct(curDay.changePct) })
                    : ""}
                  {curDay.volumeUsd != null
                    ? ` · ${t("当天成交 {v}", { v: usd(curDay.volumeUsd) })}`
                    : ` · ${t("当天成交还没聚合")}`}
                  {readingText(curDay.reading, t)
                    ? ` · ${readingText(curDay.reading, t)}`
                    : ""}
                </div>
                <div className="ds-hint">
                  {curDay.priceFirst != null && curDay.priceLast != null
                    ? t("{o} 价格 {a} → {b}", {
                        o: h.outcome ?? "",
                        a: cents(curDay.priceFirst),
                        b: cents(curDay.priceLast),
                      })
                    : t("这天没有 ≥$2k 的成交价")}
                </div>
                {curDay.windowOff && (
                  <div className="ds-hint">
                    {t("两次读数隔了 {h} 小时，不是一天", {
                      h: curDay.windowHours.toFixed(1),
                    })}
                  </div>
                )}
              </>
            ) : (
              <div className="ds-hint">{t("这天缺读数，算不出增减")}</div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const DAYS_COLLAPSED = 7;

function DayTable({ h, w, t }: { h: OiHistory; w: Win; t: T }) {
  const [expanded, setExpanded] = useState(false);
  const rows = [...w.days.values()].sort((a, b) => b.day.localeCompare(a.day));
  const shown = expanded ? rows : rows.slice(0, DAYS_COLLAPSED);
  if (rows.length === 0) return null;
  return (
    <>
      <div
        className="ds-table-wrap"
        style={{
          border: 0,
          borderRadius: 0,
          boxShadow: "none",
          borderTop: "1px solid var(--ww-border)",
          marginTop: "var(--s-3)",
        }}
      >
        <table className="ds-table">
          <thead>
            <tr>
              <th>{t("日期（UTC）")}</th>
              <th className="is-right">{t("未平仓量")}</th>
              <th className="is-right">{t("一天增减")}</th>
              <th className="is-right">{t("当天成交")}</th>
              <th>{t("读法")}</th>
              <th className="is-right">
                {h.outcome ? t("{o} 价格", { o: h.outcome }) : t("价格")}
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((d) => (
              <tr key={d.day}>
                <td className="mono" data-label={t("日期（UTC）")}>
                  <div>
                    {d.day}
                    {d.windowOff && (
                      <div className="ds-hint">
                        {t("读数隔 {h} 小时", { h: d.windowHours.toFixed(1) })}
                      </div>
                    )}
                  </div>
                </td>
                <td className="is-right num mono" data-label={t("未平仓量")}>
                  <div>
                    {usd(d.oiEnd)}
                    <div className="ds-hint">
                      {t("前一天 {v}", { v: usd(d.oiStart) })}
                    </div>
                  </div>
                </td>
                <td className="is-right num mono" data-label={t("一天增减")}>
                  <div>
                    {signedUsd(d.change)}
                    {d.changePct != null && (
                      <div className="ds-hint">{signedPct(d.changePct)}</div>
                    )}
                  </div>
                </td>
                <td className="is-right num mono" data-label={t("当天成交")}>
                  {d.volumeUsd == null ? "—" : usd(d.volumeUsd)}
                </td>
                <td data-label={t("读法")}>
                  {readingText(d.reading, t) ?? (
                    <span className="ds-hint">—</span>
                  )}
                </td>
                <td
                  className="is-right num mono"
                  data-label={
                    h.outcome ? t("{o} 价格", { o: h.outcome }) : t("价格")
                  }
                >
                  {d.priceFirst != null && d.priceLast != null ? (
                    <div>
                      {`${cents(d.priceFirst)} → ${cents(d.priceLast)}`}
                      <div className="ds-hint">
                        {signedCents(d.priceLast - d.priceFirst)}
                      </div>
                    </div>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > DAYS_COLLAPSED && (
        <div
          style={{
            padding: "var(--s-3) var(--s-4)",
            borderTop: "1px solid var(--ww-border)",
          }}
        >
          <button
            type="button"
            className="ds-btn ds-btn--sm"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded
              ? t("收起，只看最近 {n} 天", { n: DAYS_COLLAPSED })
              : t("展开全部 {total} 天", { total: rows.length })}
          </button>
        </div>
      )}
    </>
  );
}

function Summary({ h, w, t }: { h: OiHistory; w: Win; t: T }) {
  const s = w.summary;
  const missing = w.range - s.measuredDays;
  return (
    <div className="lag-summary">
      {s.change != null ? (
        <span>
          {`${mmdd(s.firstSnapDay ?? "")} → ${mmdd(s.lastSnapDay ?? "")}`}{" "}
          <b>
            {signedUsd(s.change)}
            {s.changePct != null
              ? t("（{p}）", { p: signedPct(s.changePct) })
              : ""}
          </b>
        </span>
      ) : (
        <span>
          {s.firstSnapDay != null
            ? t("只有 {d} 一次读数，相邻两天都有读数才算得出增减", {
                d: s.firstSnapDay,
              })
            : t("这段时间没有这个市场的读数")}
        </span>
      )}
      {s.measuredDays > 0 && (
        <span>
          {t("涨 {u} 天 · 跌 {d} 天 · 平 {f} 天", {
            u: s.upDays,
            d: s.downDays,
            f: s.flatDays,
          })}
        </span>
      )}
      {s.streak >= 2 && (
        <span>
          <b>
            {s.streakDir === "up"
              ? t("连涨 {n} 天", { n: s.streak })
              : t("连跌 {n} 天", { n: s.streak })}
          </b>
        </span>
      )}
      {s.topDay != null && (
        <span>
          {s.topDay.change > 0
            ? t("最大一天 {d} 占增量 {p}", {
                d: mmdd(s.topDay.day),
                p: `${Math.round(s.topDay.share * 100)}%`,
              })
            : t("最大一天 {d} 占减量 {p}", {
                d: mmdd(s.topDay.day),
                p: `${Math.round(s.topDay.share * 100)}%`,
              })}
        </span>
      )}
      {s.measuredDays > 0 && missing > 0 && (
        <span>{t("{n} 天缺读数", { n: missing })}</span>
      )}
      {h.negRisk === true && (
        <span>{t("负风险盘：未平仓量会跟着价格动，涨跌不全是资金进出")}</span>
      )}
    </div>
  );
}

export function OiTrendSection({ conditionId }: { conditionId: string }) {
  const { t } = useLang();
  const [state, setState] = useState<{
    data: OiHistory | null;
    error: string | null;
  }>({ data: null, error: null });
  // 打开页面就自动加载、没有按钮:失败条上的「重试」把它加一,重跑加载。
  const [attempt, setAttempt] = useState(0);
  const [range, setRange] = useState<OiHistoryRange | null>(null);

  useEffect(() => {
    let active = true;
    setState({ data: null, error: null });
    setRange(null);
    fetch(`/api/market/${conditionId}/oi`)
      .then(async (res) => {
        const json = (await res.json()) as OiHistory & { error?: string };
        if (!active) return;
        if (!res.ok || json.error) {
          setState({ data: null, error: json.error ?? `HTTP ${res.status}` });
        } else {
          setState({ data: json, error: null });
        }
      })
      .catch((e) => {
        if (active) {
          setState({
            data: null,
            error: e instanceof Error ? e.message : String(e),
          });
        }
      });
    return () => {
      active = false;
    };
  }, [conditionId, attempt]);

  const h = state.data;
  const options = h ? rangeOptions(h) : [];
  const picked: OiHistoryRange | null =
    range != null && options.includes(range)
      ? range
      : options.includes(14)
        ? 14
        : (options[0] ?? null);
  const w = h && picked != null ? windowOf(h, picked) : null;

  return (
    <section style={{ marginBottom: "var(--s-4)" }}>
      <div className="ds-card" style={{ overflow: "hidden" }}>
        <SectionBar
          n="04"
          title={t("未平仓量走势")}
          note={t("每天 UTC 0 点后读一次 · 只展示")}
        />
        {state.error != null && (
          <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
            <InlineLoadError
              error={state.error}
              center
              onRetry={() => setAttempt((n) => n + 1)}
            />
          </div>
        )}
        {state.error == null && h == null && (
          <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
            {t("加载中…")}
          </div>
        )}
        {h != null && h.status === "none" && (
          <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
            <div>{t("这个市场还没有未平仓量读数")}</div>
            <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
              {t(
                "引擎每天 UTC 0 点后，给前 {d} 天有过单笔 ≥$2k 成交的市场各读一次未平仓量；这个市场进了这个集合，第二天起这里就有曲线。",
                { d: OI_SET_DAYS },
              )}
            </div>
          </div>
        )}
        {h != null && h.status === "ok" && w != null && (
          <>
            {h.stale && h.latestSnapDay != null && (
              <div
                className="ds-callout ds-callout--warn"
                style={{ margin: "var(--s-3) var(--s-4) 0" }}
              >
                {t("最近一次快照是 {d}，之后没再拍：引擎可能停过。", {
                  d: h.latestSnapDay,
                })}
              </div>
            )}
            {options.length > 1 && (
              <div style={{ padding: "var(--s-3) var(--s-4) 0" }}>
                <Segmented<OiHistoryRange>
                  ariaLabel={t("未平仓量走势的区间")}
                  value={picked ?? 7}
                  onChange={setRange}
                  options={options.map((r) => ({
                    value: r,
                    label: t("{n} 天", { n: r }),
                  }))}
                />
              </div>
            )}
            <Summary h={h} w={w} t={t} />
            {w.points.length === 0 ? (
              <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
                {h.lastSnapDay != null
                  ? t("近 {n} 天没有这个市场的读数；最近一次是 {d}。", {
                      n: w.range,
                      d: h.lastSnapDay,
                    })
                  : t("这段时间没有这个市场的读数")}
              </div>
            ) : (
              <OiChart h={h} w={w} t={t} />
            )}
            <DayTable h={h} w={w} t={t} />
          </>
        )}
        {h != null && h.status === "ok" && (
          <div className="note-strip" style={{ marginTop: "var(--s-3)" }}>
            {t(
              "引擎每天 UTC 0 点后给前 {d} 天有过单笔 ≥$2k 成交的市场读一次未平仓量，留 35 天；相邻两天相减是那天的增减，缺一天的读数曲线就断开。一天的增减不到 {usd}、也不到前一天读数的 {pct} 记平。成交是那天单笔 ≥$2k 的合计；价格是那天第一笔和最后一笔 ≥$2k 成交的价，写成同一边（成交在另一边的按 1 − 价折过来）。只是展示，不进信号与战绩。",
              {
                d: OI_SET_DAYS,
                usd: usd(OI_MIN_CHANGE_USD),
                pct: `${Math.round(OI_FLAT_PCT * 100)}%`,
              },
            )}
          </div>
        )}
      </div>
    </section>
  );
}
