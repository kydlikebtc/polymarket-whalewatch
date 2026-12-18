import { parseFeeSchedule } from "./fees";
import { gammaJsonArray, gammaNumber, parseGammaTs } from "./gamma";
import { isRow, type GammaRow } from "./gammaClient";
import { feePerShare, type FeeInput } from "./yieldRules";

// 阶梯盘读数（Y12，T34，docs/plans/2026-12-18-y-series-phase5.md）。纯函数：gamma 的事件行 → 阶梯和读数。
//
// 两类阶梯：
//   - 区间盘（负风险事件，标题 <X、A-B、>X）：几个区间互斥，概率加起来应接近 1；读每档概率、隐含中位数、
//     24 小时中位数移动、各档展示价加总和 1 的偏离。
//   - 阈值盘（不是负风险）：向上「↑ X / above X」X 越大越不可能，向下「↓ X / dip to X」X 越小越不可能；
//     一个事件里两组各算一条。读概率曲线、隐含中位数、倒挂。
// 门槛值只在 groupItemTitle 里（groupItemThreshold 是展示顺序，12-18 读过三个事件），排序和分类都按标题解析出的数。
// 分不清的不处理：解析不出、方向定不了的这一格不要；同一个门槛有两个市场，这个门槛整个不要；剩下不到 3 格的不成阶梯。
//
// 倒挂按盘口（gamma 事件行里的买一卖一），不按展示价：向上阶梯里买低门槛的卖一、卖高门槛的买一，扣掉两边每股手续费
// 还赚，才算；向下阶梯反过来。手续费正好吃掉差额的不算。报出来的每一条都是当时真能成交的（数量另说：只看了最优一档）。
//
// 方向型事件（Protocol V2，Z1，docs/plans/2026-12-18-z-series-plan.md）：上游直接说哪几格是门槛线、哪几格是区间。
// 事件 `moduleType: "directional"`，市场 `instrumentKind`（threshold / bucket / void）和 `instrumentIndex`（1 = 最低一档，
// 官方文档 market-details「Identify the Event Type」）。门槛线问的都是「收在门槛或以上」，所以是向上阶梯，按 instrumentIndex
// 排，门槛值仍从标题读（标题形如 "$100,000 or higher"）；区间格按 instrumentIndex 排，边界优先用门槛线（n 条线切出 n+1 格），
// 对不上再解析标题；void 格不进阶梯。12-18 抽查的比特币价格阶梯还没有这些字段，没有就照旧按标题读。
//
// 只是展示和研究读数：不写 alerts，不进战绩、评分、信号总线和推送。

export type LadderKind = "range" | "up" | "down";

/** 一个阶梯至少几格。 */
export const LADDER_MIN_RUNGS = 3;
/** 一条阶梯最多报几条倒挂（按每股差额从大到小）。 */
export const LADDER_MAX_INVERSIONS = 20;
const EPS = 1e-9;

/** 一格。区间盘 lo/hi 是区间（开区间那头是 null）；阈值盘 lo = hi = 门槛。 */
export interface LadderRung {
  conditionId: string;
  label: string;
  lo: number | null;
  hi: number | null;
  /** 展示价（outcomePrices 的第一个）。 */
  price: number | null;
  /** 24 小时前：展示价减 oneDayPriceChange，夹在 0–1；读不到是 null。 */
  price24: number | null;
  bid: number | null;
  ask: number | null;
  fee: FeeInput;
}

export interface LadderInversion {
  /** 买这一格（卖一），卖那一格（买一）。 */
  buy: string;
  sell: string;
  buyLabel: string;
  sellLabel: string;
  ask: number;
  bid: number;
  /** 每股：买一 − 卖一 − 两边手续费。 */
  edge: number;
  fees: number;
}

export interface Ladder {
  eventSlug: string;
  title: string | null;
  kind: LadderKind;
  rungs: LadderRung[];
  /** 隐含中位数（门槛的单位）；落在开区间或全在一边时是那一头的门槛，`medianEdge` 说是哪一头。 */
  median: number | null;
  medianEdge: "below" | "above" | null;
  median24: number | null;
  /** 只有区间盘：各档展示价加总 − 1。 */
  sumDev: number | null;
  inversions: LadderInversion[];
  /** 手续费读不懂、没法判断的那几对。 */
  feeUnknown: number;
  /** 被扔掉的格：解析不出、方向不定、门槛重复。 */
  dropped: number;
  vol24: number | null;
  endTs: number | null;
}

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : null;
const unit = (v: unknown): number | null => {
  const n = gammaNumber(v);
  return n != null && n >= 0 && n <= 1 ? n : null;
};
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const tidy = (v: number) => Math.round(v * 1e6) / 1e6;

