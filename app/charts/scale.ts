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
  opts: { pad?: number; extra?: readonly number[] } = {},
): NiceDomain {
  const all = [...values, ...(opts.extra ?? [])].filter((v) =>
    Number.isFinite(v),
  );
  if (all.length === 0) return niceDomain(0, 1, count);
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const padV = (hi - lo) * (opts.pad ?? 0.08);
  const plo = lo >= 0 ? Math.max(0, lo - padV) : lo - padV;
  return niceDomain(plo, hi + padV, count);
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

/** 一格高 h 像素大约分几段:矮的格两段,高的四段。 */
export function tickCountFor(h: number): number {
  return h < 72 ? 2 : h < 150 ? 3 : 4;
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
