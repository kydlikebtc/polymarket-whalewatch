// 图表共用的刻度和几何小工具(纯函数,有测试)。多格时间图(timePanesGeometry.ts)和后面的
// 散点、仪表、哑铃都从这里取刻度,所以「刻度落在整数上、纵轴不从 0 起还是从 0 起」只在一处定。
//
// 刻度的规矩:
//   - 纵轴两端取「整」的数(1、2、2.5、5 乘 10 的幂),刻度落在这些数上,网格线也画在这里。
//   - 全是非负的读数,下端不会被留白推到 0 以下(成交额、未平仓量不会是负的)。
//   - 正负对称的轴(净买入、净变化)两头是同一个整数,零在正中。

const r1 = (n: number): number => Math.round(n * 10) / 10;
export { r1 };

/** 只读到一部分的段(数是下限):柱子、蜡烛、堆叠柱画这么浅。各张图共用这一个数。 */
export const PARTIAL_OPACITY = 0.45;

/** 去掉浮点尾巴(0.1 + 0.2 这类),刻度要能原样拿去比较和格式化。 */
export function clean(v: number): number {
  return Number(v.toPrecision(12));
}

/** 把 span 分成大约 count 段,每段取 1、2、2.5、5 乘 10 的幂里最近的那个不小于它的数。 */
export function niceStep(span: number, count: number): number {
  if (!(span > 0) || !Number.isFinite(span)) return 1;
  const raw = span / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const f = raw / mag;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return clean(nice * mag);
}

export interface NiceDomain {
  lo: number;
  hi: number;
  step: number;
  /** 从 lo 到 hi(含两端)每隔 step 一个刻度。 */
  ticks: number[];
}

/** 比 step 大一档的整数步长(1 → 2 → 2.5 → 5 → 10 乘 10 的幂)。 */
export function nextNiceStep(step: number): number {
  const mag = 10 ** Math.floor(Math.log10(step) + 1e-9);
  const f = Math.round((step / mag) * 100) / 100;
  const next = f < 2 ? 2 : f < 2.5 ? 2.5 : f < 5 ? 5 : 10;
  return clean(next * mag);
}

/**
 * [lo, hi] 往外扩到整数刻度上,最多 count 段(两头往外取整可能多出一两段,那就换大一档的
 * 步长:矮的格里刻度挤在一起读不清)。lo 等于 hi 时(只有一个读数,或者全是同一个数)上下
 * 各撑开一点,不让刻度挤成一条。
 */
export function niceDomain(lo: number, hi: number, count: number): NiceDomain {
  let a = lo;
  let b = hi;
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    a = 0;
    b = 1;
  }
  if (b < a) [a, b] = [b, a];
  if (b === a) {
    const pad = a === 0 ? 1 : Math.abs(a) * 0.05;
    // 0 起步的(只有一个 0 读数)不往负的那边撑。
    a = a >= 0 && a - pad < 0 ? 0 : a - pad;
    b += pad;
  }
  const n = Math.max(1, count);
  let step = niceStep(b - a, n);
  let nlo = clean(Math.floor(clean(a / step)) * step);
  let nhi = clean(Math.ceil(clean(b / step)) * step);
  for (
    let guard = 0;
    guard < 8 && Math.round((nhi - nlo) / step) > n;
    guard++
  ) {
    step = nextNiceStep(step);
    nlo = clean(Math.floor(clean(a / step)) * step);
    nhi = clean(Math.ceil(clean(b / step)) * step);
  }
  const ticks: number[] = [];
  for (let k = 0; ; k++) {
    const v = clean(nlo + k * step);
    if (v > nhi + step / 2) break;
    ticks.push(v);
    if (ticks.length > 50) break;
  }
  return { lo: nlo, hi: nhi, step, ticks };
}

/**
 * 一条线、一组蜡烛的纵轴:按读数的最低、最高各留 pad(默认 8%),再扩到整数刻度。读数全是
 * 非负的,下端不低于 0。extra 是一定要框进来的数(参考线,比如 50¢、100%)。
 */
