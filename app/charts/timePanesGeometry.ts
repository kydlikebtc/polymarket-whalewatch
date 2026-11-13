// 多格时间图(TimePanes.tsx)的几何(纯函数,有测试)。组件只负责画和管悬停。
//
// 几格上下排,共用一条时间轴和同一组「段」(一小时、一天、5 分钟一根蜡烛),每格自己一根
// 纵轴(一格一个纵轴,不叠双轴:两个量级不同的数放上下两格,对齐的是时间,不是刻度)。
// 每格是下面六种之一:
//   - line:一条或几条线。读数带自己的时刻(未平仓量每 10 分钟一个,不必和段对齐);null 把线
//     断开,前后都是缺口的落单点画成小圆点。纵轴按读数的最低、最高各留 8% 再取整,不从 0
//     起;读数全是非负的,下端不低于 0。给了 min、max 就用这个范围(小走势不取整)。可以给一条
//     虚的参考线(50¢、100%)。fill 的线下面
//     垫一层浅灰的面积(到这一格的底),一段连续的线一块。
//   - bars:每段一根从 0 往上的柱(成交额)。没读数的段不画;读到 0 也不画,提示框里照写 0。
//     给了 max 的纵轴至少到 max(品类小倍图几张卡同一把刻度)。
//   - diverging:每段一根以 0 为轴的正负柱(净买入、净变化),上下同一个刻度。没读数的段
//     不画;正好是 0 的段画一根灰的矮柱,和「没读数」分开。
//   - updown:每段两根从 0 出发的柱,上面一根往上(买入,绿)、下面一根往下(卖出,红),上下同一个
//     刻度(资金流向页的主动买卖)。没读数的段不画;两边都读到 0 画一根灰的矮柱。
//   - stack:几个系列按固定顺序从下往上堆(按品类的未平仓量),画成面积或柱;percent 时每段
//     换成占比,堆满 100%。一段里全部系列都没读数就断开;某个系列缺读数当 0 堆。signed 的柱
//     读数有正有负(每天各品类的净流):正的从 0 往上堆,负的从 0 往下堆,同一个系列顺序。
//   - candles:每段一根蜡烛(开高低收)。收比开高是绿、低是红、一样是灰。给了 max 的纵轴
//     留白不越过它(价格不过 100¢)。marks 是叠在上面的点(市场卡的本站告警),flags 是
//     从上到下的一条竖虚线(UMA 结算进度变化),都自带时刻,不必和段对齐。
//
// 只读到一部分的段(partial:一天里有几个小时没读全、这一段还没走完)照画,组件把柱子和蜡烛
// 画浅一点:它们是下限。整段没读到的段(missing)垫一条灰底,提示框说为什么。

import { stackSegs } from "./flowBarsGeometry";
import { xScale } from "./levelGeometry";
import {
  linear,
  niceDomain,
  paddedDomain,
  r1,
  spreadLabels,
  symmetricDomain,
  textWidth,
  tickCountFor,
  tightDomain,
  zeroDomain,
  type NiceDomain,
} from "./scale";

export interface Slot {
  t0: number;
  t1: number;
  /** 只读到一部分,数是下限:柱子和蜡烛画浅。 */
  partial?: boolean;
  /** 整段没读到:垫一条灰底。 */
  missing?: boolean;
}

export interface TimePoint {
  t: number;
  v: number;
}

export interface Candle {
  o: number;
  h: number;
  l: number;
  c: number;
}

/** 蜡烛格上叠的一个点(本站告警):时刻、和蜡烛同单位的值、颜色(令牌)、半径。 */
export interface PaneMark {
  t: number;
  v: number;
  color: string;
  r: number;
}

