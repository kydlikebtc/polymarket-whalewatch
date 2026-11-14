"use client";

import type { ReactNode } from "react";
import { useElementWidth } from "../useElementWidth";
import { ChartTip } from "./ChartTip";
import { svgX } from "./cursor";
import {
  depthGeometry,
  nearestDepthPoint,
  type DepthBook,
  type DepthGeometry,
  type DepthPoint,
  type DepthRange,
} from "./depthGeometry";
import { placeTickLabels, textWidth } from "./scale";
import { useChartCursor } from "./useChartCursor";

// 盘口深度图(图表化 V11,2026-11-14):买单一条台阶往左、卖单一条往右,纵轴是累计挂单金额。
// 几何在 ./depthGeometry.ts(有测试),这里只画和管悬停。
//
// 颜色:买单用涨色、卖单用跌色(买和卖,和大单买卖柱同一个意思),面积是同色的浅底;价差那段
// 垫灰,中间价一道竖虚线。悬停、手指点按、方向键(按价从低到高)选一档:描一个点,提示框写
// 什么由页面给。

const FONT = 11;
const NARROW = 440;
const AREA_OPACITY = 0.14;

export function DepthChart({
  book,
  range,
  height,
  heightNarrow,
  ariaLabel,
  usdTick,
  priceTick,
  spreadLabel,
  tip,
}: {
  book: DepthBook;
  range: DepthRange;
  height: number;
  heightNarrow?: number;
  ariaLabel: string;
  /** 纵轴刻度(美元)怎么写。 */
  usdTick: (v: number) => string;
  /** 横轴刻度(0–1 的价)怎么写。 */
  priceTick: (p: number) => string;
  /** 价差那段上面写的字(比如「价差 1¢」);不给不写。 */
  spreadLabel?: string;
  /** 选中一档时提示框写什么(g 给中间价、价差这些)。 */
  tip: (p: DepthPoint, g: DepthGeometry) => ReactNode;
}) {
  const [box, boxWidth] = useElementWidth();
  const W = Math.max(260, Math.round(boxWidth ?? 560));
  const narrow = W < NARROW;
  const H = narrow ? (heightNarrow ?? Math.round(height * 0.75)) : height;
  const g = depthGeometry(book, range, {
    width: W,
    height: H,
    padL: 52,
    padR: 12,
    padT: 18,
    padB: FONT + 14,
  });
  const n = g?.points.length ?? 0;
  const { cursor, handlers } = useChartCursor(n, (clientX, _y, el) => {
    if (!g || n === 0) return null;
    const r = el.getBoundingClientRect();
    const k = nearestDepthPoint(g.points, svgX(clientX, r.left, r.width, W));
    return k < 0 ? null : k;
  });
  if (!g) return null;
  const hot = cursor != null ? g.points[cursor] : null;

  const xLabels = g.xTicks.map((tk) => priceTick(tk.v));
  const xPos = placeTickLabels(
    g.xTicks.map((tk) => tk.x),
    xLabels.map((s) => textWidth(s, FONT)),
    W,
    8,
  );
  const spread =
    g.bestBid != null && g.bestAsk != null
      ? { a: g.xOf(g.bestBid), b: g.xOf(g.bestAsk) }
      : null;
  const spreadText =
    spread && spreadLabel && textWidth(spreadLabel, FONT) + 8 <= W - g.x0
      ? spreadLabel
      : null;
  // 价差的字写在价差那段的正上方;贴边的往里收。
  const spreadX = spread
    ? Math.min(
        W - 4 - textWidth(spreadLabel ?? "", FONT) / 2,
        Math.max(
          g.x0 + textWidth(spreadLabel ?? "", FONT) / 2,
          (spread.a + spread.b) / 2,
        ),
      )
    : 0;

  return (
    <div className="lag-chart">
      <div
        ref={box}
        className="lag-chart__plot"
        role="group"
        tabIndex={0}
        aria-label={ariaLabel}
        {...handlers}
      >
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden>
          {g.yTicks.map((tk) => (
            <g key={`y${tk.v}`}>
              {tk.v !== 0 ? (
                <line
                  x1={g.x0}
                  x2={g.x1}
                  y1={tk.y}
                  y2={tk.y}
                  stroke="var(--ww-gridline)"
                />
              ) : null}
              <text
                x={g.x0 - 6}
                y={tk.y + 4}
                textAnchor="end"
                fontSize={FONT}
                fill="var(--ww-text-muted)"
              >
                {usdTick(tk.v)}
              </text>
            </g>
          ))}
          {spread && spread.b > spread.a ? (
            <rect
              x={spread.a}
              y={g.top}
              width={spread.b - spread.a}
              height={g.bottom - g.top}
              fill="var(--ww-surface-sunken)"
            />
          ) : null}
          {g.mid != null && spread ? (
            <line
              x1={g.xOf(g.mid)}
              x2={g.xOf(g.mid)}
              y1={g.top}
              y2={g.bottom}
              stroke="var(--ww-border-dashed)"
              strokeDasharray="3 3"
            />
          ) : null}
          {g.bidArea ? (
            <path
              d={g.bidArea}
              fill="var(--ww-up)"
              fillOpacity={AREA_OPACITY}
            />
          ) : null}
          {g.askArea ? (
            <path
              d={g.askArea}
              fill="var(--ww-down)"
              fillOpacity={AREA_OPACITY}
            />
          ) : null}
          {g.bidLine ? (
            <path
              d={g.bidLine}
              fill="none"
              stroke="var(--ww-up)"
              strokeWidth={2}
              strokeLinejoin="round"
            />
          ) : null}
          {g.askLine ? (
            <path
              d={g.askLine}
              fill="none"
              stroke="var(--ww-down)"
              strokeWidth={2}
              strokeLinejoin="round"
            />
          ) : null}
          <line
            x1={g.x0}
            x2={g.x1}
            y1={g.bottom}
            y2={g.bottom}
            stroke="var(--ww-border)"
          />
          {g.xTicks.map((tk, k) =>
            xPos[k].show ? (
              <text
                key={`x${tk.v}`}
                x={xPos[k].x}
                y={g.bottom + FONT + 5}
                textAnchor={xPos[k].anchor}
                fontSize={FONT}
                fill="var(--ww-text-muted)"
              >
                {xLabels[k]}
              </text>
            ) : null,
          )}
          {spreadText ? (
            <text
              x={spreadX}
              y={g.top - 5}
              textAnchor="middle"
              fontSize={FONT}
              fill="var(--ww-text-muted)"
            >
              {spreadText}
            </text>
          ) : null}
          {hot ? (
            <>
              <line
                x1={hot.x}
                x2={hot.x}
                y1={g.top}
                y2={g.bottom}
                stroke="var(--ww-text-faint)"
                strokeDasharray="2 3"
              />
              <circle
                cx={hot.x}
                cy={hot.y}
                r={4}
                fill={hot.side === "bid" ? "var(--ww-up)" : "var(--ww-down)"}
                stroke="var(--ww-surface)"
                strokeWidth={2}
              />
            </>
          ) : null}
        </svg>
        {hot ? (
          // 放在图里面靠上:图上面是图例和工具行,别盖住。
          <ChartTip x={hot.x} y={g.top + 4} below width={W}>
            {tip(hot, g)}
          </ChartTip>
        ) : null}
      </div>
    </div>
  );
}
