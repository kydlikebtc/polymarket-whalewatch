"use client";

import { useRef, type ReactNode } from "react";
import { useElementWidth } from "../useElementWidth";
import { ChartTip } from "./ChartTip";
import { svgX } from "./cursor";
import { thinTicks } from "./flowBarsGeometry";
import { tickEvery } from "./levelGeometry";
import { PARTIAL_OPACITY } from "./scale";
import {
  lastPointIn,
  nearestSlot,
  timePanesGeometry,
  type PaneGeometry,
  type PaneSpec,
  type Slot,
} from "./timePanesGeometry";
import { useChartCursor } from "./useChartCursor";

// 多格时间图(图表化 V1,2026-11-13):几格上下排、共用一条时间轴和一条悬停竖条,每格自己一根
// 纵轴。几何在 ./timePanesGeometry.ts(有测试,五种格的画法和缺数规矩写在那个文件头),这里
// 只画和管悬停。
//
// 颜色:线缺省是正文色;柱子(金额)是灰的;正负柱和蜡烛是涨跌色(涨绿跌红,0 是灰);堆叠
// 用页面给的类别色(--ww-series-*)。网格、刻度、小标是灰的。直接标名的字是灰的,前面一小段
// 线是那条线的颜色:字不穿系列色。
//
// 悬停、手指点按或者用方向键选中一段(useChartCursor,和 LevelChart、FlowBars 同一套手感):
// 那一段整条竖着淡淡地垫一层(段太窄就画一条竖线),线上落在这一段里的最后一个读数放大,
// 提示框写什么由页面给。只读到一部分的段柱子和蜡烛画浅(PARTIAL_OPACITY),整段没读到的段
// 垫灰底。图按容器实测宽度画,窄屏(< 520px)每格用 hNarrow(缺省 h 的四分之三)。给了
// onOpen 的(和 ScatterChart 一样):鼠标点一下、回车打开选中的那一段;手指先点一下看读数,
// 再点同一段才打开(日历顶上的结算潮点柱子把表筛到那一天)。
//
// spark:指标卡下面的小走势(图表化 V3)。一格,不写刻度和时间、不留刻度栏,线头画一个
// 小点;纵轴不取整(tight),线和柱子占满整格高,看的是形状,数在卡片上。悬停、点按、方向键
// 照旧,提示框窄一点(卡片比大图窄)。高度就是那一格的 h。

export type TimePane = PaneSpec & {
  /** 这一格纵轴刻度怎么写。 */
  axis: (v: number) => string;
  /** bars 的填充(令牌);缺省是灰的(.tp-bar)。 */
  fill?: string;
};

const FONT = 11;
const NARROW = 520;
/** 横轴上两个字之间至少隔这么宽。 */
const TICK_GAP = 48;

const toneFill = (sign: 1 | 0 | -1): string =>
  sign > 0
    ? "var(--ww-up)"
    : sign < 0
      ? "var(--ww-down)"
      : "var(--ww-text-muted)";

/** 提示框最宽多少(.lag-tip--wide)。 */
const TIP_W = 240;