/** "82,500" / "1.5k" / "$100K" / "3.25%" / "-2" → 数；读不出是 null。 */
export function parseLadderNumber(s: string): number | null {
  const m = /^[^\d-]*(-?\d[\d,]*(?:\.\d+)?|-?\.\d+)\s*([kKmMbB])?/.exec(
    s.trim(),
  );
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  const mult = { k: 1e3, m: 1e6, b: 1e9 }[
    (m[2] ?? "").toLowerCase() as "k" | "m" | "b"
  ];
  return mult ? n * mult : n;
}

export type RangeBound = { lo: number | null; hi: number | null };

/** 区间盘的一格："<X"、"A-B"（也认 "A to B"、"A–B"）、">X"、"X+"；别的是 null。 */
export function parseRangeLabel(label: string): RangeBound | null {
  const t = label.trim();
  let m = /^(?:<|≤|under|below|less than)\s*(.+)$/i.exec(t);
  if (m) {
    const x = parseLadderNumber(m[1]);
    return x == null ? null : { lo: null, hi: x };
  }
  m = /^(?:>|≥|over|above|more than)\s*(.+)$/i.exec(t);
  if (m) {
    const x = parseLadderNumber(m[1]);
    return x == null ? null : { lo: x, hi: null };
  }
  m = /^(.+?)\s*\+$/.exec(t);
  if (m) {
    const x = parseLadderNumber(m[1]);
    return x == null ? null : { lo: x, hi: null };
  }
  m = /^(-?[^\s–-][^–]*?)\s*(?:-|–|—|to)\s*(.+)$/i.exec(t);
  if (m) {
    const a = parseLadderNumber(m[1]);
    const b = parseLadderNumber(m[2]);
    return a == null || b == null || !(b > a) ? null : { lo: a, hi: b };
  }
  return null;
}

const UP_WORDS =
  /\b(above|reach|reaches|hit|hits|at least|or more|or higher|greater|over|exceed|exceeds|high)\b/i;
const DOWN_WORDS =
  /\b(below|dip|dips|less than|under|or lower|or less|fall|falls|drop|drops|low)\b/i;

/** 阈值盘的一格：方向和门槛。"↑ X" / "↓ X" 看箭头；纯数字看问题里的词；定不了是 null。 */
export function parseThresholdLabel(
  label: string,
  question: string | null,
): { dir: "up" | "down"; x: number } | null {
  const t = label.trim();
  let dir: "up" | "down" | null = null;
  let rest = t;
  if (/^(↑|≥|>=)/.test(t)) {
    dir = "up";
    rest = t.replace(/^(↑|≥|>=)\s*/, "");
  } else if (/^(↓|≤|<=)/.test(t)) {
    dir = "down";
    rest = t.replace(/^(↓|≤|<=)\s*/, "");
  }
  // 标题只能是一个数（带单位、货币符号）。别的（人名、日期、区间）不是阈值盘的一格。
  if (!/^[^\d\sA-Za-z-]?\s*-?[\d,.]+\s*[kKmMbB%°]?[A-Za-z°¢%$]*$/.test(rest))
    return null;
  const x = parseLadderNumber(rest);
  if (x == null) return null;
  if (!dir && question) {
    const up = UP_WORDS.test(question);
    const down = DOWN_WORDS.test(question);
    if (up !== down) dir = up ? "up" : "down";
  }
  return dir ? { dir, x } : null;
}

interface RawRung {
  conditionId: string;
  label: string;
  question: string | null;
  /** 方向型事件的 instrumentKind（threshold / bucket / void）；别的事件是 null。 */
  kind: string | null;
  /** 方向型事件的 instrumentIndex；别的事件是 null。 */
  index: number | null;
  price: number | null;
  price24: number | null;
  bid: number | null;
  ask: number | null;
  fee: FeeInput;
}