export interface LineSeries {
  /** 读数;null 把线断开。 */
  points: readonly (TimePoint | null)[];
  /** 线的颜色(令牌);缺省是正文色。 */
  color?: string;
  /** 右端直接标的名字;不给就不标。 */
  label?: string;
  /** 线宽,缺省 2。 */
  width?: number;
  dashed?: boolean;
  /** 缺省 1;单独一条正文色的线用 0.75(和 LevelChart 一样)。 */
  opacity?: number;
  /** 线下面垫一层浅灰的面积(一条单独的水位线:全站未平仓量)。 */
  fill?: boolean;
}

export interface StackSeries {
  /** 每段一个数,和 slots 一一对应;null 是这一段这个系列没读数。 */
  values: readonly (number | null)[];
  color: string;
  label?: string;
}

interface PaneBase {
  /** 这一格的高度(像素),不含上面那一行小标。 */
  h: number;
  /** 窄屏时的高度;缺省是 h 的 0.75。 */
  hNarrow?: number;
  /** 这一格左上角写的那一行小字;不给就不留那一行。 */
  label?: string;
}

export type PaneSpec = PaneBase &
  (
    | {
        kind: "line";
        series: readonly LineSeries[];
        /** 一条虚的参考线(和读数同单位)。 */
        ref?: number;
        /** 给了就用这个范围(比如价格 0…100¢),不按读数撑。 */
        min?: number;
        max?: number;
      }
    | {
        kind: "bars";
        values: readonly (number | null)[];
        /** 纵轴至少到这么高(几张小图用同一把刻度时给同一个数)。 */
        max?: number;
      }
    | { kind: "diverging"; values: readonly (number | null)[] }
    | {
        kind: "updown";
        /** 往上那一根(买入)、往下那一根(卖出),都是非负的数;null 是没读数。 */
        up: readonly (number | null)[];
        down: readonly (number | null)[];
      }
    | {
        kind: "stack";
        series: readonly StackSeries[];
        shape: "area" | "bars";
        percent?: boolean;
        /**
         * 只给柱:读数有正有负,正的从 0 往上按系列顺序堆,负的从 0 往下堆(每天各品类的净流)。
         * 纵轴从最低的负堆到最高的正堆,0 那条线画出来。
         */
        signed?: boolean;
      }
    | {
        kind: "candles";
        candles: readonly (Candle | null)[];
        /** 纵轴的留白不越过这个数(价格的 100¢)。 */
        max?: number;
        /** 叠在蜡烛上的点;纵轴把它们也框进来,横轴范围外的不画。 */
        marks?: readonly PaneMark[];
        /** 一个时刻的竖虚线(颜色是令牌);横轴范围外的不画。 */
        flags?: readonly { t: number; color: string }[];
      }
  );

export interface TimePanesLayout {
  width: number;
  padL: number;
  /** 右边至少留这么宽;有直接标名的线时按名字的宽度再加。 */
  padR: number;
  padT: number;
  /** 两格之间的空隙。 */
  gap: number;
  /** 一格上面那一行小标的高度。 */
  labelH: number;
  /** 底下写时间那一行的高度。 */
  axisH: number;
  fontSize: number;
  /** 窄屏:用 hNarrow。 */
  narrow?: boolean;
  /**
   * 纵轴不取整到刻度,让线和柱子占满整格高(scale.ts 的 tightDomain)。只给不写刻度的小走势
   * 用;线、柱、正负柱三种格认它,堆叠和 K 线照旧取整。
   */
  tight?: boolean;
}

export interface LineGeom {
  paths: string[];
  /** fill 的线:每段连续的线下面那块面积(闭合到这一格的底);不 fill 是空的。 */
  areas: string[];
  dots: { x: number; y: number }[];
  color: string;
  width: number;
  dashed: boolean;
  opacity: number;
}

export interface BarGeom {
  i: number;
  x: number;
  y: number;
  w: number;
  h: number;
  sign: 1 | 0 | -1;
  partial: boolean;
}

export interface AreaGeom {
  /** 一层(一个系列)连续的一段:闭合的 path。 */
  d: string;
  /** 这一层的上沿(画一道卡面色的细线,把相邻两层分开)。 */
  edge: string;
  color: string;
  layer: number;
}

