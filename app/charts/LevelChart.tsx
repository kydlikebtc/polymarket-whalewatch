"use client";

import { useState, type ReactNode } from "react";
import { useElementWidth } from "../useElementWidth";
import {
  levelGeometry,
  periodAt,
  tickEvery,
  xScale,
  type LevelPeriod,
  type LevelPoint,
} from "./levelGeometry";

// 「水位线 + 净变化柱」(未平仓量页的全站未平仓量、PUSD 总量):上格一条线是读数,下格
// 是每一段(一小时、一天)的净变化。几何在 ./levelGeometry.ts(有测试),这里只画和管悬停。
//
// 颜色:线是正文色,柱是涨跌色(涨绿跌红,0 是灰),网格和刻度是灰的。悬停或者用方向键
// 选中一段:那一段整条竖着淡淡地垫一层,线上这一段最后一个读数的点放大,提示框写什么由
// 页面给。图按容器实测宽度画,手机上不会撑出横向滚动。

const LINE_H = 120;
const BAR_H = 56;
const GAP = 26;
const PAD = { l: 58, r: 12, t: 10 };
const FONT = 11;

export function LevelChart({
  from,
  to,
  line,
  periods,
  ariaLabel,
  barLabel,
  axis,
  barAxis,
  tickLabel,
  tickSteps,
  tip,
}: {
  from: number;
  to: number;
  line: readonly (LevelPoint | null)[];
  periods: readonly LevelPeriod[];
  ariaLabel: string;
  /** 下格左上角那一行字。 */
  barLabel: string;
  /** 上格纵轴的刻度。 */
  axis: (v: number) => string;
  /** 下格纵轴的刻度(带正负号)。 */
  barAxis: (v: number) => string;
  /** 第 i 段在横轴上写什么。 */
  tickLabel: (i: number) => string;
  /** 每隔几段写一个字:从这几个步长里挑。 */
  tickSteps: readonly number[];
  /** 选中第 i 段时提示框里写什么。 */
  tip: (i: number) => ReactNode;
}) {
  const [box, boxWidth] = useElementWidth();
  const [cursor, setCursor] = useState<number | null>(null);
  const W = Math.max(260, Math.round(boxWidth ?? 560));
  const g = levelGeometry(from, to, line, periods, {
    width: W,
    lineH: LINE_H,
    barH: BAR_H,
    gap: GAP,
    padL: PAD.l,
    padR: PAD.r,
    padT: PAD.t,
    axisH: FONT + 12,
  });
  const x = xScale(from, to, g.x0, g.x1);
  const n = periods.length;
  const y = (v: number) => g.lineBottom - ((v - g.lo) / (g.hi - g.lo)) * LINE_H;

  const every = tickEvery(n, g.x1 - g.x0, 48, tickSteps);
  const labelled = periods
    .map((p, i) => ({ p, i }))
    .filter(({ i }) => (n - 1 - i) % every === 0);
  const mid = (p: LevelPeriod) =>
    (x(Math.max(p.t0, from)) + x(Math.min(p.t1, to))) / 2;

  const pick = (clientX: number, el: HTMLElement): number | null => {
    if (n === 0) return null;
    const r = el.getBoundingClientRect();
    const px = ((clientX - r.left) / Math.max(1, r.width)) * W;
    const t = from + ((px - g.x0) / Math.max(1, g.x1 - g.x0)) * (to - from);
    const i = periodAt(periods, Math.min(Math.max(t, from), to - 1));
    return i < 0 ? null : i;
  };

  const cur = cursor != null && cursor < n ? periods[cursor] : null;
  // 线上这一段最后一个读数。
  let hot: LevelPoint | null = null;
  if (cur) {
    for (const p of line) {
      if (p != null && p.t >= cur.t0 && p.t < cur.t1) hot = p;
    }
  }
  const half = Math.min(120, (g.x1 - g.x0) / 2);
  const tipLeft = cur
    ? Math.min(Math.max(mid(cur), g.x0 + half), g.x1 - half)
    : 0;

  return (
    <div className="lag-chart">
      <div
        ref={box}
        className="lag-chart__plot"
        role="group"
        tabIndex={0}
        aria-label={ariaLabel}
        onPointerMove={(e) => setCursor(pick(e.clientX, e.currentTarget))}
        onPointerLeave={() => setCursor(null)}
        onFocus={() => setCursor((c) => c ?? (n > 0 ? n - 1 : null))}
        onBlur={() => setCursor(null)}
        onKeyDown={(e) => {
          if (n === 0) return;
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
        <svg
          width={W}
          height={g.height}
          viewBox={`0 0 ${W} ${g.height}`}
          aria-hidden
        >
          {cur ? (
            <rect
              x={x(Math.max(cur.t0, from))}
              y={g.lineTop}
              width={Math.max(
                1,
                x(Math.min(cur.t1, to)) - x(Math.max(cur.t0, from)),
              )}
              height={g.barBottom - g.lineTop}
              fill="var(--ww-text)"
              opacity={0.06}
            />
          ) : null}
          {/* 上格:顶线是发丝网格,底线是边框色。 */}
          <line
            x1={g.x0}
            x2={g.x1}
            y1={g.lineTop}
            y2={g.lineTop}
            stroke="var(--ww-gridline)"
          />
          <line
            x1={g.x0}
            x2={g.x1}
            y1={g.lineBottom}
            y2={g.lineBottom}
            stroke="var(--ww-border)"
          />
          {line.some((p) => p != null) ? (
            <>
              <text
                x={g.x0 - 6}
                y={g.lineTop + 4}
                textAnchor="end"
                fontSize={FONT}
                fill="var(--ww-text-muted)"
              >
                {axis(g.hi)}
              </text>
              <text
                x={g.x0 - 6}
                y={g.lineBottom}
                textAnchor="end"
                fontSize={FONT}
                fill="var(--ww-text-muted)"
              >
                {axis(g.lo)}
              </text>
            </>
          ) : null}
          {g.paths.map((d, i) => (
            <path
              key={i}
              d={d}
              fill="none"
              stroke="var(--ww-text)"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              opacity={0.75}
            />
          ))}
          {g.dots.map((d, i) => (
            <circle
              key={i}
              cx={d.x}
              cy={d.y}
              r={2.5}
              fill="var(--ww-text)"
              opacity={0.75}
            />
          ))}
          {hot ? (
            <circle
              cx={x(hot.t)}
              cy={y(hot.v)}
              r={4.5}
              fill="var(--ww-text)"
              stroke="var(--ww-surface)"
              strokeWidth={2}
            />
          ) : null}

          {/* 下格:每一段的净变化,以 0 为轴。 */}
          <text
            x={g.x0}
            y={g.barTop - 8}
            fontSize={FONT}
            fill="var(--ww-text-muted)"
          >
            {barLabel}
          </text>
          <line
            x1={g.x0}
            x2={g.x1}
            y1={g.barMid}
            y2={g.barMid}
            stroke="var(--ww-border)"
          />
          {g.bars.length > 0 ? (
            <>
              <text
                x={g.x0 - 6}
                y={g.barTop + 8}
                textAnchor="end"
                fontSize={FONT}
                fill="var(--ww-text-muted)"
              >
                {barAxis(g.barMax)}
              </text>
              <text
                x={g.x0 - 6}
                y={g.barBottom}
                textAnchor="end"
                fontSize={FONT}
                fill="var(--ww-text-muted)"
              >
                {barAxis(-g.barMax)}
              </text>
            </>
          ) : null}
          {g.bars.map((b) => (
            <rect
              key={b.i}
              x={b.x}
              y={b.y}
              width={b.w}
              height={b.h}
              rx={Math.min(2, b.h / 2)}
              fill={
                b.sign > 0
                  ? "var(--ww-up)"
                  : b.sign < 0
                    ? "var(--ww-down)"
                    : "var(--ww-text-muted)"
              }
            />
          ))}
          {labelled.map(({ p, i }) => (
            <text
              key={p.t0}
              x={mid(p)}
              y={g.height - 2}
              textAnchor="middle"
              fontSize={FONT}
              fill="var(--ww-text-muted)"
            >
              {tickLabel(i)}
            </text>
          ))}
        </svg>
        {cur && cursor != null ? (
          <div
            className="lag-tip lag-tip--wide"
            role="status"
            style={{ left: tipLeft }}
          >
            {tip(cursor)}
          </div>
        ) : null}
      </div>
    </div>
  );
}
