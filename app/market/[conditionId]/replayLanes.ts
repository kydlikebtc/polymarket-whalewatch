// 市场卡 01 复盘图和它下面三条叠层窄带(第二轮 U10)共用的坐标与纯函数。价格图和
// 窄带各是一张 SVG,宽度都按 100% 缩放,横向的几何(总宽、左右留白、刻度)必须是
// 同一份,同一时刻才落在同一条竖线上。

import type {
  HoldingPoint,
  OiPoint,
  ReplayOverlay,
} from "../../../lib/replayOverlay";

/** 复盘图的 viewBox 宽度与左右留白(价格图和窄带共用)。 */
export const REPLAY_W = 720;
export const REPLAY_PAD_L = 42;
export const REPLAY_PAD_R = 10;
const PLOT_W = REPLAY_W - REPLAY_PAD_L - REPLAY_PAD_R;

/** 时刻 → 横坐标(不夹;伸出框的部分由调用方剪掉或夹住)。 */
export function plotX(ts: number, t0: number, t1: number): number {
  return REPLAY_PAD_L + ((ts - t0) / Math.max(1, t1 - t0)) * PLOT_W;
}

/**
 * 指针在 SVG 上的位置(占渲染宽度的比例,0–1)→ 时刻,夹到 [t0, t1]。SVG 按 100%
 * 缩放,所以先换回 viewBox 坐标再减去左留白。
 */
export function tsAtFraction(frac: number, t0: number, t1: number): number {
  const f = (frac * REPLAY_W - REPLAY_PAD_L) / PLOT_W;
  const c = Math.min(1, Math.max(0, Number.isFinite(f) ? f : 0));
  return t0 + c * (t1 - t0);
}

/**
 * 指针离开图:鼠标移出就收起竖线;手指点按抬起时浏览器也会发一次离开,那时留着,
 * 点一下就能停在那一刻看读数(再点别处挪过去)。
 */
export function leaveCursor(
  e: { pointerType: string },
  onCursor: (ts: number | null) => void,
): void {
  if (e.pointerType !== "touch") onCursor(null);
}

/** 指针在一张按 100% 缩放的 SVG 上 → 时刻。 */
export function cursorFromPointer(
  e: { clientX: number; currentTarget: Element },
  from: number,
  to: number,
): number {
  const r = e.currentTarget.getBoundingClientRect();
  return tsAtFraction((e.clientX - r.left) / Math.max(1, r.width), from, to);
}

/** 横轴的四个刻度:两端加三等分点(价格图写字,窄带画竖网格线)。 */
export function replayTicks(t0: number, t1: number): number[] {
  const span = t1 - t0;
  return [t0, t0 + span / 3, t0 + (2 * span) / 3, t1];
}

