// 盘口深度图(图表化 V11,2026-11-14)的几何。纯函数,有测试;画在 ./DepthChart.tsx。
//
// 横轴是价格(0–1,写成 ¢),纵轴是累计挂单金额(美元,价 × 份额)。买单那条从最优买价往左走:
// 价格 p 处的高度是「价不低于 p 的买单加起来」,所以越往左越高;卖单从最优卖价往右,价格 p
// 处是「价不高于 p 的卖单加起来」。两条都是台阶(挂单是一档一档的),从 0 竖着起步。最优买价
// 和最优卖价之间是价差,垫一条灰。
//
// 看多宽:以中间价为中心左右各 5¢、10¢,或者 0–100¢ 全部;价差比窗口还宽时窗口往外撑到两边的
// 最优价各再 1¢,不让两条线都出画。窗口外的档不画,数在 hidden 里(图下写一句)。

import { niceStep, r1, tickCountFor, zeroDomain } from "./scale";

export interface DepthLevelIn {
  price: number;
  size: number;
}

export interface DepthBook {
  /** 买单,价从高到低。 */
  bids: readonly DepthLevelIn[];
  /** 卖单,价从低到高。 */
  asks: readonly DepthLevelIn[];
}

/** 中间价左右各几美分;"all" 是 0–100¢。 */
export type DepthRange = 5 | 10 | "all";

export interface DepthLayout {
  width: number;
  height: number;
  padL: number;
  padR: number;
  padT: number;
  padB: number;
}

export interface DepthPoint {
  side: "bid" | "ask";
  /** 这一档在它那一边是第几档(0 是最优)。 */
  level: number;
  price: number;
  size: number;
  /** 这一档的金额(价 × 份额)。 */
  usd: number;
  /** 从最优档累计到这一档(含)。 */
  cumUsd: number;
  cumShares: number;
  x: number;
  y: number;
}

export interface DepthGeometry {
  x0: number;
  x1: number;
  top: number;
  bottom: number;
  lo: number;
  hi: number;
  xOf: (price: number) => number;
  yOf: (usd: number) => number;
  xTicks: { v: number; x: number }[];
  yTicks: { v: number; y: number }[];
  bidLine: string | null;
  bidArea: string | null;
  askLine: string | null;
  askArea: string | null;
  /** 窗口里的档,按价从低到高(买单在左,卖单在右):悬停和方向键按这个顺序。 */
  points: DepthPoint[];
  bestBid: number | null;
  bestAsk: number | null;
  /** 最优卖价 − 最优买价(0–1);有一边没挂单是 null。 */
  spread: number | null;
  mid: number | null;
  /** 窗口外没画的档数。 */
  hidden: { bids: number; asks: number };
}

function cumulate(
  side: "bid" | "ask",
  ls: readonly DepthLevelIn[],
): Omit<DepthPoint, "x" | "y">[] {
  let usd = 0;
  let shares = 0;
  return ls.map((l, level) => {
    const u = l.price * l.size;
    usd += u;
    shares += l.size;
    return {
      side,
      level,
      price: l.price,
      size: l.size,
      usd: u,
      cumUsd: usd,
      cumShares: shares,
    };
  });
}

/** 中间价和看的窗口;两边都没挂单是 null。 */
export function depthWindow(
  book: DepthBook,
  range: DepthRange,
): { lo: number; hi: number; mid: number } | null {
  const b = book.bids[0]?.price ?? null;
  const a = book.asks[0]?.price ?? null;
  if (b == null && a == null) return null;
  const mid = b != null && a != null ? (a + b) / 2 : (b ?? a)!;
  if (range === "all") return { lo: 0, hi: 1, mid };
  let lo = mid - range / 100;
  let hi = mid + range / 100;
  if (b != null) lo = Math.min(lo, b - 0.01);
  if (a != null) hi = Math.max(hi, a + 0.01);
  return { lo: Math.max(0, lo), hi: Math.min(1, hi), mid };
}

