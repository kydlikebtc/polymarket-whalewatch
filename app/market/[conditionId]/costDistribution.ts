// 市场卡 03 段的持有人成本分布(Coinglass 方向第三期 G8,交易所「清算热力图」在预测市场上
// 的对应物)。纯函数,有测试;组件 CostDistribution.tsx 只画和管悬停。
//
// 读的是 03 段已经拉回来的那份持有人名单(每边按份额前 100 名,/v2/holders 带盈亏版),
// 不多打一次上游。建仓均价 = 建仓成本 ÷ 份额(不含手续费,和旁边那列浮动盈亏同口径);上游
// 没有成本的(转入、拆分、负风险转换来的份额)不进图,单独数。
//
// 横轴是这一边自己的价格,柱子是份额:均价落在哪一格,那一格就高多少。均价高于现价的在水下
// (现在卖要亏),画在现价线右边;不高于现价的在水上。格宽按名单里均价和现价的跨度挑
// (0.1¢ 到 2¢),最多 50 格:尾盘 97¢ 的市场分得出 97.2¢ 和 98.6¢,0–100¢ 都有人的市场
// 也画得下。
//
// 「价格到某个价位时会多出多少水下仓」:现价左边的格按它的下沿算(价格跌到这一格,这一格的人
// 都落到水下),右边的格按上沿算(涨到这一格,这一格的人都回到水上),现价所在那一格就是现在。

export interface CostHolderInput {
  shares: number;
  /** 建仓均价(0–1);上游没有成本是 null。 */
  avgPrice: number | null;
}

export interface CostBucket {
  /** 这一格的下沿、上沿(价格 0–1):均价落在 [lo, hi) 里的算这一格,轴上最后一格含上沿。 */
  lo: number;
  hi: number;
  holders: number;
  shares: number;
  /** 建仓成本合计(美元,不含手续费)。 */
  cost: number;
  /** 其中均价高于现价的份额(水下);没有现价是 0。 */
  underShares: number;
}

export interface Underwater {
  holders: number;
  shares: number;
  /** 水下这些人的建仓成本合计。 */
  cost: number;
  /** 按这个价算的浮亏合计(正数,不含手续费)。 */
  loss: number;
  /** 占有成本价那部分份额的比例;一个有成本价的都没有是 null。 */
  share: number | null;
}

export interface CostPoint {
  avg: number;
  shares: number;
}

export interface CostDistribution {
  /** 这一边的现价;没读到是 null(不画现价线,不分水上水下)。 */
  price: number | null;
  /** 格宽(价格单位)。 */
  step: number;
  /** 轴的两头(价格单位)。 */
  lo: number;
  hi: number;
  /** 从 lo 到 hi 连续的格,没有人的格也在(份额 0)。没有一个有成本价的持有人时是空的。 */
  buckets: CostBucket[];
  /** 有成本价的持有人,按均价从低到高。 */
  points: CostPoint[];
  known: { holders: number; shares: number; cost: number };
  unknown: { holders: number; shares: number };
  /** 按现价算的水下;没有现价是 null。 */
  now: Underwater | null;
}

/** 格宽的候选(价格单位):0.1¢、0.2¢、0.5¢、1¢、2¢,挑最细的那个放得下的。 */
export const COST_STEPS = [0.001, 0.002, 0.005, 0.01, 0.02] as const;

/** 轴上最多这么多格(两头各留一格空)。0–100¢ 用 2¢ 正好 50 格。 */
export const COST_MAX_BUCKETS = 50;

// 价格除以格宽会落在 29.999999999999996 这种地方:先加一点再取整。
const EPS = 1e-9;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** 价格 v 在格宽 step 下落在第几格(从 0 起,1.0 落在最后一格)。 */
export function bucketIndex(v: number, step: number): number {
  const last = Math.round(1 / step) - 1;
  return Math.min(last, Math.max(0, Math.floor(clamp01(v) / step + EPS)));
}

/** 跨度 [min, max] 用哪个格宽:最细的、连两头的空格一共不超过 COST_MAX_BUCKETS 的那个。 */
export function pickStep(min: number, max: number): number {
  for (const s of COST_STEPS) {
    const n = bucketIndex(max, s) - bucketIndex(min, s) + 1;
    if (n + 2 <= COST_MAX_BUCKETS) return s;
  }
  return COST_STEPS[COST_STEPS.length - 1];
}

const round6 = (v: number): number => Math.round(v * 1e6) / 1e6;