/** 最后一个 get(x) ≤ ts 的下标(arr 按时刻升序);没有 = -1。二分。 */
export function lastIndexAtOrBefore<T>(
  arr: readonly T[],
  ts: number,
  get: (x: T) => number,
): number {
  let lo = 0;
  let hi = arr.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (get(arr[mid]) <= ts) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

/**
 * ts 时刻生效的那一点:最后一个不晚于 ts 的点,且离 ts 不超过 maxAgeSec(给了的话)。
 * 阶梯线(持仓、未平仓量)和分歧轨迹的读数都用它。
 */
export function readingAt<T extends { ts: number }>(
  points: readonly T[],
  ts: number,
  maxAgeSec = Infinity,
): T | null {
  const i = lastIndexAtOrBefore(points, ts, (p) => p.ts);
  if (i < 0) return null;
  return ts - points[i].ts <= maxAgeSec ? points[i] : null;
}

/** 按断线间隔切段:相邻两点隔得比 gapSec 久就另起一段。 */
export function splitByGap<T extends { ts: number }>(
  points: readonly T[],
  gapSec: number,
): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  for (const p of points) {
    if (cur.length > 0 && p.ts - cur[cur.length - 1].ts > gapSec) {
      out.push(cur);
      cur = [];
    }
    cur.push(p);
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

export interface StepRun {
  from: number;
  to: number;
  v: number;
}

/**
 * 阶梯线的几段:每个读数从它的时刻起一直持续到下一个读数(最多 maxHoldSec,再往后
 * 就是缺了一天的读数,断开);值为 null 的读数(那天不到门槛)不画。夹到 [t0, t1]。
 */
export function stepRuns(
  points: readonly { ts: number; v: number | null }[],
  t0: number,
  t1: number,
  maxHoldSec: number,
): StepRun[] {
  const out: StepRun[] = [];
  points.forEach((p, i) => {
    if (p.v == null || !Number.isFinite(p.v)) return;
    const next = points[i + 1]?.ts ?? Infinity;
    const from = Math.max(p.ts, t0);
    const to = Math.min(next, p.ts + maxHoldSec, t1);
    if (to > from || (to === from && from === t1 && p.ts <= t1)) {
      out.push({ from, to, v: p.v });
    }
  });
  return out;
}

/**
 * 阶梯线的 SVG path:相邻两段首尾相接就竖着连上,否则另起一笔。x / y 是坐标换算。
 */
export function stepPath(
  runs: readonly StepRun[],
  x: (ts: number) => number,
  y: (v: number) => number,
): string {
  let d = "";
  runs.forEach((r, i) => {
    const prev = runs[i - 1];
    const xa = x(r.from).toFixed(1);
    const xb = x(r.to).toFixed(1);
    const yv = y(r.v).toFixed(1);
    d +=
      prev != null && prev.to === r.from
        ? ` V${yv} H${xb}`
        : ` M${xa},${yv} H${xb}`;
  });
  return d.trim();
}

/** 纵轴的金额写法:$1.2M / $412k / $980(与 04 未平仓量走势同一个写法)。 */
export function usdShort(v: number): string {
  const a = Math.abs(v);
  const sign = v < 0 ? "−" : "";
  if (a >= 1e6) return `${sign}$${+(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M`;
  if (a >= 1e3) return `${sign}$${+(a / 1e3).toFixed(a >= 1e5 ? 0 : 1)}k`;
  return `${sign}$${Math.round(a)}`;
}

/** 占比写成整数百分比。 */
export const pct = (r: number): string => `${Math.round(r * 100)}%`;

/**
 * 未平仓量那条带的纵轴:区间里最低、最高读数各留 8%,不从 0 起(与 04 段同一个
 * 做法:从 0 起的话一天几个百分点的进出全压成一条平线)。
 */
export function paddedDomain(values: readonly number[]): [number, number] {
  if (values.length === 0) return [0, 1];
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  if (!(hi > lo)) {
    const pad = Math.max(1, Math.abs(hi) * 0.01);
    lo -= pad;
    hi += pad;
  }
  const pad = (hi - lo) * 0.08;
  return [Math.max(0, lo - pad), hi + pad];
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** 「11/6 14:05」:本地时区(全站显示口径,见 app/ui.tsx LiveClock 的注释)。 */
export function timeLabel(ts: number): string {
  const d = new Date(ts * 1000);
  return `${d.getMonth() + 1}/${d.getDate()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 秒 → UTC 日(YYYY-MM-DD),逐日表按它分组。 */
export const utcDay = (ts: number): string =>
  new Date(ts * 1000).toISOString().slice(0, 10);

export interface DayRow {
  day: string;
  holding: HoldingPoint | null;
  oi: OiPoint | null;
  tiltMin: number | null;
  tiltMax: number | null;
  tiltN: number;
}

/**
 * 逐日表:窗口里每个 UTC 日的三条读数(新的在前),只列至少有一条读数的日子。
 * 窗口第一天按整天算:窗口从当天半中间开始时,当天 0 点之后、窗口开始之前的读数
 * (比如 0 点 15 分的未平仓量)也列上,和窄带左端画出来的那一截一致。
 */
export function dayRows(
  o: Pick<ReplayOverlay, "tilt" | "holdings" | "oi">,
  from: number,
  to: number,
): DayRow[] {
  const rows = new Map<string, DayRow>();
  const row = (day: string) => {
    let r = rows.get(day);
    if (!r) {
      r = {
        day,
        holding: null,
        oi: null,
        tiltMin: null,
        tiltMax: null,
        tiltN: 0,
      };
      rows.set(day, r);
    }
    return r;
  };
  const dayStart = from - (((from % 86_400) + 86_400) % 86_400);
  const inWin = (ts: number) => ts >= dayStart && ts <= to;
  for (const h of o.holdings) if (inWin(h.ts)) row(h.day).holding = h;
  for (const p of o.oi) if (inWin(p.ts)) row(p.day).oi = p;
  for (const p of o.tilt) {
    if (!inWin(p.ts)) continue;
    const r = row(utcDay(p.ts));
    r.tiltN++;
    r.tiltMin = Math.min(r.tiltMin ?? 1, p.share);
    r.tiltMax = Math.max(r.tiltMax ?? 0, p.share);
  }
  return [...rows.values()].sort((a, b) => b.day.localeCompare(a.day));
}
