import type {
  CategorySettled,
  CategoryStat,
} from "../../lib/categoryBoard";
import {
  siteFilterEntries,
  type FilterDim,
  type SiteFilter,
} from "../../lib/siteFilterRules";
import type { PanelScope } from "../home/overviewView";

// 品类看板两页的页面逻辑:纯函数,有测试。数是 lib/categoryBoard.ts 算好的,这里只管把它们
// 变成页面要摆的样子(变化、占比、二级品类的行、切换条、成本那一格怎么写、链接带什么)。
// 从 lib 只拿类型和不带依赖的函数:这个文件会打进浏览器的包。

/** 变化:(现在 − 参照) ÷ 参照;任何一边没有读数、参照不是正数,是 null。 */
export function changeOf(
  cur: number | null,
  ref: number | null,
): number | null {
  if (cur == null || ref == null || ref <= 0) return null;
  return (cur - ref) / ref;
}

/** 占比:这一份 ÷ 合计;任何一边没有读数、合计不是正数,是 null。 */
export function shareOf(
  part: number | null,
  total: number | null,
): number | null {
  if (part == null || total == null || total <= 0) return null;
  return part / total;
}

/** 品类页读全局筛选的哪几样:品类是地址定的,「只看自选」这一页没有。 */
export const CATEGORY_PAGE_DIMS: readonly FilterDim[] = ["win", "min"];
/** 指向总表、日历的链接带哪几样。 */
const LINK_DIMS: readonly FilterDim[] = ["cat", "win", "min"];

/**
 * 品类页借首页那几块时,「看全部」的链接要带的参数:这个品类,加上筛选条现在的时间窗、
 * 最小金额(没写的就是默认)。打开总表的人看到的还是这个品类、这个时间窗。
 */
export function categoryScope(key: string, f: SiteFilter): PanelScope {
  return {
    links: siteFilterEntries({ ...f, cat: key, watch: false }, LINK_DIMS),
  };
}

/** 品类页上 /api/overview 带的参数:这个品类,和筛选条上的时间窗、最小金额。 */
export function overviewQuery(key: string, f: SiteFilter): string {
  const qs = new URLSearchParams();
  for (const [k, v] of categoryScope(key, f).links) {
    if (v != null && v !== "") qs.set(k, v);
  }
  return `?${qs.toString()}`;
}

/** 品类页手上的那一份是不是现在这组筛选的(换了时间窗、新的还没回来时不是)。 */
export const pageFilter = (key: string, f: SiteFilter): SiteFilter => ({
  ...f,
  cat: key,
  watch: false,
});

/** 二级品类那一块的一行。 */
export interface SubRow {
  /** gamma 的二级标签;'' = 上游没给二级。 */
  name: string;
  markets: number;
  vol24: number | null;
  /** 占这个品类 24h 成交的比例。 */
  share: number | null;
  /** 和 24 小时前那个整点比。 */
  change: number | null;
}

export function subRows(stat: CategoryStat): SubRow[] {
  return stat.subs.map((s) => ({
    name: s.name,
    markets: s.markets,
    vol24: s.vol24,
    share: shareOf(s.vol24, stat.vol24),
    change: changeOf(s.vol24, s.vol24Ref),
  }));
}

/** 值得摆一块二级品类:至少分成了两组(没给二级的那一组也算一组)。 */
export const hasSubs = (stat: CategoryStat): boolean => stat.subs.length >= 2;

/** 品类表一行底下列几个二级品类。 */
export const SUBS_IN_ROW = 3;

/** 品类表一行底下的二级品类:成交最大的几个,不含没给二级的那一组。 */
export function topSubs(stat: CategoryStat, n = SUBS_IN_ROW): string[] {
  return stat.subs
    .filter((s) => s.name !== "")
    .slice(0, n)
    .map((s) => s.name);
}

/**
 * 品类切换条:品类表里的品类(按 24h 成交排)。地址里这个品类这一轮快照里没有市场、
 * 不在表里的时候,把它放在最后,免得切换条上找不到自己在哪。
 */
export function switchItems(
  rows: readonly { key: string; slug: string }[],
  current: { key: string; slug: string } | null,
): { key: string; slug: string; current: boolean }[] {
  const out = rows.map((r) => ({
    key: r.key,
    slug: r.slug,
    current: current != null && r.key === current.key,
  }));
  if (current && !out.some((r) => r.current)) {
    out.push({ key: current.key, slug: current.slug, current: true });
  }
  return out;
}

/**
 * 近期结算一行的输家成本那一格:
 *   exact    名单没满、每个人都查得到成本:这就是输的一边的全部成本。
 *   atLeast  名单满了(只是前 100 名)或者有人查不到成本:只是下限。
 *   none     名单没读到,或者一个人的成本都查不到。
 */
export type SettledCost =
  | { kind: "exact" | "atLeast"; usd: number }
  | { kind: "none" };

export function settledCost(r: CategorySettled): SettledCost {
  if (r.holders == null || r.cost == null) return { kind: "none" };
  return { kind: r.costComplete ? "exact" : "atLeast", usd: r.cost };
}

/**
 * 结算记录里近 7 天缺的那几段,和「记录从哪天开始」:各说一句,没缺就是空的。整段在窗口
 * 以前的不说,跨着窗口开头的从窗口开头算起。
 */
export function settledCoverage(
  since: number | null,
  gaps: readonly { from: number; to: number }[],
  fromSec: number,
): { startsLate: number | null; gaps: { from: number; to: number }[] } {
  return {
    startsLate: since != null && since > fromSec ? since : null,
    gaps: gaps
      .filter((g) => g.to > fromSec)
      .map((g) => ({ from: Math.max(g.from, fromSec), to: g.to })),
  };
}