/** 价格 p 下的水下:均价高于 p 的那些。points 是有成本价的持有人。 */
export function underwaterAt(
  points: readonly CostPoint[],
  p: number,
  knownShares: number,
): Underwater {
  let holders = 0;
  let shares = 0;
  let cost = 0;
  let loss = 0;
  for (const pt of points) {
    if (!(pt.avg > p)) continue;
    holders += 1;
    shares += pt.shares;
    cost += pt.shares * pt.avg;
    loss += pt.shares * (pt.avg - p);
  }
  return {
    holders,
    shares,
    cost,
    loss,
    share: knownShares > 0 ? shares / knownShares : null,
  };
}

export function costDistribution(
  holders: readonly CostHolderInput[],
  price: number | null,
): CostDistribution {
  const cur = price != null && Number.isFinite(price) ? clamp01(price) : null;
  const points: CostPoint[] = [];
  const unknown = { holders: 0, shares: 0 };
  for (const h of holders) {
    if (!(h.shares > 0)) continue;
    if (h.avgPrice == null || !Number.isFinite(h.avgPrice)) {
      unknown.holders += 1;
      unknown.shares += h.shares;
      continue;
    }
    points.push({ avg: clamp01(h.avgPrice), shares: h.shares });
  }
  points.sort((a, b) => a.avg - b.avg);
  const known = {
    holders: points.length,
    shares: points.reduce((s, p) => s + p.shares, 0),
    cost: points.reduce((s, p) => s + p.shares * p.avg, 0),
  };
  const now = cur != null ? underwaterAt(points, cur, known.shares) : null;

  if (points.length === 0) {
    return {
      price: cur,
      step: COST_STEPS[COST_STEPS.length - 1],
      lo: 0,
      hi: 1,
      buckets: [],
      points,
      known,
      unknown,
      now,
    };
  }

  const vals = points.map((p) => p.avg);
  if (cur != null) vals.push(cur);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const step = pickStep(min, max);
  const last = Math.round(1 / step) - 1;
  const i0 = Math.max(0, bucketIndex(min, step) - 1);
  const i1 = Math.min(last, bucketIndex(max, step) + 1);
  const buckets: CostBucket[] = [];
  for (let i = i0; i <= i1; i++) {
    buckets.push({
      lo: round6(i * step),
      hi: round6((i + 1) * step),
      holders: 0,
      shares: 0,
      cost: 0,
      underShares: 0,
    });
  }
  for (const p of points) {
    const b = buckets[bucketIndex(p.avg, step) - i0];
    b.holders += 1;
    b.shares += p.shares;
    b.cost += p.shares * p.avg;
    if (cur != null && p.avg > cur) b.underShares += p.shares;
  }
  return {
    price: cur,
    step,
    lo: buckets[0].lo,
    hi: buckets[buckets.length - 1].hi,
    buckets,
    points,
    known,
    unknown,
    now,
  };
}

export type WhatIfKind = "fall" | "rise" | "now";

export interface WhatIf {
  /** 跌到这一格的下沿、涨到这一格的上沿,还是现价就在这一格里。 */
  kind: WhatIfKind;
  price: number;
  under: Underwater;
  /** 水下份额比现在多出多少(涨上去是负的)。 */
  deltaShares: number;
  deltaHolders: number;
}

/** 悬停第 i 格时的「价格到这一格」读数;没有现价是 null。 */
export function whatIfAt(d: CostDistribution, i: number): WhatIf | null {
  if (d.price == null || d.now == null) return null;
  const b = d.buckets[i];
  if (!b) return null;
  const kind: WhatIfKind =
    b.hi <= d.price ? "fall" : b.lo > d.price ? "rise" : "now";
  const price = kind === "fall" ? b.lo : kind === "rise" ? b.hi : d.price;
  const under =
    kind === "now" ? d.now : underwaterAt(d.points, price, d.known.shares);
  return {
    kind,
    price,
    under,
    deltaShares: under.shares - d.now.shares,
    deltaHolders: under.holders - d.now.holders,
  };
}

// ---------------------------------------------------------------------------
// 画法:格子 → 像素。组件只管画。
// ---------------------------------------------------------------------------

export interface CostChartLayout {
  width: number;
  plotH: number;
  padL: number;
  padR: number;
  padT: number;
  /** 底下写价格那一行的高度。 */
  axisH: number;
}

