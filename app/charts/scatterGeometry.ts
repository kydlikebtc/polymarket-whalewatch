// 散点和气泡图(ScatterChart.tsx)的几何(纯函数,有测试)。组件只负责画和管悬停。
//
// 两根轴各自可以是线性、对数(log10,只画正数)、对称对数(symlog:零附近是线性的,往外按
// 对数收,正负两边都能放;钱包盈亏从 −$1M 到 +$4M 都要看得清)或时间(秒,线性,刻度落在
// 整点、整刻钟上)。轴的范围按读数撑开再留一点边,也可以由页面给死(胜率 30%–90%、价格
// 0–100¢、大单的「最近 3 小时」)。须线出了范围的那头截在图边上。
//
// 气泡的面积和它的数成正比(半径按平方根),最小 rMin 像素(没给数的点也画这么大),最大
// rMax:缺省是这一批里最大的那个画 rMax,给了 sizeRef 就是固定刻度。大的先画、小的后画,
// 小泡泡不会被盖住;每个泡泡描一圈卡面色的细边,叠在一起时分得开。
// 悬停找离指针最近的那个点(算上半径),太远就不选;方向键按横坐标从左到右一个个走。

import {
  niceDomain,
  r1,
  textWidth,
  tickCountFor,
  timeTicks,
  type NiceDomain,
} from "./scale";

export type AxisKind = "linear" | "log" | "symlog" | "time";

export interface AxisSpec {
  kind?: AxisKind;
  /** 给了就用这个范围(读数单位),不按读数撑。 */
  min?: number;
  max?: number;
  /** 给了就用这几个刻度(读数单位);不给按轴的种类算。 */
  ticks?: readonly number[];
  /** symlog 零附近线性那一段的宽度(读数单位),缺省 1。 */
  c?: number;
}

export interface ScatterPoint {
  x: number;
  y: number;
  /** 面积按它;不给就画最小的点。 */
  size?: number;
  /** 填充(令牌);缺省是正文色。 */
  color?: string;
  /** 描边(令牌):争议阶段的琥珀圈、选中的钱包。 */
  ring?: string;
  /** 点旁边直接写的名字。 */
  label?: string;
  labelSide?: "l" | "r" | "t" | "b";
  /** 竖着的须线(区间的两头,读数单位)。 */
  yLo?: number;
  yHi?: number;
}

export interface ScatterLayout {
  width: number;
  height: number;
  padL: number;
  padR: number;
  padT: number;
  padB: number;
  rMin: number;
  rMax: number;
  /**
   * 画成 rMax 的那个数(固定刻度):给了就按它,更大的也画 rMax;不给按这一批里最大的那个。
   * 换一批点泡泡大小不跟着变的图(大单气泡带)给它。
   */
  sizeRef?: number;
}

export interface PlacedPoint {
  /** 在输入里的下标。 */
  i: number;
  cx: number;
  cy: number;
  r: number;
  color: string;
  ring?: string;
  label?: string;
  labelSide: "l" | "r" | "t" | "b";
  /** 须线的上下两头(像素);没有是 null。 */
  wTop: number | null;
  wBottom: number | null;
}

export interface ScatterGeometry {
  x0: number;
  x1: number;
  /** 画数据那一块的上沿和下沿。 */
  top: number;
  bottom: number;
  xTicks: { v: number; x: number }[];
  yTicks: { v: number; y: number }[];
  /** 零线(轴跨过 0 才有)。 */
  zeroX: number | null;
  zeroY: number | null;
  /** 画的顺序:大的在前。轴上画不了的点(对数轴上的 0 和负数)不在里面。 */
  points: PlacedPoint[];
  /** 方向键的顺序:按横坐标从左到右,值是 points 里的位置。 */
  order: number[];
  xOf: (v: number) => number;
  yOf: (v: number) => number;
  /** 两根轴最后用的范围(读数单位;对角参考线、色带用)。 */
  xLo: number;
  xHi: number;
  yLo: number;
  yHi: number;
}

/** 读数 → 轴上的「变换后的数」(线性就是自己)。对数轴上不是正数的是 NaN。 */
export function transform(kind: AxisKind, c = 1): (v: number) => number {
  if (kind === "log") return (v) => (v > 0 ? Math.log10(v) : Number.NaN);
  if (kind === "symlog") {
    const k = c > 0 ? c : 1;
    return (v) => Math.sign(v) * Math.log10(1 + Math.abs(v) / k);
  }
  return (v) => v;
}

