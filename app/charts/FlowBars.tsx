"use client";

import type { ReactNode } from "react";
import { useElementWidth } from "../useElementWidth";
import { ChartTip } from "./ChartTip";
import { svgX } from "./cursor";
import {
  flowBarsGeometry,
  thinTicks,
  type FlowBarPeriod,
} from "./flowBarsGeometry";
import { periodAt, tickEvery, xScale } from "./levelGeometry";
import { PARTIAL_OPACITY } from "./scale";
import { useChartCursor } from "./useChartCursor";

// 「买入朝上、卖出朝下」的对开柱(资金流向页的全站大单买卖):一条零线,每一段一根柱,买入
// 往上是绿的、卖出往下是红的(买绿卖红是方向语义,和大单流的比例条同一个配色),上下同一个
// 刻度。几何在 ./flowBarsGeometry.ts(有测试),这里只画和管悬停。
//
// 悬停、手指点按或者用方向键选中一段(useChartCursor,和未平仓量页的 LevelChart 同一套交互):
// 那一段整条竖着淡淡地垫一层,提示框写什么由页面给。图按容器实测宽度画,手机上不会撑出横向
// 滚动。只读到一部分的段(partial)画浅一点:柱子是下限。
//
// oneSided:只有朝上的一种(结算清零页的清零成本,红的:那是亏掉的钱)。零线在最底下,
// 左边刻度只写顶上的数和 0;颜色由 fill 给。段里给了 stack(成交额历史的三档)就按截画,
// 每一截的颜色由 stackClasses 里同一位置的 class 给(globals.css 里配,能跟着主题变)。

const PLOT_H = 168;
const PAD = { l: 58, r: 12, t: 16 };
const FONT = 11;
/** 横轴上两个字之间至少隔这么宽。 */
const TICK_GAP = 48;

