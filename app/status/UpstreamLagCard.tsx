"use client";

import { useCallback, useRef, useState } from "react";
import type {
  UpstreamLagHistory,
  UpstreamLagPoint,
  UpstreamLagSpan,
} from "../../lib/upstreamLag";
import { useLang } from "../i18n";
import { durText, lagText } from "./format";
import { mechText } from "./UpstreamSection";

// 上游数据延迟 · 近 24 小时(第二轮 U11,2026-11-04)—— 上游明细卡下面的曲线。
// 数据来自 /api/upstream/history:引擎每分钟问一次 Polymarket 的 /v2/status、记一行
// (lib/upstreamLag.ts)。上面那格 KPI 是「此刻」,这里回答「页面关着的时候,上游慢
// 没慢过、什么时候」。
//
// 两种编码各管一件事:曲线管多慢(中性色,一条线不配图例,卡片标题就是它的名字),
// 曲线下面那条细带管状态(绿 = 正常、红 = 慢、灰 = 判不了、浅色 = 没记录,配图例)。
// 判不了与没记录的分钟曲线断开,不连线跨过去 —— 状态页只画有真行背书的点。慢的分钟
// 在曲线上另描红。下面的时段表是同一份数据的文字版:不靠悬停也读得到每一段。

type T = ReturnType<typeof useLang>["t"];

const PLOT_H = 120;
const BAND_H = 8;
const PAD = { l: 44, r: 12, t: 10 };
const FONT = 11;

const pad2 = (n: number) => String(n).padStart(2, "0");
const hm = (sec: number) => {
  const d = new Date(sec * 1000);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
const mdhm = (sec: number) => {
  const d = new Date(sec * 1000);
  return `${d.getMonth() + 1}/${d.getDate()} ${hm(sec)}`;
};

/** y 轴顶:至少是标红线的 1.5 倍(看得出离线多远),再往上取一个整数档。 */
export function lagAxisTop(maxLagSec: number | null, slowLagSec: number) {
  const need = Math.max(slowLagSec * 1.5, maxLagSec ?? 0);
  const steps = [60, 120, 180, 300, 600, 900, 1800, 3600, 7200, 14_400, 28_800];
  return steps.find((s) => s >= need) ?? Math.ceil(need / 86_400) * 86_400;
}

type Minute = "ok" | "slow" | "unmeasured" | "missing" | "pre";

/** 窗口里逐分钟的状态并成连续的段(给状态带画矩形用)。 */
export function bandRuns(
  h: UpstreamLagHistory,
): { kind: Minute; from: number; to: number }[] {
  const byMinute = new Map(h.points.map((p) => [p.at, p]));
  const nowBucket = h.nowSec - (h.nowSec % h.bucketSec);
  const runs: { kind: Minute; from: number; to: number }[] = [];
  for (let m = h.fromSec; m <= nowBucket; m += h.bucketSec) {
    const p = byMinute.get(m);
    const kind: Minute =
      p != null
        ? p.verdict === "ok"
          ? "ok"
          : p.verdict === "slow"
            ? "slow"
            : "unmeasured"
        : h.firstAt == null || m < h.firstAt || m === nowBucket
          ? "pre"
          : "missing";
    const last = runs.at(-1);
    if (last && last.kind === kind) last.to = m;
    else runs.push({ kind, from: m, to: m });
  }
  return runs;
}

function useElementWidth() {
  const [width, setWidth] = useState<number | null>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    observer.current = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.current.observe(el);
  }, []);
  return [ref, width] as const;
}

function pointText(
  p: UpstreamLagPoint | undefined,
  at: number,
  h: UpstreamLagHistory,
  t: T,
): string {
  if (p == null) {
    return h.firstAt == null || at < h.firstAt
      ? t("还没开始记")
      : t("没记录 · 引擎这一分钟没在问");
  }
  switch (p.verdict) {
    case "ok":
      return t("延迟 {t}", { t: lagText(p.lagSec) });
    case "slow":
      return t("慢 · 延迟 {t} · 最慢的是「{name}」", {
        t: lagText(p.lagSec),
        name: p.worst ? mechText(p.worst, t).label : "—",
      });
    case "stale_snapshot":
      return t("判不了 · 上游快照旧了");
    case "unreachable":
      return t("判不了 · 状态接口没答上来");
    default:
      return t("判不了 · 上游没报延迟");
  }
}