export interface StackBarGeom {
  i: number;
  x: number;
  w: number;
  segs: { y: number; h: number; color: string }[];
  partial: boolean;
}

export interface CandleGeom {
  i: number;
  cx: number;
  w: number;
  bodyY: number;
  bodyH: number;
  wickTop: number;
  wickBottom: number;
  sign: 1 | 0 | -1;
  partial: boolean;
}

export interface MarkGeom {
  x: number;
  y: number;
  r: number;
  color: string;
}

export interface EndLabel {
  text: string;
  /** 色块那一小段线的起点;字从 x + 12 起。 */
  x: number;
  y: number;
  color: string;
}

export interface PaneGeometry {
  kind: PaneSpec["kind"];
  /** 小标那一行的基线;没有小标是 null。 */
  labelY: number | null;
  top: number;
  bottom: number;
  domain: NiceDomain;
  ticks: { v: number; y: number }[];
  /** 零线(柱子、正负柱、跨零的线和堆叠的底);没有是 null。 */
  zeroY: number | null;
  /** 参考线;没有是 null。 */
  refY: number | null;
  lines: LineGeom[];
  bars: BarGeom[];
  areas: AreaGeom[];
  stacks: StackBarGeom[];
  candles: CandleGeom[];
  /** 蜡烛格上叠的点,按给的顺序(后画的在上面)。 */
  marks: MarkGeom[];
  /** 蜡烛格上的竖虚线。 */
  flags: { x: number; color: string }[];
  endLabels: EndLabel[];
  /** 读数 → 这一格里的纵坐标(悬停时放大的那个点用)。 */
  yOf: (v: number) => number;
}

export interface SlotGeom {
  left: number;
  right: number;
  mid: number;
}

export interface TimePanesGeometry {
  width: number;
  height: number;
  x0: number;
  x1: number;
  /** 整片(第一格的上沿到最后一格的下沿):悬停的那一竖条画在这里。 */
  top: number;
  bottom: number;
  /** 底下时间那一行字的基线。 */
  axisY: number;
  slots: SlotGeom[];
  panes: PaneGeometry[];
  /** 时刻 → 横坐标。 */
  xOf: (t: number) => number;
}

/** 直接标名最多占图宽的这么多;再宽就不标(图例里有)。 */
const LABEL_ROOM_MAX = 0.3;
const MIN_BAR = 1.5;

/** 一段里的柱子、蜡烛多宽:段宽的七成,夹在 [lo, hi] 里。 */
export function markWidth(slotW: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, slotW * 0.7));
}

/**
 * 读数 → 一段段连续的折线和落单的点(null 断开)。给了 baseY 的,每段连续的线再给一块闭合到
 * baseY 的面积(落单的点没有面积)。
 */
export function lineRuns(
  points: readonly (TimePoint | null)[],
  x: (t: number) => number,
  y: (v: number) => number,
  baseY?: number,
): { paths: string[]; dots: { x: number; y: number }[]; areas: string[] } {
  const paths: string[] = [];
  const dots: { x: number; y: number }[] = [];
  const areas: string[] = [];
  let run: { x: number; y: number }[] = [];
  const flush = () => {
    if (run.length === 1) dots.push(run[0]);
    else if (run.length > 1) {
      const d = run
        .map((p, i) => `${i === 0 ? "M" : "L"}${p.x},${p.y}`)
        .join(" ");
      paths.push(d);
      if (baseY != null) {
        const b = r1(baseY);
        areas.push(`${d} L${run[run.length - 1].x},${b} L${run[0].x},${b} Z`);
      }
    }
    run = [];
  };
  for (const p of points) {
    if (p == null || !Number.isFinite(p.v)) flush();
    else run.push({ x: r1(x(p.t)), y: r1(y(p.v)) });
  }
  flush();
  return { paths, dots, areas };
}

