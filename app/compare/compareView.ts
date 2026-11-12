// 跨平台价差(/compare,Coinglass 方向第五期 G18,2026-11-12)的页面模型:纯函数,有测试
// (./compareView.test.ts)。读取层是 lib/compareBoard.ts,口径和行的形状在 lib/compareRules.ts;
// 这里只做页面的事:价差大小、两边都有挂单、品类和自选这几样筛选,品类下拉的选项,地址栏里
// 这一页自己的参数,几个排序键。

import {
  bothTwoSided,
  COMPARE_PARAM,
  GAP_FLOORS,
  meetsGapFloor,
  type CompareRow,
  type GapFloor,
} from "../../lib/compareRules";
import { filterCatKey, matchesFilterCat } from "../../lib/siteFilterRules";
import type { SortDir, SortState } from "../table/tableModel";

/* ---------------------------------------------------------------- 筛选 */

/** 这一页自己的两样筛选:价差至少多少、只看两边都有挂单的。 */
export interface CompareOwnFilter {
  gap: GapFloor;
  both: boolean;
}

export function inOwnFilter(r: CompareRow, f: CompareOwnFilter): boolean {
  if (f.both && !bothTwoSided(r)) return false;
  return meetsGapFloor(r, f.gap);
}

/** 品类(null = 全部,品类是 Polymarket 的)和自选(null = 不按自选筛)。 */
export interface CompareScope {
  cat: string | null;
  watch: ReadonlySet<string> | null;
}

export function inCompareScope(r: CompareRow, scope: CompareScope): boolean {
  if (scope.watch && !scope.watch.has(r.conditionId)) return false;
  return matchesFilterCat(r.category, scope.cat);
}

/**
 * 筛选条品类下拉的选项:这一页自己的筛选(价差、两边都有挂单)之后列得出来的结果对,按个数
 * 从多到少。
 */
export function compareCategoryOptions(
  rows: readonly CompareRow[],
  f: CompareOwnFilter,
): { key: string; markets: number }[] {
  const by = new Map<string, number>();
  for (const r of rows) {
    if (!inOwnFilter(r, f)) continue;
    const key = filterCatKey(r.category);
    by.set(key, (by.get(key) ?? 0) + 1);
  }
  return [...by.entries()]
    .map(([key, n]) => ({ key, markets: n }))
    .sort((a, b) => b.markets - a.markets || a.key.localeCompare(b.key));
}

/* ---------------------------------------------------------------- 一格 */

/**
 * 「结果」那一格写什么:两个结果的市场写结果名;Yes/No 市场写问题本身,问题就是事件名时
 * (事件里只有这一个市场)写「Yes」,免得和左边那一格重复。
 */
export function sideLabel(
  r: Pick<CompareRow, "kind" | "label" | "eventTitle">,
): string {
  if (r.kind === "question" && r.label === r.eventTitle) return "Yes";
  return r.label;
}

const normLabel = (s: string): string =>
  s.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * 「结果」那一格的第二行:配上的 Kalshi 市场叫什么(没有名字写票号)。和第一行一样(不分大小写
 * 和空白)时返回 null,页面写「Kalshi 同名」,免得同一个词上下各写一遍。
 */
export function kalshiSideLabel(
  r: Pick<
    CompareRow,
    "kind" | "label" | "eventTitle" | "kalshiLabel" | "ticker"
  >,
): string | null {
  const k = r.kalshiLabel ?? r.ticker;
  return normLabel(k) === normLabel(sideLabel(r)) ? null : k;
}

/** 两边的截止差这么多以上(1 天),「截止」那一格才把 Kalshi 的也写上。 */
export const CLOSE_DIFF_SEC = 86_400;

export function closeDiffers(
  r: Pick<CompareRow, "endTs" | "closeTs">,
): boolean {
  return (
    r.endTs != null &&
    r.closeTs != null &&
    Math.abs(r.endTs - r.closeTs) >= CLOSE_DIFF_SEC
  );
}

/* ---------------------------------------------------------------- 地址栏 */

export interface CompareQuery extends CompareOwnFilter {
  /** null = 默认排序(Polymarket 事件的 24h 成交从大到小)。 */
  sort: SortState | null;
}

export const DEFAULT_COMPARE_QUERY: CompareQuery = {
  gap: 0,
  both: false,
  sort: null,
};

export const COMPARE_SORT_KEYS = [
  "event",
  "label",
  "pm",
  "kalshi",
  "gap",
  "eventVol",
  "pmVol",
  "kalshiVol",
  "kalshiOi",
  "end",
  "match",
] as const;
export const DEFAULT_COMPARE_SORT: SortState = {
  key: "eventVol",
  dir: "desc",
};

/** 地址栏里的价差档写成美分(gap=5 是 5¢ 以上);认不出来的回到「全部」。 */
function parseGap(raw: string | null): GapFloor {
  if (raw == null) return 0;
  const cents = Number(raw);
  if (!Number.isFinite(cents)) return 0;
  return GAP_FLOORS.find((f) => Math.abs(f * 100 - cents) < 1e-6) ?? 0;
}

/** 读地址栏里这一页自己的那几样;每个参数都验过,认不出来的回到默认。 */
export function parseCompareQuery(search: string): CompareQuery {
  const p = new URLSearchParams(search);
  const key = p.get(COMPARE_PARAM.sort);
  const dir: SortDir = p.get(COMPARE_PARAM.dir) === "asc" ? "asc" : "desc";
  return {
    gap: parseGap(p.get(COMPARE_PARAM.gap)),
    both: p.get(COMPARE_PARAM.both) === "1",
    sort:
      key && (COMPARE_SORT_KEYS as readonly string[]).includes(key)
        ? { key, dir }
        : null,
  };
}

/** 写回地址栏的那几样;等于默认的不写。 */
export function compareQueryEntries(
  q: CompareQuery,
): [string, string | null][] {
  const sort =
    q.sort &&
    !(
      q.sort.key === DEFAULT_COMPARE_SORT.key &&
      q.sort.dir === DEFAULT_COMPARE_SORT.dir
    )
      ? q.sort
      : null;
  return [
    [COMPARE_PARAM.gap, q.gap === 0 ? null : String(Math.round(q.gap * 100))],
    [COMPARE_PARAM.both, q.both ? "1" : null],
    [COMPARE_PARAM.sort, sort?.key ?? null],
    [COMPARE_PARAM.dir, sort?.dir ?? null],
  ];
}
