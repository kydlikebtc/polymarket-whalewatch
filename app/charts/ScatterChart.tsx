"use client";

import { useRef, type ReactNode } from "react";
import { useElementWidth } from "../useElementWidth";
import { ChartTip } from "./ChartTip";
import { svgX } from "./cursor";
import { placeTickLabels, textWidth } from "./scale";
import {
  nearestPoint,
  pointLabelBox,
  quadLabels,
  scatterGeometry,
  type AxisSpec,
  type ScatterPoint,
  type TextBox,
} from "./scatterGeometry";
import { useChartCursor } from "./useChartCursor";

// 散点和气泡图(图表化 V1,2026-11-13):价格 × 未平仓量四象限、大单气泡带、钱包分布、尾盘
// 收益曲线、校准曲线都用它。几何在 ./scatterGeometry.ts(有测试:三种轴、气泡面积、画的顺序、
// 最近的点),这里只画和管悬停。
//
// 颜色:点的颜色由页面给。表达身份时(两个钱包池)只用 --ww-series-1 和 -2:散点里任意两点
// 都可能挨着,四个类别色里只有这两个在色盲下也分得开;表达方向时(大单买卖)用涨跌色。每个
// 泡泡七成实、描一圈卡面色的细边,叠在一起也分得开。网格、刻度、象限的字、色带是灰的。
//
// 两种色带:band 是横着的一条(读数的一段,比如零线附近的「只是换手」);xBand 是竖着的一段
// (横轴的一段,比如大单气泡带里回看深度用满、没读全的那一截),和时间图里「没读到」的那种
// 沉底灰一样。
//
// 悬停、手指点按、方向键(按横坐标从左到右)选中一个点:描一圈正文色,提示框放在点的上面,
// 写什么由页面给。给了 onOpen 的:鼠标点一下、回车打开;手指先点一下看读数,再点同一个点才
// 打开(手机上没有悬停,第一下得先给人看清是哪个)。

const FONT = 11;
/** 比这窄(手机)矮一点、泡泡小一点;两栏并排的桌面卡片(五百来像素)还按原样画。 */
const NARROW = 440;
/** 离泡泡边多远以内算点中。 */
const HIT_PAD = 12;
/** 点的上面要留多少才把提示框放在上面(四行的提示框大约这么高)。 */
const TIP_ROOM = 100;

export type ScatterAxis = AxisSpec & {
  /** 刻度怎么写。 */
  fmt: (v: number) => string;
  /** 轴名:横轴写在右下角(线上面),纵轴写在左上角(图的上面)。 */
  title?: string;
};