/** 对数轴的刻度:跨三个数量级以上只写 10 的幂,窄的再补 2 和 5。 */
export function logTicks(lo: number, hi: number): number[] {
  if (!(lo > 0) || !(hi > 0)) return [];
  const a = Math.floor(Math.log10(lo) + 1e-9);
  const b = Math.ceil(Math.log10(hi) - 1e-9);
  const out: number[] = [];
  const mults = b - a >= 3 ? [1] : [1, 2, 5];
  for (let e = a; e <= b; e++) {
    for (const m of mults) {
      const v = Number((m * 10 ** e).toPrecision(12));
      if (v >= lo * (1 - 1e-9) && v <= hi * (1 + 1e-9)) out.push(v);
    }
  }
  return out;
}

/** 对称对数轴的刻度:0 和两边每个数量级一个(从 c 起)。 */
export function symlogTicks(lo: number, hi: number, c = 1): number[] {
  const k = c > 0 ? c : 1;
  const out: number[] = [];
  const start = Math.floor(Math.log10(k) + 1e-9);
  if (lo < 0) {
    const top = Math.ceil(Math.log10(-lo) - 1e-9);
    for (let e = top; e >= start; e--) {
      const v = -Number((10 ** e).toPrecision(12));
      if (v >= lo * (1 + 1e-9)) out.push(v);
    }
  }
  if (lo <= 0 && hi >= 0) out.push(0);
  if (hi > 0) {
    const top = Math.ceil(Math.log10(hi) - 1e-9);
    for (let e = start; e <= top; e++) {
      const v = Number((10 ** e).toPrecision(12));
      if (v <= hi * (1 + 1e-9)) out.push(v);
    }
  }
  return out;
}

interface AxisScale {
  /** 读数 → 像素。 */
  of: (v: number) => number;
  ticks: number[];
  ok: (v: number) => boolean;
  lo: number;
  hi: number;
}

function axisScale(
  spec: AxisSpec,
  values: readonly number[],
  p0: number,
  p1: number,
  count: number,
): AxisScale {
  const kind = spec.kind ?? "linear";
  const tf = transform(kind, spec.c);
  const ok = (v: number) => Number.isFinite(v) && Number.isFinite(tf(v));
  const vals = values.filter(ok);
  let lo =
    spec.min ?? (vals.length ? Math.min(...vals) : kind === "log" ? 1 : 0);
  let hi =
    spec.max ?? (vals.length ? Math.max(...vals) : kind === "log" ? 10 : 1);
  if (!(hi > lo)) {
    if (kind === "log") {
      lo /= 2;
      hi *= 2;
    } else {
      const pad = kind === "time" ? 1800 : lo === 0 ? 1 : Math.abs(lo) * 0.1;
      lo -= pad;
      hi += pad;
    }
  }
  let ticks: number[];
  if (kind === "time") {
    // 时间轴不往外取整:范围就是读数(或给的「最近几小时」),刻度落在整点上。
    ticks = spec.ticks ? [...spec.ticks] : timeTicks(lo, hi, count);
  } else if (kind === "linear") {
    const given = spec.min != null && spec.max != null;
    const d: NiceDomain = niceDomain(lo, hi, count);
    if (!given) {
      lo = d.lo;
      hi = d.hi;
    }
    ticks = spec.ticks
      ? [...spec.ticks]
      : d.ticks.filter((t) => t >= lo && t <= hi);
  } else if (kind === "log") {
    if (spec.min == null) lo = 10 ** Math.floor(Math.log10(lo) + 1e-9);
    if (spec.max == null) hi = 10 ** Math.ceil(Math.log10(hi) - 1e-9);
    ticks = spec.ticks ? [...spec.ticks] : logTicks(lo, hi);
  } else {
    // symlog:两头各留一点,刻度落在数量级上。
    const tlo = tf(lo);
    const thi = tf(hi);
    const padT = (thi - tlo) * 0.04;
    if (spec.min == null) lo = inverseSymlog(tlo - padT, spec.c);
    if (spec.max == null) hi = inverseSymlog(thi + padT, spec.c);
    ticks = spec.ticks ? [...spec.ticks] : symlogTicks(lo, hi, spec.c);
  }
  const t0 = tf(lo);
  const t1 = tf(hi);
  const span = t1 - t0 || 1;
  const of = (v: number) => p0 + ((tf(v) - t0) / span) * (p1 - p0);
  return { of, ticks: ticks.filter(ok), ok, lo, hi };
}

