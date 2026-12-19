// 流动性奖励看板（/rewards，Z4，2026-12-18）的页面模型：纯函数，有测试（./rewardsView.test.ts）。读取层是
// lib/rewardsBoard.ts；这里只做页面的事：品类和自选两样筛选、品类下拉的选项、筛出来的合计、地址栏里这一页
// 自己的参数、几个数的写法、估算为什么没显示。

import { DASH, count } from "../format";
import {
  DEFAULT_REWARDS_MIN,
  parseRewardsMin,
  type RewardBoardRow,
  type RewardsBoard,
  type RewardsMin,
} from "../../lib/rewardsBoard";
import {
  REWARDS_CHECK_MIN_N,
  REWARDS_THIN_SHARE,
} from "../../lib/rewardsEstimate";
import { filterCatKey, matchesFilterCat } from "../../lib/siteFilterRules";
import type { SortDir, SortState } from "../table/tableModel";

/* ---------------------------------------------------------------- 筛选 */

/** 品类（null = 全部，品类是 Polymarket 的）和自选（null = 不按自选筛）。 */
export interface RewardsScope {
  cat: string | null;
  watch: ReadonlySet<string> | null;
}

export function inRewardsScope(
  r: Pick<RewardBoardRow, "conditionId" | "category">,
  scope: RewardsScope,
): boolean {
  if (scope.watch && !scope.watch.has(r.conditionId)) return false;
  return matchesFilterCat(r.category, scope.cat);
}

/** 筛选条品类下拉的选项：这一份里每个品类几个市场，从多到少。 */
export function rewardsCategoryOptions(
  rows: readonly Pick<RewardBoardRow, "category">[],
): { key: string; markets: number }[] {
  const by = new Map<string, number>();
  for (const r of rows) {
    const key = filterCatKey(r.category);
    by.set(key, (by.get(key) ?? 0) + 1);
  }
  return [...by.entries()]
    .map(([key, markets]) => ({ key, markets }))
    .sort((a, b) => b.markets - a.markets || a.key.localeCompare(b.key));
}

export interface RewardsStats {
  markets: number;
  /** 每天的奖励合计（美元）。 */
  totalRate: number;
  /** 上游竞争度是 0 的市场数和它们每天的奖励合计。 */
  zeroComp: number;
  zeroCompRate: number;
  /** 有估算的市场数。 */
  withEst: number;
}

/** 表里这一批行的合计（跟着筛选走）。 */
export function rewardsStats(
  rows: readonly Pick<RewardBoardRow, "rate" | "competitiveness" | "est">[],
): RewardsStats {
  const s: RewardsStats = {
    markets: rows.length,
    totalRate: 0,
    zeroComp: 0,
    zeroCompRate: 0,
    withEst: 0,
  };
  for (const r of rows) {
    s.totalRate += r.rate;
    if (r.competitiveness === 0) {
      s.zeroComp += 1;
      s.zeroCompRate += r.rate;
    }
    if (r.est) s.withEst += 1;
  }
  return s;
}

/**
 * 估算为什么显示 / 没显示：shown 显示着；unread 还没读过盘口；few 两样都有读数的市场不够 30 个；low 排名相关
 * 不到门槛；stale 门槛过了，但那一轮盘口读数太旧。
 */
export type EstimateReason = "shown" | "unread" | "few" | "low" | "stale";

export function estimateReason(
  b: Pick<RewardsBoard, "estimate" | "check">,
): EstimateReason {
  if (b.estimate) return "shown";
  const c = b.check;
  if (!c) return "unread";
  if (c.passed) return "stale";
  if (c.n < REWARDS_CHECK_MIN_N || c.rho == null) return "few";
  return "low";
}

/* ---------------------------------------------------------------- 写法 */

const trimZero = (s: string): string => s.replace(/\.0+$/, "");

/** 每天多少美元：「$1,234」「$12.5」「$3」「$0.42」。 */
export function dailyUsd(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return DASH;
  if (v < 1) return `$${v.toFixed(2)}`;
  if (v < 100) return `$${trimZero(v.toFixed(1))}`;
  return `$${count(v)}`;
}