export function paddedDomain(
  values: readonly number[],
  count: number,
  opts: { pad?: number; extra?: readonly number[]; max?: number } = {},
): NiceDomain {
  const all = [...values, ...(opts.extra ?? [])].filter((v) =>
    Number.isFinite(v),
  );
  if (all.length === 0) return niceDomain(0, 1, count);
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const padV = (hi - lo) * (opts.pad ?? 0.08);
  const plo = lo >= 0 ? Math.max(0, lo - padV) : lo - padV;
  // max:留白不越过这个数(价格不过 100¢);读数本身越过了照撑。
  const phi =
    opts.max != null && hi <= opts.max
      ? Math.min(opts.max, hi + padV)
      : hi + padV;
  return niceDomain(plo, phi, count);
}

/** 从 0 起的纵轴(柱子、堆叠):上端扩到整数刻度。全是 0 或没有读数时是 0…1。 */
export function zeroDomain(max: number, count: number): NiceDomain {
  return niceDomain(0, max > 0 && Number.isFinite(max) ? max : 1, count);
}

/** 正负对称的纵轴:两头是同一个整数,刻度只写两头和 0。 */
export function symmetricDomain(maxAbs: number): NiceDomain {
  const m = zeroDomain(maxAbs, 2).hi;
  return { lo: -m, hi: m, step: m, ticks: [-m, 0, m] };
}

/**
 * 不取整的纵轴,给不写刻度的小走势用:让读数占满整格高(ticks 是空的)。
 *   - "padded":最低到最高上下各留 pad;全是非负数时下端不低于 0;全是同一个数时上下撑 5%
 *     (是 0 就撑到 1)。
 *   - "zero":0 到最高(柱子)。
 *   - "symmetric":负的最大绝对值到正的最大绝对值(正负柱)。
 * 没有读数(柱子、正负柱是全为 0)时是 0…1 或 −1…1。
 */
export function tightDomain(
  values: readonly number[],
  shape: "padded" | "zero" | "symmetric",
  pad = 0.1,
): NiceDomain {
  const make = (lo: number, hi: number): NiceDomain => ({
    lo,
    hi,
    step: hi - lo,
    ticks: [],
  });
  let lo = Infinity;
  let hi = -Infinity;
  let maxAbs = 0;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
    maxAbs = Math.max(maxAbs, Math.abs(v));
  }
  if (shape === "zero") return make(0, hi > 0 ? hi : 1);
  if (shape === "symmetric")
    return maxAbs > 0 ? make(-maxAbs, maxAbs) : make(-1, 1);
  if (lo > hi) return make(0, 1);
  const p = hi > lo ? (hi - lo) * pad : lo === 0 ? 1 : Math.abs(lo) * 0.05;
  return make(lo >= 0 ? Math.max(0, lo - p) : lo - p, hi + p);
}

/** 一格高 h 像素大约分几段:矮的格两段,高的四段。 */
export function tickCountFor(h: number): number {
  return h < 72 ? 2 : h < 150 ? 3 : 4;
}

/** 时间轴(秒)的步长,从一分钟到一周。 */
const TIME_STEPS = [
  60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400, 172800,
  604800,
];

/**
 * 时间轴(秒)的刻度:取第一个让刻度不超过 count + 1 个的整步长(1、2、5、10、15、30 分钟,
 * 1、2、3、6、12 小时,1、2、7 天),刻度落在步长的整数倍上(UTC 的整点、整天)。范围不往外
 * 取整,所以数的是落在范围里的刻度,不是段数。
 */
export function timeTicks(lo: number, hi: number, count: number): number[] {
  if (!(hi > lo) || !Number.isFinite(lo) || !Number.isFinite(hi)) return [];
  const most = Math.max(1, count) + 1;
  const inRange = (s: number) => Math.floor(hi / s) - Math.ceil(lo / s) + 1;
  let step = TIME_STEPS.find((s) => inRange(s) <= most);
  if (step == null) {
    const week = TIME_STEPS[TIME_STEPS.length - 1];
    step = week * Math.ceil((hi - lo) / (week * Math.max(1, count)));
  }
  const out: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) out.push(t);
  return out;
}