function inverseSymlog(t: number, c = 1): number {
  const k = c > 0 ? c : 1;
  return Math.sign(t) * k * (10 ** Math.abs(t) - 1);
}

/** 气泡的半径:面积和数成正比,夹在 [rMin, rMax] 里。 */
export function bubbleRadius(
  size: number | undefined,
  sizeMax: number,
  rMin: number,
  rMax: number,
): number {
  if (size == null || !(size > 0) || !(sizeMax > 0)) return rMin;
  return Math.min(rMax, Math.max(rMin, rMax * Math.sqrt(size / sizeMax)));
}

export function scatterGeometry(
  points: readonly ScatterPoint[],
  xs: AxisSpec,
  ys: AxisSpec,
  L: ScatterLayout,
): ScatterGeometry {
  const x0 = L.padL;
  const x1 = Math.max(x0 + 1, L.width - L.padR);
  const top = L.padT;
  const bottom = Math.max(top + 1, L.height - L.padB);
  const xScale = axisScale(
    xs,
    points.map((p) => p.x),
    x0,
    x1,
    Math.max(2, Math.round((x1 - x0) / 110)),
  );
  const yVals: number[] = [];
  for (const p of points) {
    yVals.push(p.y);
    if (p.yLo != null) yVals.push(p.yLo);
    if (p.yHi != null) yVals.push(p.yHi);
  }
  const yScale = axisScale(ys, yVals, bottom, top, tickCountFor(bottom - top));
  let sizeMax = L.sizeRef != null && L.sizeRef > 0 ? L.sizeRef : 0;
  if (sizeMax === 0)
    for (const p of points)
      if (p.size != null && p.size > sizeMax) sizeMax = p.size;

  const clampY = (py: number) => r1(Math.min(bottom, Math.max(top, py)));
  const placed: PlacedPoint[] = [];
  points.forEach((p, i) => {
    if (!xScale.ok(p.x) || !yScale.ok(p.y)) return;
    placed.push({
      i,
      cx: r1(xScale.of(p.x)),
      cy: r1(yScale.of(p.y)),
      r: r1(bubbleRadius(p.size, sizeMax, L.rMin, L.rMax)),
      color: p.color ?? "var(--ww-text)",
      ring: p.ring,
      label: p.label,
      labelSide: p.labelSide ?? "r",
      wTop: p.yHi != null && yScale.ok(p.yHi) ? clampY(yScale.of(p.yHi)) : null,
      wBottom:
        p.yLo != null && yScale.ok(p.yLo) ? clampY(yScale.of(p.yLo)) : null,
    });
  });
  // 大的先画;一样大按原来的顺序。
  placed.sort((a, b) => b.r - a.r || a.i - b.i);
  const order = placed
    .map((p, k) => ({ k, x: p.cx, i: p.i }))
    .sort((a, b) => a.x - b.x || a.i - b.i)
    .map((o) => o.k);

  const spans = (s: AxisScale, v: number, a: number, b: number) => {
    const px = s.of(v);
    return s.ok(v) && px >= Math.min(a, b) - 0.5 && px <= Math.max(a, b) + 0.5;
  };
  return {
    x0,
    x1,
    top,
    bottom,
    xTicks: xScale.ticks.map((v) => ({ v, x: r1(xScale.of(v)) })),
    yTicks: yScale.ticks.map((v) => ({ v, y: r1(yScale.of(v)) })),
    zeroX:
      (xs.kind ?? "linear") !== "log" && spans(xScale, 0, x0, x1)
        ? r1(xScale.of(0))
        : null,
    zeroY:
      (ys.kind ?? "linear") !== "log" && spans(yScale, 0, top, bottom)
        ? r1(yScale.of(0))
        : null,
    points: placed,
    order,
    xOf: xScale.of,
    yOf: yScale.of,
    xLo: xScale.lo,
    xHi: xScale.hi,
    yLo: yScale.lo,
    yHi: yScale.hi,
  };
}

/**
 * 离 (px, py) 最近的点在 points 里的位置:按到泡泡边的距离算,超过 hitPad 像素就不算选中
 * (返回 −1)。
 */
export function nearestPoint(
  points: readonly PlacedPoint[],
  px: number,
  py: number,
  hitPad: number,
): number {
  let best = -1;
  let bestD = Infinity;
  points.forEach((p, k) => {
    const d = Math.max(0, Math.hypot(p.cx - px, p.cy - py) - p.r);
    // 一样近(都在泡泡里)取小的那个:小泡泡画在上面。
    if (d < bestD || (d === bestD && best >= 0 && p.r < points[best].r)) {
      best = k;
      bestD = d;
    }
  });
  return bestD <= hitPad ? best : -1;
}

