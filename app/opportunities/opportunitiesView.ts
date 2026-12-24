import { onePerEvent } from "../../lib/liveMarkets";
import {
  OPP_PRESETS,
  type OppMarket,
  type OppPreset,
  type OpportunitiesBoard,
} from "../../lib/opportunities";
import { PRESET_URL_PARAM } from "../../lib/savedScreensRules";
import { filterCatKey, matchesFilterCat } from "../../lib/siteFilterRules";

// 机会榜(T13)页面的纯函数:地址栏、筛选、品类下拉。有测试。

export const DEFAULT_PRESET: OppPreset = "smartBuying";

/** 地址栏里预设的写法(短、读得懂)。 */
// 和保存的筛选(T14,lib/savedScreensRules.ts)共用一份。
export const PRESET_PARAM: Record<OppPreset, string> = PRESET_URL_PARAM;

export function parsePreset(search: string): OppPreset {
  const raw = new URLSearchParams(search).get("p");
  const hit = OPP_PRESETS.find((p) => PRESET_PARAM[p] === raw);
  return hit ?? DEFAULT_PRESET;
}

/** 等于默认的不写。 */
export function presetEntries(p: OppPreset): [string, string][] {
  return p === DEFAULT_PRESET ? [] : [["p", PRESET_PARAM[p]]];
}

export interface OppScope {
  cat: string | null;
  min: number;
  watch: ReadonlySet<string> | null;
}

/** 表里的一行:more 是同一场比赛、同一个事件里另外还有几个市场也够得上这张表。 */
export type OppListed<T> = T & { more: number };

/**
 * 一个预设的行按品类、最小金额、自选筛,再每场只留一行(接口给的行按这个预设的读数排好了,
 * 留的是最靠前的那个)。先筛后并:自选里只有其中一个市场时,留下的就是它。
 */
export function filterOpp<T extends OppMarket>(
  rows: readonly T[],
  scope: OppScope,
  amount: (r: T) => number | null,
): OppListed<T>[] {
  return onePerEvent(
    rows.filter((r) => {
      if (!matchesFilterCat(r.category, scope.cat)) return false;
      if (scope.watch && !scope.watch.has(r.conditionId)) return false;
      const a = amount(r);
      return a == null || a >= scope.min;
    }),
  );
}

/** 品类下拉:四个预设里出现过的市场,按市场数排。 */
export function oppCategoryOptions(
  board: OpportunitiesBoard,
): { key: string; markets: number }[] {
  const seen = new Map<string, string | null>();
  for (const list of [
    board.smartBuying,
    board.smartVsOutside,
    board.tailYield,
    board.follow,
  ] as readonly OppMarket[][]) {
    for (const r of list) seen.set(r.conditionId, r.category);
  }
  const by = new Map<string, number>();
  for (const c of seen.values()) {
    const k = filterCatKey(c);
    by.set(k, (by.get(k) ?? 0) + 1);
  }
  return [...by.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([key, markets]) => ({ key, markets }));
}

/** 预设按钮上的个数(筛完以后)。 */
export function presetCounts(
  board: OpportunitiesBoard,
  scope: OppScope,
): Record<OppPreset, number> {
  return {
    smartBuying: filterOpp(board.smartBuying, scope, (r) => r.netUsd).length,
    smartVsOutside: filterOpp(board.smartVsOutside, scope, (r) => r.smartNetUsd)
      .length,
    tailYield: filterOpp(board.tailYield, scope, () => null).length,
    follow: filterOpp(board.follow, scope, () => null).length,
  };
}