export function ScatterChart({
  points,
  x,
  y,
  height,
  heightNarrow,
  ariaLabel,
  tip,
  onOpen,
  quads,
  band,
  xBand,
  diag = false,
  rMin = 2.5,
  rMax = 22,
  sizeRef,
  padL = 52,
}: {
  points: readonly ScatterPoint[];
  x: ScatterAxis;
  y: ScatterAxis;
  height: number;
  /** 窄屏(< 440px)的高度;缺省是 height 的四分之三。 */
  heightNarrow?: number;
  ariaLabel: string;
  /** 选中第 i 个点(points 里的下标)时提示框写什么。 */
  tip: (i: number) => ReactNode;
  /** 打开第 i 个点(市场卡、钱包档案);不给就只看不点。 */
  onOpen?: (i: number) => void;
  /** 四个角上写的读法(象限)。 */
  quads?: { tl?: string; tr?: string; bl?: string; br?: string };
  /** 一条横着的灰带(读数单位),比如零线附近的「只是换手」。 */
  band?: { y0: number; y1: number; label?: string };
  /** 一段竖着的灰带(横轴的读数单位),比如没读全的那一段时间;字写在它的左上角。 */
  xBand?: { x0: number; x1: number; label?: string };
  /** 画一条 y = x 的虚线(校准曲线)。 */
  diag?: boolean;
  rMin?: number;
  rMax?: number;
  /** 画成最大泡泡的那个数(固定刻度);不给按这一批里最大的那个。 */
  sizeRef?: number;
  /** 左边刻度栏的宽度。 */
  padL?: number;
}) {
  const [box, boxWidth] = useElementWidth();
  const W = Math.max(260, Math.round(boxWidth ?? 560));
  const narrow = W < NARROW;
  const H = narrow ? (heightNarrow ?? Math.round(height * 0.75)) : height;
  const scale = narrow ? 0.75 : 1;
  const g = scatterGeometry(points, x, y, {
    width: W,
    height: H,
    padL,
    padR: 12,
    padT: y.title ? 22 : 10,
    padB: FONT + 14,
    rMin,
    rMax: rMax * scale,
    sizeRef,
  });
  const n = g.order.length;
  // 方向键的第几个 → 画的顺序里的第几个,反过来也要。
  const posOf = new Map<number, number>(g.order.map((k, pos) => [k, pos]));
  const { cursor, handlers } = useChartCursor(n, (clientX, clientY, el) => {
    if (n === 0) return null;
    const r = el.getBoundingClientRect();
    const px = svgX(clientX, r.left, r.width, W);
    const py = ((clientY - r.top) / Math.max(1, r.height)) * H;
    const k = nearestPoint(g.points, px, py, HIT_PAD);
    return k < 0 ? null : (posOf.get(k) ?? null);
  });
  const hot = cursor != null ? g.points[g.order[cursor]] : null;
  const lastDown = useRef<{ type: string; same: boolean } | null>(null);

  const bandRect =
    band != null
      ? (() => {
          const a = g.yOf(Math.max(band.y0, g.yLo));
          const b = g.yOf(Math.min(band.y1, g.yHi));
          const top = Math.min(a, b);
          const h = Math.abs(a - b);
          return Number.isFinite(top) && h > 0 ? { top, h } : null;
        })()
      : null;
  const xBandRect =
    xBand != null
      ? (() => {
          const a = g.xOf(Math.max(xBand.x0, g.xLo));
          const b = g.xOf(Math.min(xBand.x1, g.xHi));
          const left = Math.min(a, b);
          const w = Math.abs(a - b);
          return Number.isFinite(left) && w > 0 ? { left, w } : null;
        })()
      : null;
  // 竖带的字放得下才写(比带子窄就不写,图下的说明里还有)。
  const xBandLabel =
    xBandRect &&
    xBand?.label &&
    textWidth(xBand.label, FONT) + 12 <= xBandRect.w
      ? xBand.label
      : null;
  // 横轴刻度的字:两头往里收、挤的藏掉(先保零);点的名字;四个角的读法给点的名字让路。
  const xLabels = g.xTicks.map((tk) => x.fmt(tk.v));
  const xPos = placeTickLabels(
    g.xTicks.map((tk) => tk.x),
    xLabels.map((s) => textWidth(s, FONT)),
    W,
    8,
    g.xTicks.findIndex((tk) => tk.v === 0),
  );
  const names = g.points
    .map((p) => pointLabelBox(p, FONT))
    .filter((b): b is TextBox => b != null);
  const corners = quads
    ? quadLabels(g, quads, FONT, x.title ?? null, names)
    : [];

  const diagEnds =
    diag && Math.max(g.xLo, g.yLo) < Math.min(g.xHi, g.yHi)
      ? [Math.max(g.xLo, g.yLo), Math.min(g.xHi, g.yHi)]
      : null;

  return (
    <div className="lag-chart">
      <div
        ref={box}
        className="lag-chart__plot"
        role="group"
        tabIndex={0}
        aria-label={ariaLabel}
        {...handlers}
        onPointerDown={(e) => {
          const before = cursor;
          handlers.onPointerDown(e);
          const r = e.currentTarget.getBoundingClientRect();
          const k = nearestPoint(
            g.points,
            svgX(e.clientX, r.left, r.width, W),
            ((e.clientY - r.top) / Math.max(1, r.height)) * H,
            HIT_PAD,
          );
          lastDown.current = {
            type: e.pointerType,
            same: k >= 0 && before != null && posOf.get(k) === before,
          };
        }}
        onClick={() => {
          if (!onOpen || !hot) return;
          const d = lastDown.current;
          if (d && d.type !== "mouse" && !d.same) return;
          onOpen(hot.i);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && onOpen && hot) {
            e.preventDefault();
            onOpen(hot.i);
            return;
          }
          handlers.onKeyDown(e);
        }}
        style={onOpen && hot ? { cursor: "pointer" } : undefined}
      >
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden>
          {bandRect ? (
            <rect
              x={g.x0}
              y={bandRect.top}
              width={g.x1 - g.x0}
              height={bandRect.h}
              fill="var(--ww-surface-sunken)"
            />
          ) : null}
          {xBandRect ? (
            <rect
              x={xBandRect.left}
              y={g.top}
              width={xBandRect.w}
              height={g.bottom - g.top}
              fill="var(--ww-surface-sunken)"
            />
          ) : null}
          {xBandRect && xBandLabel ? (
            <text
              x={xBandRect.left + 6}
              y={g.top + FONT + 4}
              textAnchor="start"
              fontSize={FONT}
              fill="var(--ww-text-muted)"
            >
              {xBandLabel}
            </text>
          ) : null}
          {bandRect && band?.label ? (
            <text
              x={g.x1 - 8}
              y={bandRect.top + bandRect.h / 2 + 4}
              textAnchor="end"
              fontSize={FONT}
              fill="var(--ww-text-muted)"
            >
              {band.label}
            </text>
          ) : null}
          {g.yTicks.map((tk) => (
            <g key={`y${tk.v}`}>
              {tk.y !== g.zeroY ? (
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
                {y.fmt(tk.v)}
              </text>
            </g>
          ))}
          {g.xTicks.map((tk, k) => (
            <g key={`x${tk.v}`}>
              {tk.x !== g.zeroX ? (
                <line
                  x1={tk.x}
                  x2={tk.x}
                  y1={g.top}
                  y2={g.bottom}
                  stroke="var(--ww-gridline)"
                />
              ) : null}
              {xPos[k].show ? (
                <text
                  x={xPos[k].x}
                  y={g.bottom + FONT + 5}
                  textAnchor={xPos[k].anchor}
                  fontSize={FONT}
                  fill="var(--ww-text-muted)"
                >
                  {xLabels[k]}
                </text>
              ) : null}
            </g>
          ))}
          <line
            x1={g.x0}
            x2={g.x1}
            y1={g.bottom}
            y2={g.bottom}
            stroke="var(--ww-border)"
          />
          {g.zeroY != null ? (
            <line
              x1={g.x0}
              x2={g.x1}
              y1={g.zeroY}
              y2={g.zeroY}
              stroke="var(--ww-border-dashed)"
            />
          ) : null}
          {g.zeroX != null ? (
            <line
              x1={g.zeroX}
              x2={g.zeroX}
              y1={g.top}
              y2={g.bottom}
              stroke="var(--ww-border-dashed)"
            />
          ) : null}
          {diagEnds ? (
            <line
              x1={g.xOf(diagEnds[0])}
              y1={g.yOf(diagEnds[0])}
              x2={g.xOf(diagEnds[1])}
              y2={g.yOf(diagEnds[1])}
              stroke="var(--ww-text-faint)"
              strokeDasharray="4 3"
            />
          ) : null}
          {corners.map((b) => (
            <text
              key={`q${b.text}`}
              x={b.x}
              y={b.y}
              textAnchor={b.anchor}
              fontSize={FONT}
              fill="var(--ww-text-muted)"
            >
              {b.text}
            </text>
          ))}
          {y.title ? (
            <text
              x={g.x0}
              y={FONT + 2}
              textAnchor="start"
              fontSize={FONT}
              fill="var(--ww-text-muted)"
            >
              {y.title}
            </text>
          ) : null}
          {x.title ? (
            <text
              x={g.x1 - 8}
              y={g.bottom - 6}
              textAnchor="end"
              fontSize={FONT}
              fill="var(--ww-text-muted)"
            >
              {x.title}
            </text>
          ) : null}

          {g.points.map((p) =>
            p.wTop != null && p.wBottom != null ? (
              <g
                key={`w${p.i}`}
                stroke="var(--ww-text-muted)"
                strokeWidth={1.5}
              >
                <line x1={p.cx} x2={p.cx} y1={p.wTop} y2={p.wBottom} />
                <line x1={p.cx - 4} x2={p.cx + 4} y1={p.wTop} y2={p.wTop} />
                <line
                  x1={p.cx - 4}
                  x2={p.cx + 4}
                  y1={p.wBottom}
                  y2={p.wBottom}
                />
              </g>
            ) : null,
          )}
          {g.points.map((p) => (
            <g key={`p${p.i}`}>
              <circle
                cx={p.cx}
                cy={p.cy}
                r={p.r}
                fill={p.color}
                fillOpacity={0.72}
                stroke="var(--ww-surface)"
                strokeWidth={1}
              />
              {p.ring ? (
                <circle
                  cx={p.cx}
                  cy={p.cy}
                  r={p.r + 1.5}
                  fill="none"
                  stroke={p.ring}
                  strokeWidth={1.5}
                />
              ) : null}
            </g>
          ))}
          {names.map((b, k) => (
            <text
              key={`t${k}`}
              x={b.x}
              y={b.y}
              textAnchor={b.anchor}
              fontSize={FONT}
              fill="var(--ww-text)"
              stroke="var(--ww-surface)"
              strokeWidth={3}
              paintOrder="stroke"
            >
              {b.text}
            </text>
          ))}
          {hot ? (
            <circle
              cx={hot.cx}
              cy={hot.cy}
              r={hot.r + 3}
              fill="none"
              stroke="var(--ww-text)"
              strokeWidth={2}
            />
          ) : null}
        </svg>
        {hot ? (
          // 靠上的点(上面放不下一个提示框)把提示框放在点的下面,不盖住图例和标题。
          hot.cy - hot.r < Math.min(TIP_ROOM, H / 2) ? (
            <ChartTip x={hot.cx} y={hot.cy + hot.r + 4} below width={W}>
              {tip(hot.i)}
            </ChartTip>
          ) : (
            <ChartTip x={hot.cx} y={hot.cy - hot.r - 4} width={W}>
              {tip(hot.i)}
            </ChartTip>
          )
        ) : null}
      </div>
    </div>
  );
}
