// 横条一族(Bars.tsx:表格里的金额条、以零为轴的正负条、横条榜、哑铃)的几何(纯函数,有
// 测试)。这几种都画成 HTML 的块、按百分比摆,不量宽度:放在表格单元格和窄卡片里也跟着变。
//
// 规矩:
//   - 金额条从左往右,长度按 value ÷ max;读到了但很小也给一点点长度(minPct),看得出不是空的;
//     没读数(null)不画条,和 0 分开。
//   - 正负条以中线为 0,往右是正、往左是负,两边同一个刻度(maxAbs);是 0 的画一道灰的竖线。
//   - 哑铃:两个读数(比如 Polymarket 和 Kalshi 的价)在同一根轴上各一个点,中间连一段;轴的
//     范围按读数撑开取整,也可以给死(0–100¢)。
//   - 份额条(图表化 V4):0–1 的份额或概率,刻度固定在 0–100%,长短的规矩同金额条。
//   - 两边对比条(V4):两边各占多少(两边持仓、买和卖),两段加起来 100;有一边没读数,或者
//     两边都是 0(判不了,不是一半一半),不画。很小的一边也给一点(minPct)。
//   - 表格里一列的刻度(V4,DataColumn.bar):金额是这一列里最大的那个,正负是绝对值最大的;
//     按表里全部的行算(不只是先画的那一截),换排序不改条的长短。

import { niceDomain, type NiceDomain } from "./scale";

const pct1 = (v: number): number => Math.round(v * 10) / 10;

/** 金额条的长度(0–100 的百分数);没读数是 null,读到 0 是 0。 */
export function amountPct(
  value: number | null | undefined,
  max: number,
  minPct = 1.5,
): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  if (!(value > 0) || !(max > 0)) return 0;
  return pct1(Math.max(minPct, Math.min(100, (value / max) * 100)));
}

export interface SignedBar {
  /** 条从哪(百分数,0 在左沿)开始、多长。 */
  left: number;
  width: number;
  sign: 1 | 0 | -1;
}

/** 以中线为 0 的正负条;没读数是 null。正好是 0 的宽度是 0(组件画一道灰竖线)。 */
export function signedBar(
  value: number | null | undefined,
  maxAbs: number,
  minPct = 1,
): SignedBar | null {
  if (value == null || !Number.isFinite(value)) return null;
  if (value === 0 || !(maxAbs > 0)) return { left: 50, width: 0, sign: 0 };
  const half = Math.max(minPct, Math.min(50, (Math.abs(value) / maxAbs) * 50));
  return value > 0
    ? { left: 50, width: pct1(half), sign: 1 }
    : { left: pct1(50 - half), width: pct1(half), sign: -1 };
}

/** 一列数里绝对值最大的(正负条的刻度);全是 null 或 0 是 0。 */
export function maxAbsOf(
  values: readonly (number | null | undefined)[],
): number {
  let m = 0;
  for (const v of values) {
    if (v != null && Number.isFinite(v)) m = Math.max(m, Math.abs(v));
  }
  return m;
}

export interface DumbbellRow {
  a: number | null;
  b: number | null;
}

export interface DumbbellPlaced {
  /** 两个点的位置(百分数);没读数是 null。 */
  a: number | null;
  b: number | null;
  /** 中间那一段的左端和长度;两个点有一个没读数就是 null。 */
  segLeft: number | null;
  segWidth: number | null;
}

export interface DumbbellLayout {
  domain: NiceDomain;
  ticks: { v: number; pct: number }[];
  rows: DumbbellPlaced[];
}

export function dumbbellLayout(
  rows: readonly DumbbellRow[],
  opts: { min?: number; max?: number; count?: number } = {},
): DumbbellLayout {
  const vals: number[] = [];
  for (const r of rows) {
    if (r.a != null && Number.isFinite(r.a)) vals.push(r.a);
    if (r.b != null && Number.isFinite(r.b)) vals.push(r.b);
  }
  const lo = opts.min ?? (vals.length ? Math.min(...vals) : 0);
  const hi = opts.max ?? (vals.length ? Math.max(...vals) : 1);
  const domain =
    opts.min != null && opts.max != null
      ? { ...niceDomain(lo, hi, opts.count ?? 4), lo, hi }
      : niceDomain(lo, hi, opts.count ?? 4);
  const span = domain.hi - domain.lo || 1;
  const at = (v: number | null): number | null =>
    v == null || !Number.isFinite(v)
      ? null
      : pct1(Math.min(100, Math.max(0, ((v - domain.lo) / span) * 100)));
  return {
    domain,
    ticks: domain.ticks
      .filter((v) => v >= domain.lo && v <= domain.hi)
      .map((v) => ({ v, pct: at(v) as number })),
    rows: rows.map((r) => {
      const a = at(r.a);
      const b = at(r.b);
      return {
        a,
        b,
        segLeft: a != null && b != null ? Math.min(a, b) : null,
        segWidth: a != null && b != null ? pct1(Math.abs(a - b)) : null,
      };
    }),
  };
}

