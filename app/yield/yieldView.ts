// 尾盘年化与加总偏离(/yield)的页面模型:纯函数,有测试(./yieldView.test.ts)。
// 读取层是 lib/yieldBoard.ts;这里只做页面的事:离截止多久的筛选、品类和自选、三张表的
// 指标、地址栏里这一页自己的参数、几种数的写法。

import { DASH } from "../format";
import { filterCatKey, matchesFilterCat } from "../../lib/siteFilterRules";
import {
  DEFAULT_TAIL_SPAN,
  sumEdges,
  TAIL_SPAN_SEC,
  TAIL_SPANS,
  YIELD_PARAM,
  type RewardRow,
  type SumQuotes,
  type SumRow,
  type TailRow,
  type TailSpan,
} from "../../lib/yieldRules";
import type { SortState } from "../table/tableModel";

const MINUS = "−";

/* ---------------------------------------------------------------- 写法 */

/**
 * 年化、收益率这种比例(0.042)→「4.2%」:不到 10% 留一位小数,往上取整、加千分位;
 * 一万倍以上写「≥10,000%」(离截止只剩几个小时的,一点差价就折出天文数字)。负数带「−」。
 */
export function pctText(f: number | null | undefined): string {
  if (f == null || !Number.isFinite(f)) return DASH;
  const pct = f * 100;
  const a = Math.abs(pct);
  const sign = pct < 0 ? MINUS : "";
  if (a >= 10_000) return `${sign}≥10,000%`;
  if (a >= 10) return `${sign}${Math.round(a).toLocaleString("en-US")}%`;
  const body = a.toFixed(1);
  return Number(body) === 0 ? "0.0%" : `${sign}${body}%`;
}

/** 一整套的偏离(美元,1 = $1)→「+1.5¢」「−0.3¢」;不到 0.05¢ 写「0.0¢」。 */
export function edgeCents(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return DASH;
  const cents = Math.round(v * 1000) / 10;
  if (cents === 0) return "0.0¢";
  return `${cents < 0 ? MINUS : "+"}${Math.abs(cents).toFixed(1)}¢`;
}

/** 一股的手续费(美元)→「0.19¢」:不到 1 美分留两位小数。 */
export function feeCents(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return DASH;
  const cents = v * 100;
  return `${cents < 1 ? cents.toFixed(2) : cents.toFixed(1)}¢`;
}

/**
 * 奖励抵掉一来一回成本要的天数 →「12 天」「1,460 天」;不到 1 天写「<1 天」,十年以上写
 * 「>10 年」(拿不到那么久)。t 由页面传进来。
 */
export function paybackText(
  days: number | null | undefined,
  t: (zh: string, params?: Record<string, string | number>) => string,
): string {
  if (days == null || !Number.isFinite(days)) return DASH;
  if (days < 1) return t("<1 天");
  if (days > 3650) return t(">10 年");
  return t("{n} 天", { n: Math.round(days).toLocaleString("en-US") });
}

/** 奖励表一行两边里,一来一回的成本最快抵掉的那一边要的天数;两边都算不出是 null。 */
export function fastestPayback(r: Pick<RewardRow, "sides">): number | null {
  let best: number | null = null;
  for (const s of r.sides) {
    if (s?.payback != null && (best == null || s.payback < best)) {
      best = s.payback;
    }
  }
  return best;
}

/** 第一个结果的买卖价差(卖一 − 买一);缺一个是 null。 */
export const rewardSpread = (
  r: Pick<RewardRow, "bid" | "ask">,
): number | null => (r.bid == null || r.ask == null ? null : r.ask - r.bid);

/* ---------------------------------------------------------------- 筛选 */

/** 尾盘表只列离截止至少这么久的;all 连已过截止、在等结算的也列。 */
export function inTailSpan(r: Pick<TailRow, "secs">, span: TailSpan): boolean {
  return span === "all" || r.secs >= TAIL_SPAN_SEC[span];
}

/** 品类(null = 全部)和自选(null = 不按自选筛)。自选只管尾盘表:加总是按事件的。 */
export interface YieldScope {
  cat: string | null;
  watch: ReadonlySet<string> | null;
}

export function inTailScope(r: TailRow, scope: YieldScope): boolean {
  if (scope.watch && !scope.watch.has(r.conditionId)) return false;
  return matchesFilterCat(r.category, scope.cat);
}

export function inSumScope(r: SumRow, scope: YieldScope): boolean {
  return matchesFilterCat(r.category, scope.cat);
}

/** 持仓奖励表和尾盘表一样:品类、自选都管(都是一个个市场)。 */
export function inRewardScope(r: RewardRow, scope: YieldScope): boolean {
  if (scope.watch && !scope.watch.has(r.conditionId)) return false;
  return matchesFilterCat(r.category, scope.cat);
}

/**
 * 筛选条品类下拉的选项:这一页列得出来的(这个离截止范围里的尾盘市场、负风险事件的加总、
 * 开了持仓奖励的市场),按个数从多到少。
 */
export function yieldCategoryOptions(
  tail: readonly TailRow[],
  sums: readonly SumRow[],
  span: TailSpan,
  rewards: readonly RewardRow[] = [],
): { key: string; markets: number }[] {
  const by = new Map<string, number>();
  const add = (category: string | null) => {
    const key = filterCatKey(category);
    by.set(key, (by.get(key) ?? 0) + 1);
  };
  for (const r of tail) if (inTailSpan(r, span)) add(r.category);
  for (const s of sums) add(s.category);
  for (const r of rewards) add(r.category);
  return [...by.entries()]
    .map(([key, n]) => ({ key, markets: n }))
    .sort((a, b) => b.markets - a.markets || a.key.localeCompare(b.key));
}

/* ---------------------------------------------------------------- 指标 */