function LagChart({ h, t }: { h: UpstreamLagHistory; t: T }) {
  const [box, boxWidth] = useElementWidth();
  const [cursor, setCursor] = useState<number | null>(null);
  const W = Math.max(280, Math.round(boxWidth ?? 720));
  const x0 = PAD.l;
  const x1 = W - PAD.r;
  const y0 = PAD.t;
  const yBase = PAD.t + PLOT_H;
  const bandY = yBase + 6;
  const H = bandY + BAND_H + FONT + 10;
  const slowLine = h.thresholds.slowLagSec;
  const top = lagAxisTop(h.summary.maxLagSec, slowLine);
  const span = 24 * 3600;
  const nowBucket = h.nowSec - (h.nowSec % h.bucketSec);
  const minuteW = ((x1 - x0) * h.bucketSec) / span;
  // 每分钟画在它的中点。
  const sx = (m: number) =>
    x0 + ((m + h.bucketSec / 2 - h.fromSec) / span) * (x1 - x0);
  const sy = (v: number) => yBase - (Math.min(v, top) / top) * PLOT_H;
  const byMinute = new Map(h.points.map((p) => [p.at, p]));

  // 曲线:只连相邻两分钟都量到了的;中间隔着判不了或没记录就断开。最多 1,440 个点,
  // 每次渲染现算(悬停也只是几十微秒)。
  let line = "";
  let slowPath = "";
  const slowDots: UpstreamLagPoint[] = [];
  let prev: UpstreamLagPoint | null = null;
  h.points.forEach((p, i) => {
    if (p.lagSec == null) {
      prev = null;
      return;
    }
    const xy = `${sx(p.at).toFixed(1)},${sy(p.lagSec).toFixed(1)}`;
    const joined = prev != null && p.at - prev.at === h.bucketSec;
    line += joined ? ` L${xy}` : ` M${xy}`;
    if (p.verdict === "slow") {
      const prevSlow = joined && prev?.verdict === "slow";
      slowPath += prevSlow ? ` L${xy}` : ` M${xy}`;
      const next = h.points[i + 1];
      const nextSlow =
        next != null &&
        next.verdict === "slow" &&
        next.lagSec != null &&
        next.at - p.at === h.bucketSec;
      // 孤零零的一分钟慢,线段画不出来,补一个点。
      if (!prevSlow && !nextSlow) slowDots.push(p);
    }
    prev = p;
  });

  // 横轴:本地时间每 6 小时一格(窄屏 12 小时),0 点写日期。
  const every = W < 480 ? 12 : 6;
  const ticks: { at: number; label: string }[] = [];
  const first = new Date(h.fromSec * 1000);
  first.setMinutes(0, 0, 0);
  for (let at = first.getTime() / 1000; at <= nowBucket; at += 3600) {
    if (at < h.fromSec) continue;
    const d = new Date(at * 1000);
    if (d.getHours() % every !== 0) continue;
    ticks.push({
      at,
      label:
        d.getHours() === 0
          ? `${d.getMonth() + 1}/${d.getDate()}`
          : `${pad2(d.getHours())}:00`,
    });
  }

  const slowLabelFits = slowLine < top && (slowLine / top) * PLOT_H >= FONT + 4;

  const minuteAt = (clientX: number, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const frac = (((clientX - r.left) / r.width) * W - x0) / (x1 - x0);
    const m = h.fromSec + Math.floor((frac * span) / h.bucketSec) * h.bucketSec;
    return Math.min(nowBucket, Math.max(h.fromSec, m));
  };

  const cur = cursor != null ? byMinute.get(cursor) : undefined;
  // 提示框最宽 220px,中心夹在图里,不让它伸出卡片(手机上不许出横向滚动)。
  const half = Math.min(110, (x1 - x0) / 2);
  const tipLeft =
    cursor != null ? Math.min(Math.max(sx(cursor), x0 + half), x1 - half) : 0;

  return (
    <div className="lag-chart">
      <div
        ref={box}
        className="lag-chart__plot"
        role="group"
        tabIndex={0}
        aria-label={t(
          "近 24 小时上游数据延迟：中位 {m}，最高 {x}，慢 {s} 分钟。用左右方向键逐分钟查看。",
          {
            m: lagText(h.summary.medianLagSec),
            x: lagText(h.summary.maxLagSec),
            s: h.summary.slow,
          },
        )}
        onPointerMove={(e) => setCursor(minuteAt(e.clientX, e.currentTarget))}
        onPointerLeave={() => setCursor(null)}
        onFocus={() => setCursor((c) => c ?? h.latestAt ?? nowBucket)}
        onBlur={() => setCursor(null)}
        onKeyDown={(e) => {
          const step = (e.shiftKey ? 10 : 1) * h.bucketSec;
          const base = cursor ?? h.latestAt ?? nowBucket;
          const next =
            e.key === "ArrowLeft"
              ? base - step
              : e.key === "ArrowRight"
                ? base + step
                : e.key === "Home"
                  ? h.fromSec
                  : e.key === "End"
                    ? nowBucket
                    : null;
          if (next == null) return;
          e.preventDefault();
          setCursor(Math.min(nowBucket, Math.max(h.fromSec, next)));
        }}
      >
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden>
          {/* 网格:顶线与底线是实线发丝;标红线是虚线 —— 它是阈值,不是网格。 */}
          <line x1={x0} x2={x1} y1={y0} y2={y0} stroke="var(--ww-gridline)" />
          {ticks.map((tk) => (
            <line
              key={tk.at}
              x1={sx(tk.at)}
              x2={sx(tk.at)}
              y1={y0}
              y2={yBase}
              stroke="var(--ww-gridline)"
            />
          ))}
          <line
            x1={x0}
            x2={x1}
            y1={yBase}
            y2={yBase}
            stroke="var(--ww-border)"
          />
          {slowLine < top && (
            <line
              x1={x0}
              x2={x1}
              y1={sy(slowLine)}
              y2={sy(slowLine)}
              stroke="var(--ww-down)"
              strokeDasharray="4 4"
              opacity={0.55}
            />
          )}
          <text
            x={x0 - 6}
            y={yBase + 4}
            textAnchor="end"
            fontSize={FONT}
            fill="var(--ww-text-muted)"
          >
            0
          </text>
          <text
            x={x0 - 6}
            y={y0 + 4}
            textAnchor="end"
            fontSize={FONT}
            fill="var(--ww-text-muted)"
          >
            {durText(top)}
          </text>
          {slowLabelFits && (
            <text
              x={x0 - 6}
              y={sy(slowLine) + 4}
              textAnchor="end"
              fontSize={FONT}
              fill="var(--ww-text-muted)"
            >
              {durText(slowLine)}
            </text>
          )}
          <path
            d={line}
            fill="none"
            stroke="var(--ww-text)"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            opacity={0.75}
          />
          <path
            d={slowPath}
            fill="none"
            stroke="var(--ww-down)"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {slowDots.map((p) => (
            <circle
              key={p.at}
              cx={sx(p.at)}
              cy={sy(p.lagSec ?? 0)}
              r={4}
              fill="var(--ww-down)"
              stroke="var(--ww-surface)"
              strokeWidth={2}
            />
          ))}
          {/* 状态带:底色是「没记录」,有行的分钟按结论连成段盖上去。 */}
          <rect
            x={x0}
            y={bandY}
            width={x1 - x0}
            height={BAND_H}
            rx={2}
            fill="var(--ww-surface-sunken)"
          />
          {bandRuns(h)
            .filter((r) => r.kind !== "pre" && r.kind !== "missing")
            .map((r) => (
              <rect
                key={r.from}
                x={sx(r.from) - minuteW / 2}
                y={bandY}
                width={Math.max(1, sx(r.to) - sx(r.from) + minuteW)}
                height={BAND_H}
                fill={
                  r.kind === "ok"
                    ? "var(--ww-up)"
                    : r.kind === "slow"
                      ? "var(--ww-down)"
                      : "var(--ww-border-dashed)"
                }
              />
            ))}
          {ticks.map((tk) => (
            <text
              key={tk.at}
              x={sx(tk.at)}
              y={H - 2}
              textAnchor="middle"
              fontSize={FONT}
              fill="var(--ww-text-muted)"
            >
              {tk.label}
            </text>
          ))}
          {cursor != null && (
            <line
              x1={sx(cursor)}
              x2={sx(cursor)}
              y1={y0}
              y2={bandY + BAND_H}
              stroke="var(--ww-text-muted)"
            />
          )}
        </svg>
        {cursor != null && (
          <div className="lag-tip" role="status" style={{ left: tipLeft }}>
            <div className="lag-tip__value">{pointText(cur, cursor, h, t)}</div>
            <div className="ds-hint">{mdhm(cursor)}</div>
          </div>
        )}
      </div>
      <div className="cont-legend" style={{ marginTop: "var(--s-2)" }}>
        <span>
          <span className="cont-cell cont-cell--covered" /> {t("正常")}
        </span>
        <span>
          <span className="cont-cell cont-cell--gap" /> {t("慢")}
        </span>
        <span>
          <span className="cont-cell cont-cell--partial" /> {t("判不了")}
        </span>
        <span>
          <span className="cont-cell cont-cell--pre" /> {t("没记录")}
        </span>
      </div>
    </div>
  );
}