function rawRungs(row: GammaRow): RawRung[] {
  const raw = Array.isArray(row.markets) ? row.markets.filter(isRow) : [];
  const out: RawRung[] = [];
  const seen = new Set<string>();
  for (const m of raw) {
    // 结束了、没开放的格不进：结算了的格读数没有意义，没开放的是占位。
    if (m.closed === true || m.active === false) continue;
    const cid =
      typeof m.conditionId === "string" ? m.conditionId.toLowerCase() : "";
    if (!cid || seen.has(cid)) continue;
    seen.add(cid);
    const label = str(m.groupItemTitle);
    if (!label) continue;
    const price = unit(gammaJsonArray(m.outcomePrices)[0]);
    const d = gammaNumber(m.oneDayPriceChange);
    const accepting = m.acceptingOrders !== false;
    const ask = unit(m.bestAsk);
    const bid = unit(m.bestBid);
    const schedule = parseFeeSchedule(m.feeSchedule);
    const index = gammaNumber(m.instrumentIndex);
    out.push({
      conditionId: cid,
      label,
      question: str(m.question),
      kind: str(m.instrumentKind)?.toLowerCase() ?? null,
      index: index != null && Number.isInteger(index) ? index : null,
      price,
      price24: price != null && d != null ? tidy(clamp01(price - d)) : null,
      ask: accepting && ask != null && ask > 0 && ask < 1 ? ask : null,
      bid: accepting && bid != null && bid > 0 && bid < 1 ? bid : null,
      fee: {
        feesEnabled: m.feesEnabled === true,
        feeRate: schedule?.rate ?? null,
        feeExponent: schedule?.exponent ?? null,
      },
    });
  }
  return out;
}

/** 同一个门槛（或同一个区间）出现两次的，两格都扔掉。 */
function dropDuplicates<T extends { key: string }>(
  rows: T[],
): { kept: T[]; dropped: number } {
  const count = new Map<string, number>();
  for (const r of rows) count.set(r.key, (count.get(r.key) ?? 0) + 1);
  const kept = rows.filter((r) => count.get(r.key) === 1);
  return { kept, dropped: rows.length - kept.length };
}

/** 一个事件行 → 0 到 2 条阶梯（区间盘一条；阈值盘向上、向下各最多一条）。 */
export function parseLadders(row: GammaRow): Ladder[] {
  const slug = str(row.slug);
  if (!slug || row.closed === true) return [];
  const raws = rawRungs(row);
  if (raws.length < LADDER_MIN_RUNGS) return [];
  // 区间盘是负风险事件（12-18 读过：区间盘 negRisk true，阈值盘 false）。
  const isRange =
    row.negRisk === true ||
    row.enableNegRisk === true ||
    (Array.isArray(row.markets) ? row.markets.filter(isRow) : []).every(
      (m) => m.negRisk === true,
    );
  const base = {
    eventSlug: slug,
    title: str(row.title),
    vol24: gammaNumber(row.volume24hr),
    endTs: parseGammaTs(str(row.endDate)),
  };
  if (str(row.moduleType)?.toLowerCase() === "directional")
    return parseDirectional(raws, base);
  const out: Ladder[] = [];
  if (isRange) {
    // 区间盘：每格都得是区间，有一格不是就整个事件不处理（多半是普通的多选一）。
    const parsed = raws.map((r) => ({ r, b: parseRangeLabel(r.label) }));
    if (parsed.some((p) => p.b == null)) return [];
    const { kept, dropped } = dropDuplicates(
      parsed.map((p) => ({ ...p, key: `${p.b!.lo}:${p.b!.hi}` })),
    );
    if (kept.length < LADDER_MIN_RUNGS) return [];
    const rungs = kept
      .map(({ r, b }) => toRung(r, b!.lo, b!.hi))
      .sort(
        (a, b) =>
          (a.lo ?? Number.NEGATIVE_INFINITY) -
          (b.lo ?? Number.NEGATIVE_INFINITY),
      );
    if (!rangesDisjoint(rungs)) return [];
    out.push(finishRange({ ...base, rungs, dropped }));
    return out;
  }
  const fam: Record<"up" | "down", { r: RawRung; x: number; key: string }[]> = {
    up: [],
    down: [],
  };
  let undirected = 0;
  for (const r of raws) {
    const p = parseThresholdLabel(r.label, r.question);
    if (!p) {
      undirected++;
      continue;
    }
    fam[p.dir].push({ r, x: p.x, key: String(p.x) });
  }
  for (const dir of ["up", "down"] as const) {
    const { kept, dropped } = dropDuplicates(fam[dir]);
    if (kept.length < LADDER_MIN_RUNGS) continue;
    const rungs = kept
      .map(({ r, x }) => toRung(r, x, x))
      .sort((a, b) => (a.lo as number) - (b.lo as number));
    out.push(
      finishThreshold({
        ...base,
        kind: dir,
        rungs,
        dropped: dropped + (out.length === 0 ? undirected : 0),
      }),
    );
  }
  return out;
}