/** 线性比例尺:d0…d1 映到 r0…r1(屏幕上 y 往下长,所以纵轴传 bottom, top)。 */
export function linear(
  d0: number,
  d1: number,
  r0: number,
  r1: number,
): (v: number) => number {
  const span = d1 - d0 || 1;
  return (v) => r0 + ((v - d0) / span) * (r1 - r0);
}

/**
 * 估一段字在 SVG 里有多宽(像素)。给右端直接标名、左边刻度栏留宽度用,不求精确:汉字和
 * 全角按一个字号宽,大写和数字 0.62,其余 0.55,空格 0.3。
 */
export function textWidth(s: string, fontSize: number): number {
  let w = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (
      (c >= 0x2e80 && c <= 0x9fff) ||
      (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0xff00 && c <= 0xffef) ||
      (c >= 0x3000 && c <= 0x303f)
    )
      w += 1;
    else if (ch === " ") w += 0.3;
    else if (/[A-Z0-9$%¢+−\-]/.test(ch)) w += 0.62;
    else w += 0.55;
  }
  return w * fontSize;
}

export interface TickLabelPos {
  x: number;
  anchor: "start" | "middle" | "end";
  /** 挤在一起藏起来的是 false(网格线照画)。 */
  show: boolean;
}

/**
 * 横轴刻度字的位置:贴着两头的往里收(不出图;最右那个刻度常常就在图边上);挤在一起的藏掉
 * 一些:先放 prefer(零),再从左往右放,和已经放下的字挨得比 gap 像素近就不写。
 */
export function placeTickLabels(
  xs: readonly number[],
  widths: readonly number[],
  width: number,
  gap = 6,
  prefer = -1,
): TickLabelPos[] {
  const pos = xs.map((x, i) => {
    const w = widths[i] ?? 0;
    if (x + w / 2 > width - 1)
      return {
        x: width - 1,
        anchor: "end" as const,
        lo: width - 1 - w,
        hi: width - 1,
      };
    if (x - w / 2 < 1)
      return { x: 1, anchor: "start" as const, lo: 1, hi: 1 + w };
    return { x, anchor: "middle" as const, lo: x - w / 2, hi: x + w / 2 };
  });
  const order = xs.map((_, i) => i);
  if (prefer >= 0 && prefer < xs.length) {
    order.splice(prefer, 1);
    order.unshift(prefer);
  }
  const placed: { lo: number; hi: number }[] = [];
  const show = xs.map(() => false);
  for (const i of order) {
    const p = pos[i];
    if (placed.some((q) => p.lo < q.hi + gap && p.hi > q.lo - gap)) continue;
    placed.push(p);
    show[i] = true;
  }
  return pos.map((p, i) => ({ x: r1(p.x), anchor: p.anchor, show: show[i] }));
}

/**
 * 一列字(右端直接标的名字)按 y 排开,两行之间至少 gap 像素,整列夹在 [top, bottom] 里。
 * 返回和输入同顺序的 y。先按想放的位置排序、往下推开,出了底再整体往上挪。
 */
export function spreadLabels(
  ys: readonly number[],
  gap: number,
  top: number,
  bottom: number,
): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  const out = order.map((o) => Math.min(Math.max(o.y, top), bottom));
  for (let k = 1; k < out.length; k++) {
    if (out[k] - out[k - 1] < gap) out[k] = out[k - 1] + gap;
  }
  const over = out.length > 0 ? out[out.length - 1] - bottom : 0;
  if (over > 0) {
    for (let k = out.length - 1; k >= 0; k--) {
      const limit = k === out.length - 1 ? bottom : out[k + 1] - gap;
      out[k] = Math.min(out[k], limit);
    }
  }
  const res = new Array<number>(ys.length);
  order.forEach((o, k) => {
    res[o.i] = r1(Math.max(out[k], top));
  });
  return res;
}

/**
 * 提示框(以 left 为中线,最宽 maxW)的位置:夹在整张图里,不是只夹在画数据的那一格里。手机上
 * 那一格比提示框还窄,夹在格里会让提示框从卡片右边出去、被裁掉。
 */
export function tipLeft(x: number, width: number, maxW = 240): number {
  const half = Math.min(maxW / 2, width / 2);
  return Math.min(Math.max(x, half), width - half);
}