/** 落在 [t0, t1) 里的最后一个读数(悬停时把它放大)。 */
export function lastPointIn(
  points: readonly (TimePoint | null)[],
  t0: number,
  t1: number,
): TimePoint | null {
  let hit: TimePoint | null = null;
  for (const p of points) {
    if (p != null && Number.isFinite(p.v) && p.t >= t0 && p.t < t1) hit = p;
  }
  return hit;
}

/**
 * 横坐标落在哪一段里;段和段之间有空(按天的柱子)或者在两头外面,就取最近的那一段。
 * 没有段是 −1。
 */
export function nearestSlot(slots: readonly SlotGeom[], px: number): number {
  let best = -1;
  let bestGap = Infinity;
  let bestMid = Infinity;
  slots.forEach((s, i) => {
    const gap = px < s.left ? s.left - px : px > s.right ? px - s.right : 0;
    const mid = Math.abs(px - s.mid);
    if (gap < bestGap || (gap === bestGap && mid < bestMid)) {
      best = i;
      bestGap = gap;
      bestMid = mid;
    }
  });
  return best;
}

function finite(v: number | null | undefined): v is number {
  return v != null && Number.isFinite(v);
}

/** 每段的堆叠:从下往上的累计值(percent 时是占比);整段没读数是 null。 */
export function stackCumulative(
  series: readonly StackSeries[],
  n: number,
  percent: boolean,
): (number[] | null)[] {
  const out: (number[] | null)[] = [];
  for (let i = 0; i < n; i++) {
    const vals = series.map((s) => s.values[i]);
    if (!vals.some(finite)) {
      out.push(null);
      continue;
    }
    const parts = vals.map((v) => (finite(v) && v > 0 ? v : 0));
    const total = parts.reduce((a, b) => a + b, 0);
    if (percent && !(total > 0)) {
      out.push(null);
      continue;
    }
    let acc = 0;
    out.push(
      parts.map((v) => {
        acc += percent ? v / total : v;
        return acc;
      }),
    );
  }
  return out;
}