/** 一段字在图上放在哪(x、y、对齐)和它大约占的那一块(给别的字让路用)。 */
export interface TextBox {
  text: string;
  x: number;
  y: number;
  anchor: "start" | "middle" | "end";
  l: number;
  r: number;
  t: number;
  b: number;
}

function textBox(
  text: string,
  x: number,
  y: number,
  anchor: TextBox["anchor"],
  font: number,
): TextBox {
  const w = textWidth(text, font);
  const l = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2;
  return {
    text,
    x: r1(x),
    y: r1(y),
    anchor,
    l: r1(l),
    r: r1(l + w),
    t: r1(y - font),
    b: r1(y + 3),
  };
}

function overlaps(a: TextBox, b: TextBox, pad: number): boolean {
  return (
    a.l < b.r + pad && a.r > b.l - pad && a.t < b.b + pad && a.b > b.t - pad
  );
}

/** 点旁边直接标的名字:放在 labelSide 那一边,离泡泡边 4 像素。 */
export function pointLabelBox(p: PlacedPoint, font: number): TextBox | null {
  if (!p.label) return null;
  const gap = p.r + 4;
  if (p.labelSide === "l")
    return textBox(p.label, p.cx - gap, p.cy + 4, "end", font);
  if (p.labelSide === "t")
    return textBox(p.label, p.cx, p.cy - gap, "middle", font);
  if (p.labelSide === "b")
    return textBox(p.label, p.cx, p.cy + gap + font - 2, "middle", font);
  return textBox(p.label, p.cx + gap, p.cy + 4, "start", font);
}

/**
 * 全部点的名字,按给点的顺序(先给的要紧)放:和先放下的名字压在一起、或者出了 [left, right]
 * (图的左边是纵轴刻度那一栏的右沿)就换到另一边(左右互换、上下互换),还不行就不写。读数都在
 * 提示框里,名字只是帮着认几个点。
 */
export function pointLabels(
  points: readonly PlacedPoint[],
  font: number,
  left: number = Number.NEGATIVE_INFINITY,
  right: number = Number.POSITIVE_INFINITY,
): TextBox[] {
  const flip = { l: "r", r: "l", t: "b", b: "t" } as const;
  const out: TextBox[] = [];
  const free = (b: TextBox) =>
    b.l >= left && b.r <= right && !out.some((o) => overlaps(o, b, 2));
  for (const p of [...points].sort((a, b) => a.i - b.i)) {
    const first = pointLabelBox(p, font);
    if (!first) continue;
    if (free(first)) {
      out.push(first);
      continue;
    }
    const other = pointLabelBox({ ...p, labelSide: flip[p.labelSide] }, font);
    if (other && free(other)) out.push(other);
  }
  return out;
}

/**
 * 四个角上写的象限读法。右下角写着横轴名时(xTitle),右下那个往上让一行。和点的名字、横轴名、
 * 先放下的角压在一起的那个角不写(窄屏上左右两个角会碰头):点的名字说的是哪一个,比角上的
 * 读法要紧。
 */
export function quadLabels(
  g: { x0: number; x1: number; top: number; bottom: number },
  quads: { tl?: string; tr?: string; bl?: string; br?: string },
  font: number,
  xTitle: string | null,
  avoid: readonly TextBox[],
): TextBox[] {
  const pad = 8;
  const out: TextBox[] = [];
  // 横轴名的位置和 ScatterChart 画它的地方一样:右下角,线上面。它和别的角只要不碰上就行
  // (右下角就在它上面一行),点的名字要多留一点。
  const near: TextBox[] = xTitle
    ? [textBox(xTitle, g.x1 - 8, g.bottom - 6, "end", font)]
    : [];
  const add = (
    s: string | undefined,
    x: number,
    y: number,
    a: TextBox["anchor"],
  ) => {
    if (!s) return;
    const b = textBox(s, x, y, a, font);
    if (avoid.some((o) => overlaps(b, o, 8))) return;
    if (near.some((o) => overlaps(b, o, 2))) return;
    out.push(b);
    near.push(b);
  };
  add(quads.tl, g.x0 + pad, g.top + font + pad, "start");
  add(quads.tr, g.x1 - pad, g.top + font + pad, "end");
  add(quads.bl, g.x0 + pad, g.bottom - pad, "start");
  add(quads.br, g.x1 - pad, g.bottom - pad - (xTitle ? font + 4 : 0), "end");
  return out;
}
