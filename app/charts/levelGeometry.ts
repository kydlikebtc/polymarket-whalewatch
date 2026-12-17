// 「水位线 + 净变化柱」那种图的几何(纯函数,有测试)。组件 LevelChart.tsx 只负责画。
//
// 上下两格共用一条时间轴,各自一根纵轴(不是双轴:两格各管各的数,不叠在一起):
//   - 上格是水位(某个量随时间的读数),一条线。纵轴按这一段里的最低、最高读数各留 8%,
//     不从 0 起:几个百分点的进出要看得出来,刻度写着实数。没读数的地方线断开;前后都是
//     缺口的落单点画成小圆点。
//   - 下格是每一段(一小时、一天)的净变化,以 0 为轴的正负柱,对称刻度。没有净变化
//     (缺一头)的段不画柱。

export interface LevelPoint {
  t: number;
  v: number;
}

export interface LevelPeriod {
  t0: number;
  t1: number;
  change: number | null;
}

export interface LevelLayout {
  width: number;
  /** 上格、下格的高度和两格之间的空隙。 */
  lineH: number;
  barH: number;
  gap: number;
  padL: number;
  padR: number;
  padT: number;
  /** 底下写日子那一行的高度。 */
  axisH: number;
  /** 上沿留白不超过这个读数（价格不画到 $1 以上）；线本身超过它时不管。 */
  maxValue?: number;
}

export interface LevelBar {
  i: number;
  x: number;
  y: number;
  w: number;
  h: number;
  sign: 1 | 0 | -1;
}

export interface LevelGeometry {
  width: number;
  height: number;
  x0: number;
  x1: number;
  /** 上格的上下沿和纵轴的两端读数。 */
  lineTop: number;
  lineBottom: number;
  lo: number;
  hi: number;
  /** 每一段连续的点一条折线(SVG path 的 d)。 */
  paths: string[];
  /** 落单的点。 */
  dots: { x: number; y: number }[];
  /** 下格的上下沿、零线和对称刻度的那个数。 */
  barTop: number;
  barBottom: number;
  barMid: number;
  barMax: number;
  bars: LevelBar[];
}

const r1 = (n: number): number => Math.round(n * 10) / 10;

/** 时刻 → 横坐标。 */
export function xScale(
  from: number,
  to: number,
  x0: number,
  x1: number,
): (t: number) => number {
  const span = Math.max(1, to - from);
  return (t) => x0 + ((t - from) / span) * (x1 - x0);
}

export function levelGeometry(
  from: number,
  to: number,
  line: readonly (LevelPoint | null)[],
  periods: readonly LevelPeriod[],
  L: LevelLayout,
): LevelGeometry {
  const x0 = L.padL;
  const x1 = Math.max(x0 + 1, L.width - L.padR);
  const x = xScale(from, to, x0, x1);
  const lineTop = L.padT;
  const lineBottom = L.padT + L.lineH;

  const vals = line.filter((p): p is LevelPoint => p != null).map((p) => p.v);
  let lo = vals.length > 0 ? Math.min(...vals) : 0;
  let hi = vals.length > 0 ? Math.max(...vals) : 1;
  if (!(hi > lo)) {
    const pad = Math.max(1, Math.abs(hi) * 0.01);
    lo -= pad;
    hi += pad;
  }
  const padV = (hi - lo) * 0.08;
  // 读数都不为负时下沿不低于 0（未平仓量、价格）；会为负的线（指数的鲸鱼净流入）照常往下留白。
  lo = lo >= 0 ? Math.max(0, lo - padV) : lo - padV;
  hi =
    L.maxValue != null && hi <= L.maxValue
      ? Math.min(L.maxValue, hi + padV)
      : hi + padV;
  const y = (v: number) => lineBottom - ((v - lo) / (hi - lo)) * L.lineH;

  const paths: string[] = [];
  const dots: { x: number; y: number }[] = [];
  let run: LevelPoint[] = [];
  const flush = () => {
    if (run.length === 1) dots.push({ x: r1(x(run[0].t)), y: r1(y(run[0].v)) });
    else if (run.length > 1) {
      paths.push(
        run
          .map((p, i) => `${i === 0 ? "M" : "L"}${r1(x(p.t))},${r1(y(p.v))}`)
          .join(" "),
      );
    }
    run = [];
  };
  for (const p of line) {
    if (p == null) flush();
    else run.push(p);
  }
  flush();

  const barTop = lineBottom + L.gap;
  const barBottom = barTop + L.barH;
  const barMid = (barTop + barBottom) / 2;
  let barMax = 0;
  for (const p of periods) {
    if (p.change != null) barMax = Math.max(barMax, Math.abs(p.change));
  }
  if (!(barMax > 0)) barMax = 1;
  const bars: LevelBar[] = [];
  periods.forEach((p, i) => {
    if (p.change == null) return;
    const left = x(Math.max(p.t0, from));
    const right = x(Math.min(p.t1, to));
    const w = Math.max(2, Math.min(14, (right - left) * 0.6));
    const cx = (left + right) / 2;
    const h = Math.max(1.5, (Math.abs(p.change) / barMax) * (L.barH / 2));
    const sign = p.change > 0 ? 1 : p.change < 0 ? -1 : 0;
    bars.push({
      i,
      x: r1(cx - w / 2),
      y: r1(sign >= 0 ? barMid - h : barMid),
      w: r1(w),
      h: r1(h),
      sign,
    });
  });

  return {
    width: L.width,
    height: barBottom + L.axisH,
    x0,
    x1,
    lineTop,
    lineBottom,
    lo,
    hi,
    paths,
    dots,
    barTop,
    barBottom,
    barMid,
    barMax,
    bars,
  };
}

/**
 * 横轴写字的段:每隔 every 段写一个,从最后一段往前数(最近的那一段一定有字)。every
 * 取 steps 里第一个让两个字之间不少于 minGap 像素的。
 */
export function tickEvery(
  count: number,
  plotWidth: number,
  minGap: number,
  steps: readonly number[],
): number {
  if (count <= 0) return 1;
  const per = plotWidth / count;
  for (const s of steps) if (s * per >= minGap) return s;
  return Math.max(steps[steps.length - 1] ?? 1, Math.ceil(minGap / per));
}

/** 横坐标落在哪一段里;不在任何一段里是 −1。 */
export function periodAt(
  periods: readonly { t0: number; t1: number }[],
  t: number,
): number {
  for (let i = 0; i < periods.length; i++) {
    if (t >= periods[i].t0 && t < periods[i].t1) return i;
  }
  return -1;
}