export function TimePanes({
  from,
  to,
  slots,
  panes,
  ariaLabel,
  tickLabel,
  tickSteps,
  ticks,
  tip,
  padL = 58,
  spark = false,
  tipInside = false,
  onOpen,
}: {
  from: number;
  to: number;
  /** 横轴上的段(悬停、柱子、蜡烛都按段);和各格的 values / candles 一一对应。 */
  slots: readonly Slot[];
  panes: readonly TimePane[];
  ariaLabel: string;
  /** 第 i 段在横轴上写什么(spark 不写,可以不给)。 */
  tickLabel?: (i: number) => string;
  /** 每隔几段写一个字:从这几个步长里挑。 */
  tickSteps?: readonly number[];
  /** 想在哪几段写字(比如每天 0 点所在的那一小时);给了就不按步长挑,挤的跳过。 */
  ticks?: readonly number[];
  /** 选中第 i 段时提示框里写什么。 */
  tip: (i: number) => ReactNode;
  /** 左边刻度栏的宽度。 */
  padL?: number;
  /** 指标卡下面的小走势(见文件头)。 */
  spark?: boolean;
  /**
   * 提示框放进图里、贴着第一格的上沿,摆在竖条的另一边(左半边选中就放右边):行数多的提示框
   * (K 线)放在图上面会盖住上面的按钮。
   */
  tipInside?: boolean;
  /** 点一下(手指点第二下)或回车「打开」第 i 段;页面决定做什么。 */
  onOpen?: (i: number) => void;
}) {
  const [box, boxWidth] = useElementWidth();
  const W = Math.max(
    spark ? 60 : 260,
    Math.round(boxWidth ?? (spark ? 180 : 560)),
  );
  const g = timePanesGeometry(
    from,
    to,
    slots,
    panes,
    spark
      ? {
          width: W,
          padL: 1,
          padR: 4,
          padT: 4,
          gap: 0,
          labelH: 0,
          axisH: 2,
          fontSize: FONT,
          narrow: false,
          tight: true,
        }
      : {
          width: W,
          padL,
          padR: 12,
          padT: 6,
          gap: 10,
          labelH: 18,
          axisH: FONT + 12,
          fontSize: FONT,
          narrow: W < NARROW,
        },
  );
  const n = slots.length;
  const { cursor, handlers } = useChartCursor(n, (clientX, _clientY, el) => {
    if (n === 0) return null;
    const r = el.getBoundingClientRect();
    const i = nearestSlot(g.slots, svgX(clientX, r.left, r.width, W));
    return i < 0 ? null : i;
  });

  const every = tickEvery(n, g.x1 - g.x0, TICK_GAP, tickSteps ?? [1]);
  const labelled =
    spark || !tickLabel
      ? []
      : (ticks
          ? thinTicks(ticks, (g.x1 - g.x0) / Math.max(1, n), TICK_GAP)
          : slots.map((_, i) => i).filter((i) => (n - 1 - i) % every === 0)
        ).filter((i) => i >= 0 && i < n);

  const cur = cursor != null ? g.slots[cursor] : null;
  const curSlot = cursor != null ? slots[cursor] : null;
  const lastDown = useRef<{ type: string; same: boolean } | null>(null);
  const slotAt = (clientX: number, el: HTMLElement): number => {
    const r = el.getBoundingClientRect();
    return nearestSlot(g.slots, svgX(clientX, r.left, r.width, W));
  };

  return (
    <div className={spark ? "tp-spark" : "lag-chart"}>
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
          if (!onOpen) return;
          const i = slotAt(e.clientX, e.currentTarget);
          lastDown.current = {
            type: e.pointerType,
            same: i >= 0 && before === i,
          };
        }}
        onClick={() => {
          if (!onOpen || cursor == null) return;
          const d = lastDown.current;
          if (d && d.type !== "mouse" && !d.same) return;
          onOpen(cursor);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && onOpen && cursor != null) {
            e.preventDefault();
            onOpen(cursor);
            return;
          }
          handlers.onKeyDown(e);
        }}
        style={onOpen && cursor != null ? { cursor: "pointer" } : undefined}
      >
        <svg
          width={W}
          height={g.height}
          viewBox={`0 0 ${W} ${g.height}`}
          aria-hidden
        >
          {g.slots.map((s, i) =>
            slots[i].missing ? (
              <rect
                key={`m${i}`}
                x={s.left}
                y={g.top}
                width={Math.max(1, s.right - s.left)}
                height={g.bottom - g.top}
                fill="var(--ww-surface-sunken)"
              />
            ) : null,
          )}
          {cur ? (
            cur.right - cur.left >= 4 ? (
              <rect
                x={cur.left}
                y={g.top}
                width={cur.right - cur.left}
                height={g.bottom - g.top}
                fill="var(--ww-text)"
                opacity={0.06}
              />
            ) : (
              <line
                x1={cur.mid}
                x2={cur.mid}
                y1={g.top}
                y2={g.bottom}
                stroke="var(--ww-text-faint)"
                strokeDasharray="3 3"
              />
            )
          ) : null}
          {g.panes.map((p, k) => (
            <Pane
              key={k}
              p={p}
              spec={panes[k]}
              x0={g.x0}
              x1={g.x1}
              xOf={g.xOf}
              hot={curSlot}
              spark={spark}
              range={[from, to]}
            />
          ))}
          {labelled.map((i) => (
            <text
              key={`t${i}`}
              x={g.slots[i].mid}
              y={g.axisY}
              textAnchor="middle"
              fontSize={FONT}
              fill="var(--ww-text-muted)"
            >
              {tickLabel?.(i)}
            </text>
          ))}
        </svg>
        {cur && cursor != null ? (
          tipInside ? (
            <ChartTip
              x={
                cur.mid > (g.x0 + g.x1) / 2
                  ? g.x0 + TIP_W / 2 + 4
                  : g.x1 - TIP_W / 2 - 4
              }
              y={g.top}
              below
              width={W}
            >
              {tip(cursor)}
            </ChartTip>
          ) : (
            <ChartTip
              x={cur.mid}
              width={W}
              maxW={spark ? Math.min(180, W) : 240}
            >
              {tip(cursor)}
            </ChartTip>
          )
        ) : null}
      </div>
    </div>
  );
}