/** 年化（1 = 100%）：「11,390%」「45%」「3.4%」「0%」。 */
export function aprText(apr: number | null | undefined): string {
  if (apr == null || !Number.isFinite(apr)) return DASH;
  const pct = apr * 100;
  if (pct === 0) return "0%";
  if (pct >= 10) return `${count(pct)}%`;
  return `${pct.toFixed(1)}%`;
}

/** 估算的两张单占全体计分的比例：「59%」「4.2%」「0.3%」「<0.1%」。 */
export function shareText(share: number | null | undefined): string {
  if (share == null || !Number.isFinite(share)) return DASH;
  const pct = share * 100;
  if (pct === 0) return "0%";
  if (pct < 0.1) return "<0.1%";
  if (pct >= 10) return `${Math.round(pct)}%`;
  return `${trimZero(pct.toFixed(1))}%`;
}

/**
 * 盘口薄：估算的两张单会占全体计分的一半以上。按写出来的整数百分比判，免得写着「50%」却没有标记。
 */
export const isThinBook = (share: number | null | undefined): boolean =>
  share != null &&
  Number.isFinite(share) &&
  Math.round(share * 100) >= Math.round(REWARDS_THIN_SHARE * 100);

/** 美分：「3.5¢」「1¢」「0.1¢」。 */
export function centsText(c: number | null | undefined): string {
  if (c == null || !Number.isFinite(c)) return DASH;
  return `${trimZero((Math.round(c * 10) / 10).toFixed(1))}¢`;
}

/** 上游的竞争度：「1,234」「116.2」「1.78」「0」。 */
export function compText(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return DASH;
  if (v === 0) return "0";
  if (v >= 1000) return count(v);
  if (v >= 10) return v.toFixed(1);
  return v.toFixed(2);
}

/* ---------------------------------------------------------------- 地址栏 */

/** 这一页自己的参数。每日奖励的档叫 reward：min 是全局筛选「最小金额」的名字。 */
export const REWARDS_PARAM = {
  min: "reward",
  sort: "sort",
  dir: "dir",
} as const;

export interface RewardsQuery {
  min: RewardsMin;
  /** null = 默认排序（每日奖励从高到低）。 */
  sort: SortState | null;
}

export const DEFAULT_REWARDS_QUERY: RewardsQuery = {
  min: DEFAULT_REWARDS_MIN,
  sort: null,
};

export const REWARDS_SORT_KEYS = [
  "market",
  "rate",
  "maxSpread",
  "minSize",
  "comp",
  "estDaily",
  "estApr",
  "spread",
  "price",
  "vol24",
  "end",
] as const;
export const DEFAULT_REWARDS_SORT: SortState = { key: "rate", dir: "desc" };

/** 读地址栏里这一页自己的那几样；认不出来的回到默认。 */
export function parseRewardsQuery(search: string): RewardsQuery {
  const p = new URLSearchParams(search);
  const key = p.get(REWARDS_PARAM.sort);
  const dir: SortDir = p.get(REWARDS_PARAM.dir) === "asc" ? "asc" : "desc";
  return {
    min: parseRewardsMin(p.get(REWARDS_PARAM.min)) ?? DEFAULT_REWARDS_MIN,
    sort:
      key && (REWARDS_SORT_KEYS as readonly string[]).includes(key)
        ? { key, dir }
        : null,
  };
}

/** 写回地址栏的那几样；等于默认的不写。 */
export function rewardsQueryEntries(
  q: RewardsQuery,
): [string, string | null][] {
  const sort =
    q.sort &&
    !(
      q.sort.key === DEFAULT_REWARDS_SORT.key &&
      q.sort.dir === DEFAULT_REWARDS_SORT.dir
    )
      ? q.sort
      : null;
  return [
    [REWARDS_PARAM.min, q.min === DEFAULT_REWARDS_MIN ? null : String(q.min)],
    [REWARDS_PARAM.sort, sort?.key ?? null],
    [REWARDS_PARAM.dir, sort?.dir ?? null],
  ];
}
