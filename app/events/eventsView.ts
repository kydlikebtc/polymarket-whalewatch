// 事件总表(/events)的页面模型:纯函数,有测试(./eventsView.test.ts)。读取层是
// lib/eventsBoard.ts;这里只做页面的事:品类、自选和搜索词的筛选,品类下拉的选项,表上方
// 的指标,地址栏里这一页自己的参数。

import type { EventRow } from "../../lib/eventsBoard";
import { marketMatchesTokens } from "../../lib/searchRules";
import { filterCatKey, matchesFilterCat } from "../../lib/siteFilterRules";
import { sumEdges } from "../../lib/yieldRules";
import { queryTokens, QUERY_MAX_LEN } from "../markets/marketsView";
import type { SortState } from "../table/tableModel";

export { QUERY_MAX_LEN };

/* ---------------------------------------------------------------- 筛选 */

/** 全局筛选里筛行的那两样:品类(null = 全部)和自选(null = 不按自选筛)。 */
export interface EventsScope {
  cat: string | null;
  watch: ReadonlySet<string> | null;
}

/**
 * 搜索词:和 /markets、顶栏搜索是同一条(lib/searchRules.ts)。每个词都要出现在事件名、
 * slug、表里市场的标题或领先的结果名里;0x 开头、后面至少 4 位的词也可以是表里某个市场
 * conditionId 的开头。
 */
function matchesTokens(e: EventRow, tokens: readonly string[]): boolean {
  return tokens.every(
    (tok) =>
      marketMatchesTokens(e.hay, "", [tok]) ||
      e.cids.some((c) => marketMatchesTokens("", c, [tok])),
  );
}

/** 表里这一刻显示哪些事件(顺序不变,排序归表格组件)。自选:表里有一个自选的市场就算。 */
export function filterEvents(
  events: readonly EventRow[],
  q: string,
  scope: EventsScope,
): EventRow[] {
  const tokens = queryTokens(q);
  return events.filter((e) => {
    if (!matchesFilterCat(e.category, scope.cat)) return false;
    if (scope.watch != null && !e.cids.some((c) => scope.watch?.has(c))) {
      return false;
    }
    return tokens.length === 0 || matchesTokens(e, tokens);
  });
}

/**
 * 筛选条品类下拉的选项:每个品类有几个事件,按 24h 成交合计从大到小(和首页、/markets 的
 * 下拉同一个排法)。不看搜索词和自选,免得选项随着打字跳来跳去。
 */
export function eventCategoryOptions(
  events: readonly EventRow[],
): { key: string; markets: number }[] {
  const by = new Map<string, { n: number; vol: number }>();
  for (const e of events) {
    const key = filterCatKey(e.category);
    const a = by.get(key) ?? { n: 0, vol: 0 };
    a.n += 1;
    a.vol += e.vol24 ?? 0;
    by.set(key, a);
  }
  return [...by.entries()]
    .sort((a, b) => b[1].vol - a[1].vol || a[0].localeCompare(b[0]))
    .map(([key, a]) => ({ key, markets: a.n }));
}

/* ---------------------------------------------------------------- 指标 */

export interface EventsKpis {
  events: number;
  negRisk: number;
  /** 合计只加有读数的事件;一个读数都没有是 null(显示成「—」,不是 $0)。 */
  vol24: number | null;
  oi: number | null;
  /** 有未平仓量读数的事件个数。 */
  oiEvents: number;
  /** 有整组加总读数的负风险事件,其中扣费以后还有偏离的,和最大的那个偏离(美元)。 */
  sums: number;
  edged: number;
  bestEdge: number | null;
}

/** 表上方那一排指标:对表里显示的这一批事件算,和下面的表永远是同一批。 */
export function eventsKpis(events: readonly EventRow[]): EventsKpis {
  const k: EventsKpis = {
    events: events.length,
    negRisk: 0,
    vol24: null,
    oi: null,
    oiEvents: 0,
    sums: 0,
    edged: 0,
    bestEdge: null,
  };
  for (const e of events) {
    if (e.negRisk) k.negRisk += 1;
    if (e.vol24 != null) k.vol24 = (k.vol24 ?? 0) + e.vol24;
    if (e.oi != null) {
      k.oi = (k.oi ?? 0) + e.oi;
      k.oiEvents += 1;
    }
    if (!e.sum) continue;
    k.sums += 1;
    const best = sumEdges(e.sum).best;
    if (best == null) continue;
    if (best > 0) k.edged += 1;
    if (k.bestEdge == null || best > k.bestEdge) k.bestEdge = best;
  }
  return k;
}

/* ---------------------------------------------------------------- 地址栏 */

export interface EventsQuery {
  /** 搜索词。 */
  q: string;
  /** null = 默认排序(事件 24h 成交从大到小)。 */
  sort: SortState | null;
}

export const DEFAULT_EVENTS_QUERY: EventsQuery = { q: "", sort: null };

export const EVENT_SORT_KEYS = [
  "title",
  "markets",
  "lead",
  "edge",
  "vol24",
  "oi",
  "liq",
  "endTs",
] as const;
export const DEFAULT_EVENT_SORT: SortState = { key: "vol24", dir: "desc" };

/** 读地址栏里这一页自己的那几样;每个参数都验过,认不出来的回到默认。 */
export function parseEventsQuery(search: string): EventsQuery {
  const p = new URLSearchParams(search);
  const key = p.get("sort");
  const sort: SortState | null =
    key != null && (EVENT_SORT_KEYS as readonly string[]).includes(key)
      ? { key, dir: p.get("dir") === "asc" ? "asc" : "desc" }
      : null;
  return {
    q: (p.get("q") ?? "").trim().slice(0, QUERY_MAX_LEN),
    sort,
  };
}

/** 写回地址栏的那几样(页面把全局筛选的接在后面);等于默认的不写。 */
export function eventsQueryEntries(q: EventsQuery): [string, string | null][] {
  const sort =
    q.sort &&
    !(
      q.sort.key === DEFAULT_EVENT_SORT.key &&
      q.sort.dir === DEFAULT_EVENT_SORT.dir
    )
      ? q.sort
      : null;
  return [
    ["q", q.q.trim() === "" ? null : q.q.trim()],
    ["sort", sort?.key ?? null],
    ["dir", sort && sort.dir === "asc" ? "asc" : null],
  ];
}