export interface CostBar {
  i: number;
  /** 这一格在横轴上的左右边(像素)。 */
  left: number;
  right: number;
  x: number;
  w: number;
  /** 水上那一截(从底往上);没有是 0。 */
  upY: number;
  upH: number;
  /** 水下那一截(叠在水上那截上面);没有是 0。 */
  downY: number;
  downH: number;
}

export interface CostChartGeometry {
  width: number;
  height: number;
  x0: number;
  x1: number;
  top: number;
  bottom: number;
  /** 纵轴顶上的刻度(份额)。 */
  max: number;
  bars: CostBar[];
  /** 现价线的横坐标;没有现价是 null。 */
  priceX: number | null;
  /** 横轴写字的价格(价格单位)。 */
  ticks: number[];
}

/** 横轴刻度的候选间隔(价格单位):0.1¢ 到 50¢。 */
const TICK_STEPS = [
  0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5,
] as const;

const r1 = (n: number): number => Math.round(n * 10) / 10;

export function costChartGeometry(
  d: CostDistribution,
  L: CostChartLayout,
  minTickGap: number,
): CostChartGeometry {
  const x0 = L.padL;
  const x1 = Math.max(x0 + 1, L.width - L.padR);
  const top = L.padT;
  const bottom = L.padT + L.plotH;
  const span = Math.max(1e-9, d.hi - d.lo);
  const x = (p: number) => x0 + ((p - d.lo) / span) * (x1 - x0);

  let max = 0;
  for (const b of d.buckets) max = Math.max(max, b.shares);
  if (!(max > 0)) max = 1;
  const h = (v: number) => (v > 0 ? Math.max(1.5, (v / max) * L.plotH) : 0);

  const bars: CostBar[] = d.buckets.map((b, i) => {
    const left = x(b.lo);
    const right = x(b.hi);
    const slot = right - left;
    // 相邻两根之间留 2px 的缝;格子很宽(只有几格)时柱子也不超过 36px。
    const w = Math.max(1.5, Math.min(slot - 2, slot * 0.86, 36));
    const totalH = h(b.shares);
    const downH = b.shares > 0 ? (b.underShares / b.shares) * totalH : 0;
    const upH = totalH - downH;
    return {
      i,
      left: r1(left),
      right: r1(right),
      x: r1((left + right) / 2 - w / 2),
      w: r1(w),
      upY: r1(bottom - upH),
      upH: r1(upH),
      downY: r1(bottom - totalH),
      downH: r1(downH),
    };
  });

  // 刻度:最细的、两个字至少隔 minTickGap 像素、又不比格宽还细的那个间隔。
  const perUnit = (x1 - x0) / span;
  const tickStep =
    TICK_STEPS.find((s) => s >= d.step - EPS && s * perUnit >= minTickGap) ??
    TICK_STEPS[TICK_STEPS.length - 1];
  const ticks: number[] = [];
  for (
    let k = Math.ceil(d.lo / tickStep - EPS);
    k * tickStep <= d.hi + EPS;
    k++
  ) {
    ticks.push(round6(k * tickStep));
  }

  return {
    width: L.width,
    height: bottom + L.axisH,
    x0,
    x1,
    top,
    bottom,
    max,
    bars,
    priceX: d.price != null ? r1(x(d.price)) : null,
    ticks,
  };
}

/** 指针落在第几格(按横坐标,夹在两头)。 */
export function bucketAtX(
  g: CostChartGeometry,
  px: number,
  n: number,
): number | null {
  if (n === 0) return null;
  const f = (px - g.x0) / Math.max(1, g.x1 - g.x0);
  return Math.min(n - 1, Math.max(0, Math.floor(f * n)));
}

// ---------------------------------------------------------------------------
// 数字的写法
// ---------------------------------------------------------------------------

/** 1.2m / 34k / 950:份额和人数以外的大数用这个。 */
export function compactNum(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? "−" : "";
  if (abs >= 1_000_000) return `${sign}${+(abs / 1_000_000).toFixed(1)}m`;
  if (abs >= 1_000) {
    return `${sign}${+(abs / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`;
  }
  return `${sign}${Math.round(abs)}`;
}

/** 价格写成美分:62¢、97.3¢、0.4¢。 */
export function cents(p: number): string {
  return `${+(p * 100).toFixed(1)}¢`;
}

/** 一格的价格区间:「60–62¢」「97.2–97.4¢」。 */
export function bucketRange(b: Pick<CostBucket, "lo" | "hi">): string {
  return `${+(b.lo * 100).toFixed(1)}–${cents(b.hi)}`;
}