export function FlowBars({
  from,
  to,
  periods,
  ariaLabel,
  axis,
  upLabel,
  downLabel,
  oneSided = false,
  fill = "var(--ww-up)",
  stackClasses,
  tickLabel,
  tickSteps,
  ticks,
  tip,
}: {
  from: number;
  to: number;
  periods: readonly FlowBarPeriod[];
  ariaLabel: string;
  /** 纵轴的刻度(不带正负号,上下两头是同一个数)。 */
  axis: (v: number) => string;
  /** 零线上下两边各是什么(左边刻度栏里、上下两半正中的小字);oneSided 时不写。 */
  upLabel?: string;
  downLabel?: string;
  /** 只有朝上的一种:零线在最底下,period 的 sell 不看。 */
  oneSided?: boolean;
  /** 朝上那一截的颜色。 */
  fill?: string;
  /** 段里给了 stack 时,从下往上每一截的 class(颜色在 CSS 里)。 */
  stackClasses?: readonly string[];
  /** 第 i 段在横轴上写什么。 */
  tickLabel: (i: number) => string;
  /** 每隔几段写一个字:从这几个步长里挑。 */
  tickSteps: readonly number[];
  /** 想在哪几段写字(比如每天 0 点所在的那一小时);给了就不按步长挑,挤的跳过。 */
  ticks?: readonly number[];
  /** 选中第 i 段时提示框里写什么。 */
  tip: (i: number) => ReactNode;
}) {
  const [box, boxWidth] = useElementWidth();
  const W = Math.max(260, Math.round(boxWidth ?? 560));
  const g = flowBarsGeometry(from, to, periods, {
    width: W,
    plotH: PLOT_H,
    padL: PAD.l,
    padR: PAD.r,
    padT: PAD.t,
    axisH: FONT + 12,
    oneSided,
  });
  const x = xScale(from, to, g.x0, g.x1);
  const n = periods.length;

  const every = tickEvery(n, g.x1 - g.x0, TICK_GAP, tickSteps);
  const labelled = (
    ticks
      ? thinTicks(ticks, (g.x1 - g.x0) / Math.max(1, n), TICK_GAP)
      : periods.map((_, i) => i).filter((i) => (n - 1 - i) % every === 0)
  )
    .filter((i) => i >= 0 && i < n)
    .map((i) => ({ p: periods[i], i }));
  const mid = (p: FlowBarPeriod) =>
    (x(Math.max(p.t0, from)) + x(Math.min(p.t1, to))) / 2;

  const { cursor, handlers } = useChartCursor(n, (clientX, _clientY, el) => {
    if (n === 0) return null;
    const r = el.getBoundingClientRect();
    const px = svgX(clientX, r.left, r.width, W);
    const t = from + ((px - g.x0) / Math.max(1, g.x1 - g.x0)) * (to - from);
    const i = periodAt(periods, Math.min(Math.max(t, from), to - 1));
    return i < 0 ? null : i;
  });

  const cur = cursor != null ? periods[cursor] : null;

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
        <svg
          width={W}
          height={g.height}
          viewBox={`0 0 ${W} ${g.height}`}
          aria-hidden
        >
          {cur ? (
            <rect
              x={x(Math.max(cur.t0, from))}
              y={g.top}
              width={Math.max(
                1,
                x(Math.min(cur.t1, to)) - x(Math.max(cur.t0, from)),
              )}
              height={g.bottom - g.top}
              fill="var(--ww-text)"
              opacity={0.06}
            />
          ) : null}
          <line
            x1={g.x0}
            x2={g.x1}
            y1={g.top}
            y2={g.top}
            stroke="var(--ww-gridline)"
          />
          <line
            x1={g.x0}
            x2={g.x1}
            y1={g.bottom}
            y2={g.bottom}
            stroke="var(--ww-gridline)"
          />
          {/* 「买入」「卖出」写在左边刻度那一栏,零线上下各一半的正中:写在图底下会和横轴
              最左边那个字撞上。 */}
          {!oneSided && upLabel ? (
            <text
              x={g.x0 - 6}
              y={(g.top + g.mid) / 2 + 4}
              textAnchor="end"
              fontSize={FONT}
              fill="var(--ww-text-muted)"
            >
              {upLabel}
            </text>
          ) : null}
          {!oneSided && downLabel ? (
            <text
              x={g.x0 - 6}
              y={(g.mid + g.bottom) / 2 + 4}
              textAnchor="end"
              fontSize={FONT}
              fill="var(--ww-text-muted)"
            >
              {downLabel}
            </text>
          ) : null}
          {g.bars.length > 0 ? (
            <>
              <text
                x={g.x0 - 6}
                y={g.top + 8}
                textAnchor="end"
                fontSize={FONT}
                fill="var(--ww-text-muted)"
              >
                {axis(g.max)}
              </text>
              <text
                x={g.x0 - 6}
                y={g.mid + 4}
                textAnchor="end"
                fontSize={FONT}
                fill="var(--ww-text-muted)"
              >
                0
              </text>
              {oneSided ? null : (
                <text
                  x={g.x0 - 6}
                  y={g.bottom}
                  textAnchor="end"
                  fontSize={FONT}
                  fill="var(--ww-text-muted)"
                >
                  {axis(g.max)}
                </text>
              )}
            </>
          ) : null}
          {g.bars.map((b) => (
            <g key={b.i} opacity={b.partial ? PARTIAL_OPACITY : undefined}>
              {b.segs
                ? b.segs.map((sg, k) =>
                    sg.h > 0 ? (
                      <rect
                        key={k}
                        className={stackClasses?.[k]}
                        x={b.x}
                        y={sg.y}
                        width={b.w}
                        height={sg.h}
                        rx={Math.min(1, b.w / 2, sg.h / 2)}
                      />
                    ) : null,
                  )
                : null}
              {!b.segs && b.buyH > 0 ? (
                <rect
                  x={b.x}
                  y={b.buyY}
                  width={b.w}
                  height={b.buyH}
                  rx={Math.min(2, b.w / 2, b.buyH / 2)}
                  fill={fill}
                />
              ) : null}
              {b.sellH > 0 ? (
                <rect
                  x={b.x}
                  y={g.mid}
                  width={b.w}
                  height={b.sellH}
                  rx={Math.min(2, b.w / 2, b.sellH / 2)}
                  fill="var(--ww-down)"
                />
              ) : null}
            </g>
          ))}
          <line
            x1={g.x0}
            x2={g.x1}
            y1={g.mid}
            y2={g.mid}
            stroke="var(--ww-border)"
          />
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
          <ChartTip x={mid(cur)} width={W}>
            {tip(cursor)}
          </ChartTip>
        ) : null}
      </div>
    </div>
  );
}