function spanKindText(s: UpstreamLagSpan, t: T): string {
  return s.kind === "slow"
    ? t("慢")
    : s.kind === "unmeasured"
      ? t("判不了")
      : t("没记录");
}

export function UpstreamLagCard({
  history,
}: {
  history: UpstreamLagHistory | null;
}) {
  const { t } = useLang();
  const h = history;
  const s = h?.summary;
  return (
    <div className="ds-table-wrap" style={{ marginTop: "var(--s-5)" }}>
      <div className="card-bar" style={{ fontWeight: 600 }}>
        {t("上游数据延迟 · 近 24 小时")}
      </div>
      {h == null || s == null ? (
        <div style={{ padding: "var(--s-3) var(--s-4)" }}>
          <div className="ds-empty">
            <div>{t("加载中…")}</div>
          </div>
        </div>
      ) : h.firstAt == null ? (
        <div style={{ padding: "var(--s-3) var(--s-4)" }}>
          <div className="ds-empty">
            <div>{t("近 24 小时还没有记录")}</div>
            <div className="ds-hint" style={{ marginTop: "var(--s-1)" }}>
              {t(
                "引擎每分钟问一次 Polymarket、记一行；第一行落下后这里开始画。引擎没在跑时这里一直是空的。",
              )}
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* 汇总一行:值用正文色,不染数据色。 */}
          <div className="lag-summary">
            <span>
              {t("中位")} <b>{lagText(s.medianLagSec)}</b>
            </span>
            <span>
              {t("最高")} <b>{lagText(s.maxLagSec)}</b>
              {s.maxLagAt != null ? ` · ${mdhm(s.maxLagAt)}` : ""}
            </span>
            <span>
              {t("慢")} <b>{t("{n} 分钟", { n: s.slow })}</b>
            </span>
            <span>
              {t("判不了")} <b>{t("{n} 分钟", { n: s.unmeasured })}</b>
            </span>
            <span>
              {t("没记录")} <b>{t("{n} 分钟", { n: s.missing })}</b>
            </span>
            {h.firstAt > h.fromSec && (
              <span>{t("记录始于 {t}", { t: mdhm(h.firstAt) })}</span>
            )}
          </div>
          <LagChart h={h} t={t} />
          {h.spans.length > 0 ? (
            <table className="ds-table" style={{ marginTop: "var(--s-3)" }}>
              <thead>
                <tr>
                  <th>{t("时段")}</th>
                  <th style={{ width: 110 }}>{t("情况")}</th>
                  <th className="is-right" style={{ width: 110 }}>
                    {t("时长")}
                  </th>
                  <th className="is-right" style={{ width: 120 }}>
                    {t("最高延迟")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {h.spans.map((sp) => (
                  <tr key={`${sp.kind}:${sp.from}`}>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {sp.from === sp.to
                        ? mdhm(sp.from)
                        : `${mdhm(sp.from)} – ${hm(sp.to)}`}
                    </td>
                    <td data-label={t("情况")}>
                      <span
                        className={
                          sp.kind === "slow"
                            ? "status-pill status-pill--down"
                            : "status-pill"
                        }
                        style={{ gap: "var(--s-1)" }}
                      >
                        {spanKindText(sp, t)}
                      </span>
                    </td>
                    <td
                      className="is-right"
                      data-label={t("时长")}
                      style={{ whiteSpace: "nowrap" }}
                    >
                      {t("{n} 分钟", { n: sp.minutes })}
                    </td>
                    <td
                      className="is-right"
                      data-label={t("最高延迟")}
                      style={{ whiteSpace: "nowrap" }}
                    >
                      {sp.maxLagSec == null ? (
                        <span className="faint">—</span>
                      ) : (
                        lagText(sp.maxLagSec)
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div
              className="ds-hint"
              style={{ padding: "var(--s-3) var(--s-4) 0" }}
            >
              {t("这段时间里上游没慢过，也没有判不了或没记录的分钟。")}
            </div>
          )}
          {h.spanCount > h.spans.length && (
            <div
              className="ds-hint"
              style={{ padding: "var(--s-2) var(--s-4) 0" }}
            >
              {t("另有 {n} 段更早的没列出来。", {
                n: h.spanCount - h.spans.length,
              })}
            </div>
          )}
        </>
      )}
      <div className="note-strip" style={{ marginTop: "var(--s-3)" }}>
        {t(
          "引擎每分钟问一次 /v2/status、记一行，留 24 小时，时间按你的本地时区。超过 {slow} 算慢；快照旧了、上游没报延迟、接口没答上来的分钟记成判不了，没有行的分钟是引擎那时没在问 —— 这两种曲线都断开，不连线跨过去。",
          { slow: durText(h?.thresholds.slowLagSec ?? 120) },
        )}
      </div>
    </div>
  );
}