/** 方向型事件：门槛线一条向上阶梯，区间格一条区间阶梯（各自不到 3 格就不要）。 */
function parseDirectional(
  raws: RawRung[],
  base: Pick<Ladder, "eventSlug" | "title" | "vol24" | "endTs">,
): Ladder[] {
  const byIndex = (a: RawRung, b: RawRung) =>
    (a.index as number) - (b.index as number);
  const out: Ladder[] = [];
  const lines = raws
    .filter((r) => r.kind === "threshold" && r.index != null)
    .sort(byIndex);
  const parsed = lines.map((r) => ({ r, x: parseLadderNumber(r.label) }));
  const kept = parsed.filter((p) => p.x != null) as { r: RawRung; x: number }[];
  // 门槛要随 instrumentIndex 严格变大；对不上说明标题和档位不一致，宁可不画。
  const rising = kept.every((p, i) => i === 0 || p.x > kept[i - 1].x + EPS);
  if (rising && kept.length >= LADDER_MIN_RUNGS) {
    out.push(
      finishThreshold({
        ...base,
        kind: "up",
        rungs: kept.map(({ r, x }) => toRung(r, x, x)),
        dropped: lines.length - kept.length,
      }),
    );
  }
  const buckets = raws
    .filter((r) => r.kind === "bucket" && r.index != null)
    .sort(byIndex);
  if (buckets.length >= LADDER_MIN_RUNGS) {
    let bounds: RangeBound[] | null = null;
    if (
      rising &&
      kept.length === lines.length &&
      lines.length === buckets.length - 1
    ) {
      const xs = kept.map((p) => p.x);
      bounds = buckets.map((_, i) => ({
        lo: i === 0 ? null : xs[i - 1],
        hi: i === buckets.length - 1 ? null : xs[i],
      }));
    } else {
      const labels = buckets.map((b) => parseRangeLabel(b.label));
      if (labels.every((b) => b != null)) bounds = labels as RangeBound[];
    }
    if (bounds) {
      const rungs = buckets.map((b, i) =>
        toRung(b, bounds[i].lo, bounds[i].hi),
      );
      if (rangesDisjoint(rungs))
        out.push(finishRange({ ...base, rungs, dropped: 0 }));
    }
  }
  return out;
}

function toRung(r: RawRung, lo: number | null, hi: number | null): LadderRung {
  return {
    conditionId: r.conditionId,
    label: r.label,
    lo,
    hi,
    price: r.price,
    price24: r.price24,
    bid: r.bid,
    ask: r.ask,
    fee: r.fee,
  };
}

/** 排好序的区间首尾相接、不重叠（开区间只能在两头）。 */
function rangesDisjoint(rungs: LadderRung[]): boolean {
  for (let i = 0; i < rungs.length; i++) {
    const r = rungs[i];
    if (r.lo == null && i !== 0) return false;
    if (r.hi == null && i !== rungs.length - 1) return false;
    if (i > 0) {
      const prevHi = rungs[i - 1].hi;
      if (prevHi == null || r.lo == null || r.lo < prevHi - EPS) return false;
    }
  }
  return true;
}

type Base = Pick<Ladder, "eventSlug" | "title" | "vol24" | "endTs"> & {
  rungs: LadderRung[];
  dropped: number;
};

/** 区间盘的中位数：按展示价归一化，累计到 0.5 的那一格里线性插值；落在开区间里就报那一头的门槛。 */
export function rangeMedian(
  rungs: readonly LadderRung[],
  pick: (r: LadderRung) => number | null,
): { median: number | null; edge: "below" | "above" | null } {
  const ps = rungs.map(pick);
  if (ps.some((p) => p == null)) return { median: null, edge: null };
  const total = (ps as number[]).reduce((a, b) => a + b, 0);
  if (!(total > 0)) return { median: null, edge: null };
  let cum = 0;
  for (let i = 0; i < rungs.length; i++) {
    const q = (ps[i] as number) / total;
    if (cum + q >= 0.5 - EPS && q > 0) {
      const r = rungs[i];
      if (r.lo == null) return { median: r.hi, edge: "below" };
      if (r.hi == null) return { median: r.lo, edge: "above" };
      return {
        median: tidy(r.lo + ((0.5 - cum) / q) * (r.hi - r.lo)),
        edge: null,
      };
    }
    cum += q;
  }
  return { median: null, edge: null };
}