/** 份额条的长度(0–100 的百分数):value 是 0–1 的份额或概率;没读数是 null。 */
export function sharePct(
  value: number | null | undefined,
  minPct = 1.5,
): number | null {
  return amountPct(value, 1, minPct);
}

export interface SplitParts {
  /** 两段的长度(百分数),加起来是 100;是 0 的那一段不画。 */
  a: number;
  b: number;
}

/** 两边对比条:a、b 是两边的读数(不是负数才有意义,负的按 0 算)。 */
export function splitParts(
  a: number | null | undefined,
  b: number | null | undefined,
  minPct = 4,
): SplitParts | null {
  if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b)) {
    return null;
  }
  const x = Math.max(0, a);
  const y = Math.max(0, b);
  if (!(x + y > 0)) return null;
  let pa = (x / (x + y)) * 100;
  if (x > 0 && pa < minPct) pa = minPct;
  if (y > 0 && pa > 100 - minPct) pa = 100 - minPct;
  pa = pct1(pa);
  return { a: pa, b: pct1(100 - pa) };
}

/** 表格里一列的刻度:金额是最大的那个(没有正数是 0),正负是绝对值最大的。 */
export function columnScale(
  kind: "amount" | "signed",
  values: readonly (number | null | undefined)[],
): number {
  if (kind === "signed") return maxAbsOf(values);
  let m = 0;
  for (const v of values) {
    if (v != null && Number.isFinite(v) && v > m) m = v;
  }
  return m;
}

export interface RateBarGeom {
  /** 条的长度(0–100 的百分数)。 */
  width: number;
  /** 须线(区间)从哪到哪;没给区间是 null。 */
  lo: number | null;
  hi: number | null;
  /** 基准那道短竖线在哪;没给是 null。 */
  mark: number | null;
}

/**
 * 比率条(图表化 V28:命中率):读数是 0–1 的比率,刻度固定在 0–100%,条从 0 画起(条长就是
 * 比率,不截轴);须线是区间,短竖线是基准。没读数是 null。超出 0–1 的夹回去。
 */
export function rateBar(r: {
  value: number | null | undefined;
  lo?: number | null;
  hi?: number | null;
  mark?: number | null;
}): RateBarGeom | null {
  if (r.value == null || !Number.isFinite(r.value)) return null;
  const at = (v: number | null | undefined): number | null =>
    v == null || !Number.isFinite(v)
      ? null
      : pct1(Math.max(0, Math.min(1, v)) * 100);
  const lo = at(r.lo);
  const hi = at(r.hi);
  const ci = lo != null && hi != null && hi >= lo;
  return {
    width: at(r.value) ?? 0,
    lo: ci ? lo : null,
    hi: ci ? hi : null,
    mark: at(r.mark),
  };
}

export interface WaterfallStep {
  key: string;
  /** 这一步加多少(total 是那一刻的合计);null 是没有读数,不画也不往下累。 */
  value: number | null;
  /** 合计:从 0 画到 value,之后接着从它往下累。 */
  total?: boolean;
}

export interface WaterfallRow {
  key: string;
  total: boolean;
  /** 没有读数(value 是 null):这一行不画条。 */
  missing: boolean;
  /** 读数单位:这一根从哪到哪(合计从 0 起)。 */
  from: number;
  to: number;
  /** 百分比(0–100):条的左边和宽度。 */
  left: number;
  width: number;
  /** 加了还是减了;合计按它自己的正负。 */
  sign: 1 | 0 | -1;
}

/**
 * 横着的瀑布图(V30 盈亏拆解):每一步从上一步的终点接着画,合计从 0 画起,之后从合计接着累
 * (所以分项读不全、和合计对不上的时候,合计照样是上游给的那个数)。刻度从所有端点和 0 里取最小、
 * 最大;zero 是 0 的位置(百分比)。
 */
export function waterfallRows(steps: readonly WaterfallStep[]): {
  rows: WaterfallRow[];
  zero: number;
} {
  let running = 0;
  const raw = steps.map((s) => {
    const v = s.value != null && Number.isFinite(s.value) ? s.value : null;
    if (v == null) {
      return { s, from: running, to: running, missing: true };
    }
    const from = s.total ? 0 : running;
    const to = s.total ? v : running + v;
    running = to;
    return { s, from, to, missing: false };
  });
  let lo = 0;
  let hi = 0;
  for (const r of raw) {
    if (r.missing) continue;
    lo = Math.min(lo, r.from, r.to);
    hi = Math.max(hi, r.from, r.to);
  }
  if (!(hi > lo)) hi = lo + 1;
  const at = (x: number): number => pct1(((x - lo) / (hi - lo)) * 100);
  const rows = raw.map((r): WaterfallRow => {
    const a = at(Math.min(r.from, r.to));
    const b = at(Math.max(r.from, r.to));
    const d = r.s.total ? r.to : r.to - r.from;
    return {
      key: r.s.key,
      total: !!r.s.total,
      missing: r.missing,
      from: r.from,
      to: r.to,
      left: a,
      width: r.missing ? 0 : pct1(b - a),
      sign: d > 0 ? 1 : d < 0 ? -1 : 0,
    };
  });
  return { rows, zero: at(0) };
}