export function depthGeometry(
  book: DepthBook,
  range: DepthRange,
  L: DepthLayout,
): DepthGeometry | null {
  const win = depthWindow(book, range);
  if (!win) return null;
  const { lo, hi, mid } = win;
  const x0 = L.padL;
  const x1 = Math.max(x0 + 1, L.width - L.padR);
  const top = L.padT;
  const bottom = Math.max(top + 1, L.height - L.padB);
  const xOf = (p: number) => r1(x0 + ((p - lo) / (hi - lo || 1)) * (x1 - x0));

  const eps = 1e-9;
  const bidsAll = cumulate("bid", book.bids);
  const asksAll = cumulate("ask", book.asks);
  const bids = bidsAll.filter((p) => p.price >= lo - eps);
  const asks = asksAll.filter((p) => p.price <= hi + eps);
  const maxUsd = Math.max(
    bids.length > 0 ? bids[bids.length - 1].cumUsd : 0,
    asks.length > 0 ? asks[asks.length - 1].cumUsd : 0,
  );
  const dom = zeroDomain(maxUsd, tickCountFor(bottom - top));
  const yOf = (v: number) => r1(bottom - (v / (dom.hi || 1)) * (bottom - top));

  // 台阶:从最优价的 0 竖着起步,每一档先横着走到下一档的价,再竖着加上这一档。
  const steps = (ps: typeof bids, end: number): string | null => {
    if (ps.length === 0) return null;
    let d = `M${xOf(ps[0].price)} ${yOf(0)}`;
    ps.forEach((p, k) => {
      if (k > 0) d += ` H${xOf(p.price)}`;
      d += ` V${yOf(p.cumUsd)}`;
    });
    return `${d} H${xOf(end)}`;
  };
  const bidLine = steps(bids, lo);
  const askLine = steps(asks, hi);
  const area = (line: string | null) => (line ? `${line} V${yOf(0)} Z` : null);

  const placed = (p: Omit<DepthPoint, "x" | "y">): DepthPoint => ({
    ...p,
    x: xOf(p.price),
    y: yOf(p.cumUsd),
  });
  const points = [...[...bids].reverse().map(placed), ...asks.map(placed)];

  // 横轴刻度:整美分(1、2、2.5、5、10…¢),落在窗口里的才写。
  const span = (hi - lo) * 100;
  const count = Math.max(2, Math.round((x1 - x0) / 80));
  let step = niceStep(span, count);
  if (step < 1) step = span <= 4 ? 0.5 : 1;
  const xTicks: { v: number; x: number }[] = [];
  const first = Math.ceil((lo * 100) / step - eps);
  const last = Math.floor((hi * 100) / step + eps);
  for (let k = first; k <= last; k++) {
    const v = Math.round(k * step * 100) / 10_000;
    xTicks.push({ v, x: xOf(v) });
  }

  const bestBid = book.bids[0]?.price ?? null;
  const bestAsk = book.asks[0]?.price ?? null;
  return {
    x0,
    x1,
    top,
    bottom,
    lo,
    hi,
    xOf,
    yOf,
    xTicks,
    yTicks: dom.ticks.map((v) => ({ v, y: yOf(v) })),
    bidLine,
    bidArea: area(bidLine),
    askLine,
    askArea: area(askLine),
    points,
    bestBid,
    bestAsk,
    spread:
      bestBid != null && bestAsk != null
        ? Math.round((bestAsk - bestBid) * 1e6) / 1e6
        : null,
    mid,
    hidden: {
      bids: bidsAll.length - bids.length,
      asks: asksAll.length - asks.length,
    },
  };
}

/** 离 px 最近的那一档(points 里的下标);没有档是 −1。 */
export function nearestDepthPoint(
  points: readonly DepthPoint[],
  px: number,
): number {
  let best = -1;
  let d = Infinity;
  points.forEach((p, i) => {
    const e = Math.abs(p.x - px);
    if (e < d) {
      d = e;
      best = i;
    }
  });
  return best;
}
