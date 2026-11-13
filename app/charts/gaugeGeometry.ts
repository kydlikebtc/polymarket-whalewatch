// 半圆仪表(Gauge.tsx)的几何(纯函数,有测试)。0–100 的读数(确信指数)从左往右走半圈:
// 0 在左端,100 在右端,50 在正上方。
//
// 画法:一条灰槽(整个半圈),一段从 0 到读数的弧(正文色掺进卡面,比槽深),一根短指针
// 压在弧上。
// 读数没有好坏(一边倒和激辩都只是状态),所以不上涨跌色,也不分红黄绿三段。

import { r1 } from "./scale";

export interface GaugeGeometry {
  cx: number;
  cy: number;
  /** 弧的外半径、内半径。 */
  rOuter: number;
  rInner: number;
  /** 整个半圈的槽、0 到读数那一段的填充(闭合的 path);读数缺省时填充是 null。 */
  track: string;
  fill: string | null;
  /** 指针:从弧里侧一点到外沿(圆心那一块留给读数的大字)。 */
  needle: { x1: number; y1: number; x2: number; y2: number } | null;
  /** 刻度(0、25、50、75、100)的短线。 */
  ticks: { v: number; x1: number; y1: number; x2: number; y2: number }[];
}

/** 读数 → 角度(弧度):0 是 π(左),100 是 0(右)。夹在 0…100。 */
export function gaugeAngle(v: number, lo = 0, hi = 100): number {
  const f = Math.min(1, Math.max(0, (v - lo) / (hi - lo || 1)));
  return Math.PI * (1 - f);
}

/** 圆心 (cx, cy)、半径 r、角度 a 的点(y 往下长,所以正上方是 cy − r)。 */
export function polar(
  cx: number,
  cy: number,
  r: number,
  a: number,
): { x: number; y: number } {
  return { x: r1(cx + r * Math.cos(a)), y: r1(cy - r * Math.sin(a)) };
}

/** 环形的一段(从角度 a0 顺时针到 a1,a0 > a1),闭合 path。 */
export function ringSegment(
  cx: number,
  cy: number,
  rOuter: number,
  rInner: number,
  a0: number,
  a1: number,
): string {
  const p0 = polar(cx, cy, rOuter, a0);
  const p1 = polar(cx, cy, rOuter, a1);
  const q1 = polar(cx, cy, rInner, a1);
  const q0 = polar(cx, cy, rInner, a0);
  const large = a0 - a1 > Math.PI ? 1 : 0;
  return [
    `M${p0.x},${p0.y}`,
    `A${rOuter},${rOuter} 0 ${large} 1 ${p1.x},${p1.y}`,
    `L${q1.x},${q1.y}`,
    `A${rInner},${rInner} 0 ${large} 0 ${q0.x},${q0.y}`,
    "Z",
  ].join(" ");
}

export function gaugeGeometry(
  value: number | null,
  width: number,
  height: number,
  opts: {
    lo?: number;
    hi?: number;
    thickness?: number;
    ticks?: readonly number[];
  } = {},
): GaugeGeometry {
  const lo = opts.lo ?? 0;
  const hi = opts.hi ?? 100;
  // 半圈:宽是高的两倍。外面一圈留 8 像素给刻度短线,圆心下面留 4 像素。
  const rOuter = Math.max(10, Math.min(width / 2 - 8, height - 12));
  const thickness = opts.thickness ?? Math.max(8, Math.round(rOuter * 0.16));
  const rInner = Math.max(2, rOuter - thickness);
  const cx = r1(width / 2);
  const cy = r1(rOuter + 8);
  const track = ringSegment(cx, cy, rOuter, rInner, Math.PI, 0);
  let fill: string | null = null;
  let needle: GaugeGeometry["needle"] = null;
  if (value != null && Number.isFinite(value)) {
    const a = gaugeAngle(value, lo, hi);
    fill = a < Math.PI ? ringSegment(cx, cy, rOuter, rInner, Math.PI, a) : null;
    // 指针只画在弧那一圈附近(从内半径往里一点到外沿),圆心那一块留给读数的大字。
    const tip = polar(cx, cy, rOuter + 1, a);
    const tail = polar(cx, cy, Math.max(4, rInner * 0.72), a);
    needle = { x1: tail.x, y1: tail.y, x2: tip.x, y2: tip.y };
  }
  const ticks = (
    opts.ticks ?? [
      lo,
      lo + (hi - lo) / 4,
      (lo + hi) / 2,
      hi - (hi - lo) / 4,
      hi,
    ]
  ).map((v) => {
    const a = gaugeAngle(v, lo, hi);
    const p = polar(cx, cy, rOuter + 2, a);
    const q = polar(cx, cy, rOuter + 6, a);
    return { v, x1: p.x, y1: p.y, x2: q.x, y2: q.y };
  });
  return { cx, cy, rOuter, rInner, track, fill, needle, ticks };
}