export interface YieldKpis {
  tail: number;
  /** 其中正在结算的(挑战期、被质疑、UMA 投票)。 */
  settling: number;
  /** 年化不低于 10% 的。 */
  apr10: number;
  /** 负风险事件的组数,其中每个结果的买一、卖一都有的。 */
  sets: number;
  complete: number;
  /** 扣费以后还有偏离的组,和最大的那个偏离(美元)。 */
  edged: number;
  bestEdge: number | null;
  bestTitle: string | null;
}

export function yieldKpis(
  tail: readonly TailRow[],
  sums: readonly SumRow[],
): YieldKpis {
  let edged = 0;
  let bestEdge: number | null = null;
  let bestTitle: string | null = null;
  for (const s of sums) {
    const best = sumEdges(s).best;
    if (best == null) continue;
    if (best > 0) edged++;
    if (bestEdge == null || best > bestEdge) {
      bestEdge = best;
      bestTitle = s.title;
    }
  }
  return {
    tail: tail.length,
    settling: tail.filter((r) => r.settle != null).length,
    apr10: tail.filter((r) => r.apr != null && r.apr >= 0.1).length,
    sets: sums.length,
    complete: sums.filter((s) => s.quoted === s.markets).length,
    edged,
    bestEdge,
    bestTitle,
  };
}

/* ---------------------------------------------------------------- 地址栏 */

export interface YieldQuery {
  end: TailSpan;
  /** null = 默认排序(年化从高到低)。 */
  sort: SortState | null;
  /** null = 加总表的默认排序(扣费后的偏离从大到小)。 */
  sumSort: SortState | null;
  /** null = 持仓奖励表的默认排序(24h 成交从大到小)。 */
  rewardSort: SortState | null;
}

export const DEFAULT_YIELD_QUERY: YieldQuery = {
  end: DEFAULT_TAIL_SPAN,
  sort: null,
  sumSort: null,
  rewardSort: null,
};

export const TAIL_SORT_KEYS = [
  "title",
  "lead",
  "entry",
  "ret",
  "secs",
  "apr",
  "reward",
  "depth",
  "vol24",
  "liq",
] as const;
export const DEFAULT_TAIL_SORT: SortState = { key: "apr", dir: "desc" };

export const SUM_SORT_KEYS = [
  "title",
  "ask",
  "bid",
  "best",
  "mid",
  "lead",
  "vol24",
  "oi",
  "endTs",
] as const;
export const DEFAULT_SUM_SORT: SortState = { key: "best", dir: "desc" };

export const REWARD_SORT_KEYS = [
  "title",
  "price",
  "spread",
  "payback",
  "vol24",
  "liq",
  "endTs",
] as const;
export const DEFAULT_REWARD_SORT: SortState = { key: "vol24", dir: "desc" };

function parseSort(
  p: URLSearchParams,
  keyParam: string,
  dirParam: string,
  keys: readonly string[],
): SortState | null {
  const key = p.get(keyParam);
  if (!key || !keys.includes(key)) return null;
  return { key, dir: p.get(dirParam) === "asc" ? "asc" : "desc" };
}

/** 读地址栏里这一页自己的那几样;每个参数都验过,认不出来的回到默认。 */
export function parseYieldQuery(search: string): YieldQuery {
  const p = new URLSearchParams(search);
  const raw = p.get(YIELD_PARAM.end);
  const end = (TAIL_SPANS as readonly string[]).includes(raw ?? "")
    ? (raw as TailSpan)
    : DEFAULT_TAIL_SPAN;
  return {
    end,
    sort: parseSort(p, YIELD_PARAM.sort, YIELD_PARAM.dir, TAIL_SORT_KEYS),
    sumSort: parseSort(
      p,
      YIELD_PARAM.sumSort,
      YIELD_PARAM.sumDir,
      SUM_SORT_KEYS,
    ),
    rewardSort: parseSort(
      p,
      YIELD_PARAM.rewardSort,
      YIELD_PARAM.rewardDir,
      REWARD_SORT_KEYS,
    ),
  };
}

const sameSort = (a: SortState | null, b: SortState): boolean =>
  a != null && a.key === b.key && a.dir === b.dir;

/** 写回地址栏的那几样;等于默认的不写。 */
export function yieldQueryEntries(q: YieldQuery): [string, string | null][] {
  const sort = q.sort && !sameSort(q.sort, DEFAULT_TAIL_SORT) ? q.sort : null;
  const sumSort =
    q.sumSort && !sameSort(q.sumSort, DEFAULT_SUM_SORT) ? q.sumSort : null;
  const rewardSort =
    q.rewardSort && !sameSort(q.rewardSort, DEFAULT_REWARD_SORT)
      ? q.rewardSort
      : null;
  return [
    [YIELD_PARAM.end, q.end === DEFAULT_TAIL_SPAN ? null : q.end],
    [YIELD_PARAM.sort, sort?.key ?? null],
    [YIELD_PARAM.dir, sort?.dir ?? null],
    [YIELD_PARAM.sumSort, sumSort?.key ?? null],
    [YIELD_PARAM.sumDir, sumSort?.dir ?? null],
    [YIELD_PARAM.rewardSort, rewardSort?.key ?? null],
    [YIELD_PARAM.rewardDir, rewardSort?.dir ?? null],
  ];
}

/* ---------------------------------------------------------------- 加总表的一格 */

/** 扣费后大的那一边是买齐还是卖齐;两边都算不出是 null。/events 的加总一列也用它。 */
export function bestSide(s: SumQuotes): "buy" | "sell" | null {
  const e = sumEdges(s);
  if (e.best == null) return null;
  if (e.buyNet == null) return "sell";
  if (e.sellNet == null) return "buy";
  return e.buyNet >= e.sellNet ? "buy" : "sell";
}