export function timePanesGeometry(
  from: number,
  to: number,
  slots: readonly Slot[],
  panes: readonly PaneSpec[],
  L: TimePanesLayout,
): TimePanesGeometry {
  // 右端直接标名要的宽度。
  let labelRoom = 0;
  for (const p of panes) {
    // 线和面积堆叠可以在右端直接标名(堆叠柱不标:柱子本身就到右端)。
    if (p.kind !== "line" && !(p.kind === "stack" && p.shape === "area"))
      continue;
    for (const s of p.series) {
      if (s.label)
        labelRoom = Math.max(labelRoom, 14 + textWidth(s.label, L.fontSize));
    }
  }
  const showLabels = labelRoom > 0 && labelRoom <= L.width * LABEL_ROOM_MAX;
  const padR = showLabels ? Math.max(L.padR, labelRoom + 4) : L.padR;
  const x0 = L.padL;
  const x1 = Math.max(x0 + 1, L.width - padR);
  const x = xScale(from, to, x0, x1);

  const slotGeom: SlotGeom[] = slots.map((s) => {
    const left = x(Math.max(s.t0, from));
    const right = x(Math.min(s.t1, to));
    return { left: r1(left), right: r1(right), mid: r1((left + right) / 2) };
  });
  const slotW = (i: number) =>
    Math.max(0, slotGeom[i].right - slotGeom[i].left);

  let y = L.padT;
  const out: PaneGeometry[] = [];
  panes.forEach((p, pi) => {
    if (pi > 0) y += L.gap;
    let labelY: number | null = null;
    if (p.label) {
      labelY = y + L.fontSize;
      y += L.labelH;
    }
    const h = L.narrow ? (p.hNarrow ?? Math.round(p.h * 0.75)) : p.h;
    const top = y;
    const bottom = y + h;
    y = bottom;
    out.push(paneGeometry(p, top, bottom, labelY));
  });

  function paneGeometry(
    p: PaneSpec,
    top: number,
    bottom: number,
    labelY: number | null,
  ): PaneGeometry {
    const h = bottom - top;
    const count = tickCountFor(h);
    const base: Omit<
      PaneGeometry,
      "domain" | "ticks" | "zeroY" | "refY" | "yOf"
    > = {
      kind: p.kind,
      labelY,
      top,
      bottom,
      lines: [],
      bars: [],
      areas: [],
      stacks: [],
      candles: [],
      marks: [],
      flags: [],
      endLabels: [],
    };
    const finish = (
      domain: NiceDomain,
      extra: Partial<PaneGeometry> & {
        zeroY?: number | null;
        refY?: number | null;
      },
    ): PaneGeometry => {
      const yv = linear(domain.lo, domain.hi, bottom, top);
      return {
        ...base,
        domain,
        ticks: domain.ticks.map((v) => ({ v, y: r1(yv(v)) })),
        zeroY: null,
        refY: null,
        yOf: yv,
        ...extra,
      };
    };

    if (p.kind === "line") {
      const vals: number[] = [];
      for (const s of p.series) {
        for (const pt of s.points) {
          if (pt != null && Number.isFinite(pt.v) && pt.t >= from && pt.t <= to)
            vals.push(pt.v);
        }
      }
      const extra = p.ref != null ? [p.ref] : [];
      // 小走势给了范围(品类小倍图几张卡同一把刻度):就用这个范围,不取整,读数更高按读数。
      const domain =
        p.min != null && p.max != null
          ? L.tight
            ? tightDomain([p.min, p.max, ...vals], "padded", 0)
            : niceDomain(p.min, p.max, count)
          : L.tight
            ? tightDomain([...vals, ...extra], "padded")
            : paddedDomain(vals, count, { extra });
      const yv = linear(domain.lo, domain.hi, bottom, top);
      const lines: LineGeom[] = p.series.map((s) => {
        const inRange = s.points.map((pt) =>
          pt == null ? null : pt.t < from || pt.t > to ? undefined : pt,
        );
        // 范围外的读数不画,也不算缺口。
        const pts = inRange.filter(
          (pt) => pt !== undefined,
        ) as (TimePoint | null)[];
        return {
          ...lineRuns(pts, x, yv, s.fill ? bottom : undefined),
          color: s.color ?? "var(--ww-text)",
          width: s.width ?? 2,
          dashed: s.dashed === true,
          opacity: s.opacity ?? 1,
        };
      });
      const endLabels: EndLabel[] = [];
      if (showLabels) {
        const want: { text: string; y: number; color: string }[] = [];
        for (const s of p.series) {
          if (!s.label) continue;
          let last: TimePoint | null = null;
          for (const pt of s.points) {
            if (
              pt != null &&
              Number.isFinite(pt.v) &&
              pt.t >= from &&
              pt.t <= to
            )
              last = pt;
          }
          if (last)
            want.push({
              text: s.label,
              y: yv(last.v),
              color: s.color ?? "var(--ww-text)",
            });
        }
        const ys = spreadLabels(
          want.map((w) => w.y),
          L.fontSize + 3,
          top + L.fontSize / 2,
          bottom - 2,
        );
        want.forEach((w, k) =>
          endLabels.push({
            text: w.text,
            x: r1(x1 + 6),
            y: ys[k],
            color: w.color,
          }),
        );
      }
      return finish(domain, {
        lines,
        endLabels,
        zeroY: domain.lo < 0 && domain.hi > 0 ? r1(yv(0)) : null,
        refY: p.ref != null ? r1(yv(p.ref)) : null,
      });
    }

    if (p.kind === "bars") {
      let max = p.max != null && p.max > 0 ? p.max : 0;
      for (const v of p.values) if (finite(v)) max = Math.max(max, v);
      const domain = L.tight
        ? tightDomain([max], "zero")
        : zeroDomain(max, count);
      const bars: BarGeom[] = [];
      p.values.forEach((v, i) => {
        if (i >= slots.length || !finite(v) || v <= 0) return;
        const sw = slotW(i);
        if (!(sw > 0)) return;
        const w = markWidth(sw, 1.5, 14);
        const bh = Math.max(MIN_BAR, (v / domain.hi) * h);
        bars.push({
          i,
          x: r1(slotGeom[i].mid - w / 2),
          y: r1(bottom - bh),
          w: r1(w),
          h: r1(bh),
          sign: 1,
          partial: slots[i].partial === true,
        });
      });
      return finish(domain, { bars, zeroY: bottom });
    }

    if (p.kind === "diverging") {
      let max = 0;
      for (const v of p.values) if (finite(v)) max = Math.max(max, Math.abs(v));
      const domain = L.tight
        ? tightDomain([max], "symmetric")
        : symmetricDomain(max);
      const mid = (top + bottom) / 2;
      const half = h / 2;
      const bars: BarGeom[] = [];
      p.values.forEach((v, i) => {
        if (i >= slots.length || !finite(v)) return;
        const sw = slotW(i);
        if (!(sw > 0)) return;
        const w = markWidth(sw, 1.5, 14);
        const sign: 1 | 0 | -1 = v > 0 ? 1 : v < 0 ? -1 : 0;
        const bh =
          sign === 0
            ? MIN_BAR
            : Math.max(MIN_BAR, (Math.abs(v) / domain.hi) * half);
        bars.push({
          i,
          x: r1(slotGeom[i].mid - w / 2),
          y: r1(sign >= 0 ? mid - bh : mid),
          w: r1(w),
          h: r1(bh),
          sign,
          partial: slots[i].partial === true,
        });
      });
      return finish(domain, { bars, zeroY: r1(mid) });
    }

    if (p.kind === "updown") {
      let max = 0;
      for (const v of p.up) if (finite(v)) max = Math.max(max, Math.abs(v));
      for (const v of p.down) if (finite(v)) max = Math.max(max, Math.abs(v));
      const domain = L.tight
        ? tightDomain([max], "symmetric")
        : symmetricDomain(max);
      const mid = (top + bottom) / 2;
      const half = h / 2;
      const bars: BarGeom[] = [];
      for (let i = 0; i < slots.length; i++) {
        const u = p.up[i];
        const d = p.down[i];
        if (!finite(u) && !finite(d)) continue;
        const sw = slotW(i);
        if (!(sw > 0)) continue;
        const w = markWidth(sw, 1.5, 14);
        const x = r1(slotGeom[i].mid - w / 2);
        const partial = slots[i].partial === true;
        const len = (v: number) =>
          Math.max(MIN_BAR, (Math.abs(v) / domain.hi) * half);
        if (finite(u) && u !== 0) {
          const bh = len(u);
          bars.push({
            i,
            x,
            y: r1(mid - bh),
            w: r1(w),
            h: r1(bh),
            sign: 1,
            partial,
          });
        }
        if (finite(d) && d !== 0) {
          const bh = len(d);
          bars.push({
            i,
            x,
            y: r1(mid),
            w: r1(w),
            h: r1(bh),
            sign: -1,
            partial,
          });
        }
        if ((!finite(u) || u === 0) && (!finite(d) || d === 0)) {
          bars.push({
            i,
            x,
            y: r1(mid - MIN_BAR / 2),
            w: r1(w),
            h: MIN_BAR,
            sign: 0,
            partial,
          });
        }
      }
      return finish(domain, { bars, zeroY: r1(mid) });
    }

    if (p.kind === "stack" && p.shape === "bars" && p.signed) {
      let hi = 0;
      let lo = 0;
      for (let i = 0; i < slots.length; i++) {
        let pos = 0;
        let neg = 0;
        for (const s2 of p.series) {
          const v = s2.values[i];
          if (!finite(v)) continue;
          if (v > 0) pos += v;
          else neg += v;
        }
        hi = Math.max(hi, pos);
        lo = Math.min(lo, neg);
      }
      const domain = niceDomain(lo, hi > 0 || lo < 0 ? hi : 1, count);
      const yv = linear(domain.lo, domain.hi, bottom, top);
      const zy = yv(0);
      const stacks: StackBarGeom[] = [];
      for (let i = 0; i < slots.length; i++) {
        const vals = p.series.map((s2) => s2.values[i]);
        if (!vals.some(finite)) continue;
        const sw = slotW(i);
        if (!(sw > 0)) continue;
        const w = markWidth(sw, 1.5, 18);
        let up = 0;
        let down = 0;
        const segs = vals.map((v, k) => {
          const color = p.series[k].color;
          if (!finite(v) || v === 0) return { y: r1(zy), h: 0, color };
          const from = v > 0 ? up : down;
          const to = from + v;
          if (v > 0) up = to;
          else down = to;
          const yTop = Math.min(yv(from), yv(to));
          const raw = Math.abs(yv(to) - yv(from));
          // 同一边第二截起,靠 0 那头让出 1px 的缝。
          const gap = from !== 0 && raw > 2 ? 1 : 0;
          return {
            y: r1(v < 0 ? yTop + gap : yTop),
            h: r1(raw - gap),
            color,
          };
        });
        stacks.push({
          i,
          x: r1(slotGeom[i].mid - w / 2),
          w: r1(w),
          segs,
          partial: slots[i].partial === true,
        });
      }
      return finish(domain, { stacks, zeroY: r1(zy) });
    }

    if (p.kind === "stack") {
      const n = slots.length;
      const cum = stackCumulative(p.series, n, p.percent === true);
      let max = 0;
      for (const c of cum) if (c) max = Math.max(max, c[c.length - 1] ?? 0);
      const domain = p.percent
        ? niceDomain(0, 1, count)
        : zeroDomain(max, count);
      const yv = linear(domain.lo, domain.hi, bottom, top);
      if (p.shape === "bars") {
        const stacks: StackBarGeom[] = [];
        cum.forEach((c, i) => {
          if (!c) return;
          const sw = slotW(i);
          if (!(sw > 0)) return;
          const total = c[c.length - 1] ?? 0;
          if (!(total > 0)) return;
          const w = markWidth(sw, 1.5, 18);
          const parts = c.map((v, k) => v - (k > 0 ? c[k - 1] : 0));
          const segs = stackSegs(parts, bottom, bottom - yv(total));
          stacks.push({
            i,
            x: r1(slotGeom[i].mid - w / 2),
            w: r1(w),
            segs: segs.map((sg, k) => ({ ...sg, color: p.series[k].color })),
            partial: slots[i].partial === true,
          });
        });
        return finish(domain, { stacks, zeroY: bottom });
      }
      // 面积:每层连续的一段一个闭合 path;单独一段读数画成一根柱那么宽。
      const areas: AreaGeom[] = [];
      const runs: number[][] = [];
      let run: number[] = [];
      cum.forEach((c, i) => {
        if (c && slotW(i) > 0) run.push(i);
        else if (run.length) {
          runs.push(run);
          run = [];
        }
      });
      if (run.length) runs.push(run);
      p.series.forEach((s, k) => {
        for (const r of runs) {
          const xs: number[] = [];
          const tops: number[] = [];
          const bots: number[] = [];
          const push = (px: number, i: number) => {
            const c = cum[i] as number[];
            xs.push(r1(px));
            tops.push(r1(yv(c[k])));
            bots.push(r1(yv(k > 0 ? c[k - 1] : 0)));
          };
          if (r.length === 1) {
            const i = r[0];
            const w = markWidth(slotW(i), 2, 14);
            push(slotGeom[i].mid - w / 2, i);
            push(slotGeom[i].mid + w / 2, i);
          } else {
            for (const i of r) push(slotGeom[i].mid, i);
          }
          // 这一层在这一段里一点厚度都没有:不画。
          if (tops.every((t, j) => t === bots[j])) continue;
          const upper = xs
            .map((px, j) => `${j === 0 ? "M" : "L"}${px},${tops[j]}`)
            .join(" ");
          const lower = xs
            .map((_, j) => xs.length - 1 - j)
            .map((j) => `L${xs[j]},${bots[j]}`)
            .join(" ");
          areas.push({
            d: `${upper} ${lower} Z`,
            edge: upper,
            color: s.color,
            layer: k,
          });
        }
      });
      // 右端直接标名:最后一段有读数的那一格,每层写在自己那一截的中间(挤的往两边推开)。
      const endLabels: EndLabel[] = [];
      const lastRun = runs[runs.length - 1];
      const lastI = lastRun ? lastRun[lastRun.length - 1] : -1;
      if (showLabels && lastI >= 0) {
        const c = cum[lastI] as number[];
        const want: { text: string; y: number; color: string }[] = [];
        p.series.forEach((s2, k) => {
          if (!s2.label) return;
          const lo = k > 0 ? c[k - 1] : 0;
          if (!(c[k] > lo)) return;
          want.push({
            text: s2.label,
            y: (yv(c[k]) + yv(lo)) / 2,
            color: s2.color,
          });
        });
        const ys = spreadLabels(
          want.map((w) => w.y),
          L.fontSize + 3,
          top + L.fontSize / 2,
          bottom - 2,
        );
        want.forEach((w, k) =>
          endLabels.push({
            text: w.text,
            x: r1(x1 + 6),
            y: ys[k],
            color: w.color,
          }),
        );
      }
      return finish(domain, { areas, endLabels, zeroY: bottom });
    }

    // candles
    const vals: number[] = [];
    for (const c of p.candles) {
      if (c && [c.o, c.h, c.l, c.c].every(Number.isFinite)) vals.push(c.l, c.h);
    }
    const marks = (p.marks ?? []).filter(
      (m) => Number.isFinite(m.v) && m.t >= from && m.t <= to,
    );
    for (const m of marks) vals.push(m.v);
    const domain = paddedDomain(vals, count, { max: p.max });
    const yv = linear(domain.lo, domain.hi, bottom, top);
    const candles: CandleGeom[] = [];
    p.candles.forEach((c, i) => {
      if (
        i >= slots.length ||
        !c ||
        ![c.o, c.h, c.l, c.c].every(Number.isFinite)
      )
        return;
      const sw = slotW(i);
      if (!(sw > 0)) return;
      const w = markWidth(sw, 1, 11);
      const hi = Math.max(c.o, c.c);
      const lo = Math.min(c.o, c.c);
      const bodyY = yv(hi);
      const bodyH = Math.max(1, yv(lo) - bodyY);
      candles.push({
        i,
        cx: slotGeom[i].mid,
        w: r1(w),
        bodyY: r1(bodyY),
        bodyH: r1(bodyH),
        wickTop: r1(yv(Math.max(c.h, hi))),
        wickBottom: r1(yv(Math.min(c.l, lo))),
        sign: c.c > c.o ? 1 : c.c < c.o ? -1 : 0,
        partial: slots[i].partial === true,
      });
    });
    return finish(domain, {
      candles,
      marks: marks.map((m) => ({
        x: r1(x(m.t)),
        y: r1(yv(m.v)),
        r: m.r,
        color: m.color,
      })),
      flags: (p.flags ?? [])
        .filter((f) => Number.isFinite(f.t) && f.t >= from && f.t <= to)
        .map((f) => ({ x: r1(x(f.t)), color: f.color })),
    });
  }

  const top = out.length ? out[0].top : L.padT;
  const bottom = out.length ? out[out.length - 1].bottom : L.padT;
  return {
    width: L.width,
    height: bottom + L.axisH,
    x0,
    x1,
    top,
    bottom,
    axisY: bottom + L.axisH - 4,
    slots: slotGeom,
    panes: out,
    xOf: x,
  };
}