/**
 * 阈值盘的中位数：概率曲线穿过 0.5 的门槛（相邻两格线性插值）。向上阶梯概率随门槛下降，向下阶梯随门槛上升；
 * 全在 0.5 一边时报最靠边的门槛和是哪一头。曲线本身倒挂（不单调）时按第一次穿过算。
 */
export function thresholdMedian(
  rungs: readonly LadderRung[],
  dir: "up" | "down",
  pick: (r: LadderRung) => number | null,
): { median: number | null; edge: "below" | "above" | null } {
  const pts = rungs
    .map((r) => ({ x: r.lo as number, p: pick(r) }))
    .filter((v): v is { x: number; p: number } => v.p != null);
  if (pts.length < 2) return { median: null, edge: null };
  // 把向下阶梯翻成「随门槛上升而概率上升」的同一种曲线：P(价 ≤ X) 就是累计分布；向上阶梯 1 − P(≥ X) 也是。
  const cdf = pts.map((v) => ({ x: v.x, c: dir === "up" ? 1 - v.p : v.p }));
  if (cdf[0].c >= 0.5) return { median: cdf[0].x, edge: "below" };
  for (let i = 1; i < cdf.length; i++) {
    const a = cdf[i - 1];
    const b = cdf[i];
    if (b.c >= 0.5) {
      const span = b.c - a.c;
      return {
        median: tidy(
          span > EPS ? a.x + ((0.5 - a.c) / span) * (b.x - a.x) : b.x,
        ),
        edge: null,
      };
    }
  }
  return { median: cdf[cdf.length - 1].x, edge: "above" };
}

/**
 * 倒挂：`order` 里排在前面的格「应该更贵」（向上阶梯 = 门槛低的；向下阶梯 = 门槛高的）。前面那格的卖一低于后面那格的
 * 买一，买前卖后、扣掉两边手续费每股还赚，才算。
 */
export function findInversions(order: readonly LadderRung[]): {
  inversions: LadderInversion[];
  feeUnknown: number;
} {
  const inversions: LadderInversion[] = [];
  let feeUnknown = 0;
  for (let i = 0; i < order.length; i++) {
    const cheap = order[i];
    if (cheap.ask == null) continue;
    for (let j = i + 1; j < order.length; j++) {
      const dear = order[j];
      if (dear.bid == null) continue;
      const gross = dear.bid - cheap.ask;
      if (!(gross > EPS)) continue;
      const fBuy = feePerShare(cheap.ask, cheap.fee);
      const fSell = feePerShare(dear.bid, dear.fee);
      if (fBuy == null || fSell == null) {
        feeUnknown++;
        continue;
      }
      const edge = gross - fBuy - fSell;
      if (!(edge > EPS)) continue;
      inversions.push({
        buy: cheap.conditionId,
        sell: dear.conditionId,
        buyLabel: cheap.label,
        sellLabel: dear.label,
        ask: cheap.ask,
        bid: dear.bid,
        edge: tidy(edge),
        fees: tidy(fBuy + fSell),
      });
    }
  }
  inversions.sort((a, b) => b.edge - a.edge);
  return { inversions: inversions.slice(0, LADDER_MAX_INVERSIONS), feeUnknown };
}

function finishRange(b: Base): Ladder {
  const now = rangeMedian(b.rungs, (r) => r.price);
  const before = rangeMedian(b.rungs, (r) => r.price24);
  const prices = b.rungs.map((r) => r.price);
  const sumDev = prices.some((p) => p == null)
    ? null
    : tidy((prices as number[]).reduce((a, c) => a + c, 0) - 1);
  return {
    ...b,
    kind: "range",
    median: now.median,
    medianEdge: now.edge,
    median24: before.edge === now.edge ? before.median : null,
    sumDev,
    // 区间盘的「倒挂」就是整套的加总偏离，/yield 的加总偏离表已经在报；这里不重复。
    inversions: [],
    feeUnknown: 0,
  };
}

function finishThreshold(b: Base & { kind: "up" | "down" }): Ladder {
  const now = thresholdMedian(b.rungs, b.kind, (r) => r.price);
  const before = thresholdMedian(b.rungs, b.kind, (r) => r.price24);
  // 更贵的在前：向上阶梯门槛从低到高，向下阶梯门槛从高到低。
  const order = b.kind === "up" ? b.rungs : [...b.rungs].reverse();
  const inv = findInversions(order);
  return {
    ...b,
    median: now.median,
    medianEdge: now.edge,
    median24: before.edge === now.edge ? before.median : null,
    sumDev: null,
    inversions: inv.inversions,
    feeUnknown: inv.feeUnknown,
  };
}