function Pane({
  p,
  spec,
  x0,
  x1,
  xOf,
  hot,
  spark,
  range,
}: {
  p: PaneGeometry;
  spec: TimePane;
  x0: number;
  x1: number;
  xOf: (t: number) => number;
  /** 选中的那一段:线上落在这一段里的最后一个读数放大。 */
  hot: Slot | null;
  /** 小走势:不画刻度,线头画一个小点。 */
  spark: boolean;
  /** 横轴的范围(线头那个点只找这里面的读数)。 */
  range: [number, number];
}) {
  return (
    <g>
      {p.labelY != null && spec.label ? (
        <text x={x0} y={p.labelY} fontSize={FONT} fill="var(--ww-text-muted)">
          {spec.label}
        </text>
      ) : null}
      {/* 网格是发丝线;零线、底线是边框色(画在数据后面那一条见下)。小走势不画。 */}
      {(spark ? [] : p.ticks).map((tk) => (
        <g key={tk.v}>
          {tk.y !== p.zeroY ? (
            <line
              x1={x0}
              x2={x1}
              y1={tk.y}
              y2={tk.y}
              stroke="var(--ww-gridline)"
            />
          ) : null}
          <text
            x={x0 - 6}
            y={tk.y + 4}
            textAnchor="end"
            fontSize={FONT}
            fill="var(--ww-text-muted)"
          >
            {spec.axis(tk.v)}
          </text>
        </g>
      ))}

      {p.areas.map((a, k) => (
        <g key={`a${k}`}>
          <path d={a.d} fill={a.color} opacity={0.9} />
          {a.layer > 0 ? (
            <path
              d={a.edge}
              fill="none"
              stroke="var(--ww-surface)"
              strokeWidth={1}
            />
          ) : null}
        </g>
      ))}
      {p.stacks.map((b) => (
        <g key={`s${b.i}`} opacity={b.partial ? PARTIAL_OPACITY : undefined}>
          {b.segs.map((sg, k) =>
            sg.h > 0 ? (
              <rect
                key={k}
                x={b.x}
                y={sg.y}
                width={b.w}
                height={sg.h}
                rx={Math.min(1, b.w / 2, sg.h / 2)}
                fill={sg.color}
              />
            ) : null,
          )}
        </g>
      ))}
      {p.bars.map((b) => (
        <rect
          key={`b${b.i}${b.sign < 0 ? "d" : ""}`}
          className={p.kind === "bars" && !spec.fill ? "tp-bar" : undefined}
          x={b.x}
          y={b.y}
          width={b.w}
          height={b.h}
          rx={Math.min(2, b.w / 2, b.h / 2)}
          fill={p.kind === "bars" ? (spec.fill ?? undefined) : toneFill(b.sign)}
          opacity={b.partial ? PARTIAL_OPACITY : undefined}
        />
      ))}
      {p.candles.map((c) => {
        const color = toneFill(c.sign);
        return (
          <g key={`c${c.i}`} opacity={c.partial ? PARTIAL_OPACITY : undefined}>
            <line
              x1={c.cx}
              x2={c.cx}
              y1={c.wickTop}
              y2={c.wickBottom}
              stroke={color}
              strokeWidth={1}
            />
            {c.w >= 2.5 ? (
              <rect
                x={c.cx - c.w / 2}
                y={c.bodyY}
                width={c.w}
                height={c.bodyH}
                rx={Math.min(1, c.w / 2)}
                fill={color}
              />
            ) : null}
          </g>
        );
      })}

      {p.flags.map((f, k) => (
        <line
          key={`f${k}`}
          x1={f.x}
          x2={f.x}
          y1={p.top}
          y2={p.bottom}
          stroke={f.color}
          strokeWidth={1.5}
          strokeDasharray="4 3"
        />
      ))}

      {p.marks.map((mk, k) => (
        <circle
          key={`k${k}`}
          cx={mk.x}
          cy={mk.y}
          r={mk.r}
          fill={mk.color}
          stroke="var(--ww-surface)"
          strokeWidth={1.5}
        />
      ))}

      {p.zeroY != null ? (
        <line
          x1={x0}
          x2={x1}
          y1={p.zeroY}
          y2={p.zeroY}
          stroke="var(--ww-border)"
        />
      ) : null}
      {p.refY != null ? (
        <line
          x1={x0}
          x2={x1}
          y1={p.refY}
          y2={p.refY}
          stroke="var(--ww-text-faint)"
          strokeDasharray="4 3"
        />
      ) : null}

      {p.lines.map((ln, k) =>
        ln.areas.map((d, j) => (
          <path key={`f${k}-${j}`} d={d} className="tp-fill" />
        )),
      )}
      {p.lines.map((ln, k) => (
        <g key={`l${k}`} opacity={ln.opacity}>
          {ln.paths.map((d, j) => (
            <path
              key={j}
              d={d}
              fill="none"
              stroke={ln.color}
              strokeWidth={ln.width}
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeDasharray={ln.dashed ? "4 3" : undefined}
            />
          ))}
          {ln.dots.map((d, j) => (
            <circle key={j} cx={d.x} cy={d.y} r={2.5} fill={ln.color} />
          ))}
        </g>
      ))}
      {spark && spec.kind === "line"
        ? spec.series.map((s, k) => {
            const pt = lastPointIn(s.points, range[0], range[1] + 1);
            return pt ? (
              <circle
                key={`d${k}`}
                cx={xOf(pt.t)}
                cy={p.yOf(pt.v)}
                r={2}
                fill={s.color ?? "var(--ww-text)"}
              />
            ) : null;
          })
        : null}
      {hot && spec.kind === "line"
        ? spec.series.map((s, k) => {
            const pt = lastPointIn(s.points, hot.t0, hot.t1);
            if (!pt) return null;
            return (
              <circle
                key={`h${k}`}
                cx={xOf(pt.t)}
                cy={p.yOf(pt.v)}
                r={4.5}
                fill={s.color ?? "var(--ww-text)"}
                stroke="var(--ww-surface)"
                strokeWidth={2}
              />
            );
          })
        : null}
      {p.endLabels.map((l) => (
        <g key={`e${l.text}`}>
          <line
            x1={l.x}
            x2={l.x + 8}
            y1={l.y}
            y2={l.y}
            stroke={l.color}
            strokeWidth={2}
            strokeLinecap="round"
          />
          <text
            x={l.x + 12}
            y={l.y + 4}
            fontSize={FONT}
            fill="var(--ww-text-muted)"
          >
            {l.text}
          </text>
        </g>
      ))}
    </g>
  );
}
