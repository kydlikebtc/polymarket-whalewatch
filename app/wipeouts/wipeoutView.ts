import type { WipeoutGap } from "../../lib/settleWipeout";
import type {
  WipeoutBoard,
  WipeoutMarketRow,
  WipeoutSeries,
  WipeoutTotals,
  WipeoutWindow,
} from "../../lib/wipeoutBoard";
import {
  WIPEOUT_PAGE_HOURLY_DAYS,
  WIPEOUT_PAGE_SHORT_HISTORY_SEC,
} from "../../lib/wipeoutRules";
import { marketMatchesTokens } from "../../lib/searchRules";
import {
  FILTER_CAT_OTHER,
  filterCatKey,
  matchesFilterCat,
} from "../../lib/siteFilterRules";
import { queryTokens, QUERY_MAX_LEN } from "../markets/marketsView";
import type { LocalDays } from "../oi/oiView";
import type { SortState } from "../table/tableModel";

export { QUERY_MAX_LEN };

// 结算清零页(/wipeouts)的页面模型:纯函数,有测试。数从 /api/wipeouts(lib/wipeoutBoard.ts)
// 来;这里判断哪些数是下限、按品类和自选筛、按品类加,再把全站一小时一格的读数折成走势图的
// 一段一段(按天的那一档按访客自己的时区分日子,时区由页面传进来),并按记录的范围
// (since、缺口、游标)标出哪几段没记全。

const HOUR = 3600;
const DAY = 86_400;

/* ---------------------------------------------------------------- 下限 */

/** 人数、份额是下限:有名单满了的市场(只算前 100 名),或者有名单没读到的。 */
export const holdersLower = (t: WipeoutTotals): boolean =>
  t.capped > 0 || t.unread > 0;

/** 成本是下限:人数是下限,或者有人查不到建仓成本。 */
export const costLower = (t: WipeoutTotals): boolean =>
  holdersLower(t) || t.costPartial > 0;

/** 这一段的市场没记全:有一截在本站开始记录以前,或者碰到了列表没翻到的一段。 */
export const windowIncomplete = (w: WipeoutWindow): boolean =>
  w.before || w.gaps.length > 0;

/**
 * 结算时刻在这一刻以后的市场可能还没记进来(在等名单,或者还没出现在已结算列表里);它在
 * 时间窗里才给,不在是 null。游标是最旧的那个还没记的市场,都记完了是列表里最新的那一行。
 */
export function fillingFrom(
  b: Pick<WipeoutBoard, "cursor" | "runAt">,
  w: Pick<WipeoutWindow, "from" | "to">,
): number | null {
  const at = b.cursor ?? b.runAt;
  if (at == null || at >= w.to) return null;
  return Math.max(at, w.from);
}

/** 一个市场的人数是下限:名单满了。 */
export const rowHoldersLower = (r: WipeoutMarketRow): boolean => r.capped;

/** 一个市场的成本是下限:名单满了,或者名单上有人查不到成本。 */
export const rowCostLower = (r: WipeoutMarketRow): boolean =>
  r.holders != null && (r.capped || (r.costHolders ?? 0) < r.holders);

/* ---------------------------------------------------------------- 筛选、搜索 */

export interface WipeoutScope {
  cat: string | null;
  /** 只看自选:自选的 conditionId;不筛是 null。 */
  watch: ReadonlySet<string> | null;
}

export function scopedRows(
  rows: readonly WipeoutMarketRow[],
  scope: WipeoutScope,
): WipeoutMarketRow[] {
  return rows.filter(
    (r) =>
      matchesFilterCat(r.category, scope.cat) &&
      (scope.watch == null || scope.watch.has(r.conditionId)),
  );
}

/** 搜索词:和 /markets、顶栏搜索是同一条(lib/searchRules.ts)。 */
export function searchRows(
  rows: readonly WipeoutMarketRow[],
  q: string,
): WipeoutMarketRow[] {
  const tokens = queryTokens(q);
  if (tokens.length === 0) return [...rows];
  return rows.filter((r) => {
    const hay = [r.title, r.eventTitle, r.slug, r.eventSlug]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return marketMatchesTokens(hay, r.conditionId, tokens);
  });
}

/* ---------------------------------------------------------------- 地址栏 */

/** 市场表能按哪几列排(和页面的列 key 一致)。 */
export const WIPEOUT_SORT_KEYS = [
  "market",
  "closed",
  "cost",
  "holders",
  "shares",
  "top",
  "vol",
] as const;

export const DEFAULT_WIPEOUT_SORT: SortState = { key: "cost", dir: "desc" };

export interface WipeoutQuery {
  q: string;
  sort: SortState | null;
}

export const DEFAULT_WIPEOUT_QUERY: WipeoutQuery = { q: "", sort: null };

export function parseWipeoutQuery(search: string): WipeoutQuery {
  const p = new URLSearchParams(search);
  const key = p.get("sort");
  const sort: SortState | null =
    key != null && (WIPEOUT_SORT_KEYS as readonly string[]).includes(key)
      ? { key, dir: p.get("dir") === "asc" ? "asc" : "desc" }
      : null;
  return { q: (p.get("q") ?? "").trim().slice(0, QUERY_MAX_LEN), sort };
}

/** 这一刻按什么排:没点过就是默认(清零成本从大到小)。 */
export const sortOf = (q: WipeoutQuery): SortState =>
  q.sort ?? DEFAULT_WIPEOUT_SORT;

/** 写回地址栏的那几样(页面把全局筛选的接在后面);等于默认的不写。 */
export function wipeoutQueryEntries(
  q: WipeoutQuery,
): [string, string | null][] {
  const s = sortOf(q);
  const def = DEFAULT_WIPEOUT_SORT;
  const sort = s.key === def.key && s.dir === def.dir ? null : s;
  return [
    ["q", q.q.trim() === "" ? null : q.q.trim()],
    ["sort", sort?.key ?? null],
    ["dir", sort && sort.dir === "asc" ? "asc" : null],
  ];
}

/* ---------------------------------------------------------------- 按品类 */

export interface WipeoutCategoryRow {
  /** 筛选里的品类名(没有品类、查不到品类的是 FILTER_CAT_OTHER)。 */
  key: string;
  totals: WipeoutTotals;
  /** 清零成本占全站多少,0–1;全站这一段没有清零成本是 null。 */
  share: number | null;
}

const zeroTotals = (): WipeoutTotals => ({
  markets: 0,
  unread: 0,
  capped: 0,
  costPartial: 0,
  holders: 0,
  shares: 0,
  cost: 0,
  costHolders: 0,
  vol: 0,
});

/** 一个市场加进合计(和读取层 SQL 的口径一样)。 */
export function addRow(t: WipeoutTotals, r: WipeoutMarketRow): void {
  t.markets += 1;
  t.vol += r.vol ?? 0;
  if (r.holders == null) {
    t.unread += 1;
    return;
  }
  if (r.capped) t.capped += 1;
  if ((r.costHolders ?? 0) < r.holders) t.costPartial += 1;
  t.holders += r.holders;
  t.shares += r.shares ?? 0;
  t.cost += r.cost ?? 0;
  t.costHolders += r.costHolders ?? 0;
}

/** 这些市场的合计。 */
export function totalsOfRows(rows: readonly WipeoutMarketRow[]): WipeoutTotals {
  const t = zeroTotals();
  for (const r of rows) addRow(t, r);
  return t;
}

/**
 * 市场按品类加,按清零成本从大到小,一样大按人数、市场数,再按名字。share 的分母是时间窗
 * 的全站合计,所以各品类加起来就是 100%(市场表没截断的时候)。
 */
export function categoryRows(
  rows: readonly WipeoutMarketRow[],
  site: WipeoutTotals | null,
): WipeoutCategoryRow[] {
  const by = new Map<string, WipeoutTotals>();
  for (const r of rows) {
    const key = filterCatKey(r.category);
    let t = by.get(key);
    if (!t) {
      t = zeroTotals();
      by.set(key, t);
    }
    addRow(t, r);
  }
  const total = site?.cost ?? 0;
  return [...by.entries()]
    .map(([key, totals]) => ({
      key,
      totals,
      share: total > 0 ? totals.cost / total : null,
    }))
    .sort(
      (a, b) =>
        b.totals.cost - a.totals.cost ||
        b.totals.holders - a.totals.holders ||
        b.totals.markets - a.totals.markets ||
        a.key.localeCompare(b.key),
    );
}

/** 筛选条品类下拉的选项:每个品类这一段结算了几个市场,和品类表同序。 */
export function categoryOptions(
  rows: readonly WipeoutMarketRow[],
): { key: string; markets: number }[] {
  return categoryRows(rows, null).map((r) => ({
    key: r.key,
    markets: r.totals.markets,
  }));
}

/* ---------------------------------------------------------------- 走势图 */

/** 走势图的几档区间。「全部」等本站记录超过按小时的那一份(30 天)以后才有。 */
export const WIPEOUT_CHART_RANGES = ["1d", "7d", "30d", "all"] as const;
export type WipeoutChartRange = (typeof WIPEOUT_CHART_RANGES)[number];

type Coverage = Pick<
  WipeoutBoard,
  "since" | "gaps" | "cursor" | "runAt" | "end"
>;

export function wipeoutChartRanges(
  b: Pick<WipeoutBoard, "daily">,
): WipeoutChartRange[] {
  const long = (b.daily?.markets.length ?? 0) > WIPEOUT_PAGE_HOURLY_DAYS;
  return WIPEOUT_CHART_RANGES.filter((r) => r !== "all" || long);
}

/** 默认看哪一档:平常是近 7 天;刚开始记录(不满 3 天)时是近 24 小时。 */
export function defaultWipeoutRange(
  b: Pick<WipeoutBoard, "since" | "end">,
): WipeoutChartRange {
  return b.since == null || b.end - b.since < WIPEOUT_PAGE_SHORT_HISTORY_SEC
    ? "1d"
    : "7d";
}

export type WipeoutPeriodUnit = "hour" | "day" | "utcDay";

export interface WipeoutPeriod {
  t0: number;
  t1: number;
  /**
   * 这一段记下的市场、清零成本、人数。整段都在本站开始记录以前,或者整段都在列表没翻到的
   * 那几段里,是 null(不画柱,不是 0)。
   */
  markets: number | null;
  cost: number | null;
  holders: number | null;
  unread: number;
  capped: number;
  costPartial: number;
  /** 有一截在本站开始记录以前。 */
  before: boolean;
  /** 碰到了列表没翻到的一段。 */
  gap: boolean;
  /** 有一截在游标以后:那以后结算的市场可能还没记进来。 */
  filling: boolean;
  /** 还没过完:最近一轮记录在这一段里。 */
  open: boolean;
}

/** 这一段的柱子只是下限(市场可能没记全),画浅一点。 */
export const isPartial = (p: WipeoutPeriod): boolean =>
  p.markets != null && (p.before || p.gap || p.filling || p.open);

/** 这一段的成本是下限:没记全,或者有名单满了、没读到、有人查不到成本的市场。 */
export const periodCostLower = (p: WipeoutPeriod): boolean =>
  isPartial(p) || p.capped > 0 || p.unread > 0 || p.costPartial > 0;

export interface WipeoutChartModel {
  range: WipeoutChartRange;
  unit: WipeoutPeriodUnit;
  /** 横轴从哪到哪(unix 秒)。 */
  from: number;
  to: number;
  periods: WipeoutPeriod[];
}

const overlap = (a0: number, a1: number, b0: number, b1: number): number =>
  Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

/** [t0, t1) 里本站记了多久(秒):开始记录以后、到 end 为止,减去缺口。 */
function coveredSec(
  c: Coverage,
  t0: number,
  t1: number,
  gaps: readonly WipeoutGap[],
): number {
  if (c.since == null) return 0;
  const a = Math.max(t0, c.since);
  const b = Math.min(t1, c.end);
  if (!(b > a)) return 0;
  let sec = b - a;
  for (const g of gaps) sec -= overlap(a, b, g.from, g.to);
  return sec;
}

function periodOf(
  c: Coverage,
  t0: number,
  t1: number,
  sum: {
    markets: number;
    unread: number;
    capped: number;
    costPartial: number;
    holders: number;
    cost: number;
  } | null,
): WipeoutPeriod {
  const gaps = c.gaps.filter((g) => g.to > t0 && g.from < t1);
  const known = coveredSec(c, t0, t1, gaps) > 0;
  const filledTo = c.cursor ?? c.runAt;
  return {
    t0,
    t1,
    markets: known ? (sum?.markets ?? 0) : null,
    cost: known ? (sum?.cost ?? 0) : null,
    holders: known ? (sum?.holders ?? 0) : null,
    unread: sum?.unread ?? 0,
    capped: sum?.capped ?? 0,
    costPartial: sum?.costPartial ?? 0,
    before: c.since == null || t0 < c.since,
    gap: gaps.length > 0,
    filling: filledTo == null || t1 > filledTo,
    open: t1 > c.end,
  };
}

const cellOf = (s: WipeoutSeries, i: number) => ({
  markets: s.markets[i],
  unread: s.unread[i],
  capped: s.capped[i],
  costPartial: s.costPartial[i],
  holders: s.holders[i],
  cost: s.cost[i],
});

/**
 * 一档区间的柱子,都到 end 为止(最后一根是 end 所在的那一段,还没过完):
 *   1d / 7d:end 所在的那一小时往回 24 / 168 个整点小时,一小时一根。
 *   30d:访客时区的最近 30 天(含 end 所在的那一天),一天一根;一个小时按它开头那一刻
 *        算在哪一天(时差不是整点的时区,一小时会跨日)。
 *   all:按 UTC 日,从第一条记录那一天起。
 * 还没有记录(hourly、daily 是 null)时是 null。
 */
export function wipeoutChartModel(
  board: Coverage & Pick<WipeoutBoard, "hourly" | "daily">,
  range: WipeoutChartRange,
  days: LocalDays,
): WipeoutChartModel | null {
  const { hourly, daily, end } = board;
  if (hourly == null || daily == null) return null;

  if (range === "1d" || range === "7d") {
    const n = range === "1d" ? 24 : 168;
    const last = Math.floor(end / HOUR) * HOUR;
    const from = last - (n - 1) * HOUR;
    const periods: WipeoutPeriod[] = [];
    for (let h = from; h <= last; h += HOUR) {
      const i = (h - hourly.t0) / HOUR;
      const sum =
        i >= 0 && i < hourly.markets.length ? cellOf(hourly, i) : null;
      periods.push(periodOf(board, h, h + HOUR, sum));
    }
    return { range, unit: "hour", from, to: last + HOUR, periods };
  }

  if (range === "30d") {
    const today = days.start(end);
    const from = days.add(today, -(WIPEOUT_PAGE_HOURLY_DAYS - 1));
    const to = days.add(today, 1);
    const acc = new Map<number, ReturnType<typeof cellOf>>();
    for (let i = 0; i < hourly.markets.length; i++) {
      if (hourly.markets[i] === 0) continue;
      const d = days.start(hourly.t0 + i * HOUR);
      const c = cellOf(hourly, i);
      const a = acc.get(d);
      if (!a) {
        acc.set(d, c);
        continue;
      }
      a.markets += c.markets;
      a.unread += c.unread;
      a.capped += c.capped;
      a.costPartial += c.costPartial;
      a.holders += c.holders;
      a.cost += c.cost;
    }
    const periods: WipeoutPeriod[] = [];
    for (let d = from; d < to; d = days.add(d, 1)) {
      periods.push(periodOf(board, d, days.add(d, 1), acc.get(d) ?? null));
    }
    return { range, unit: "day", from, to, periods };
  }

  const periods = daily.markets.map((_, i) => {
    const d = daily.t0 + i * DAY;
    return periodOf(board, d, d + DAY, cellOf(daily, i));
  });
  return {
    range,
    unit: "utcDay",
    from: daily.t0,
    to: daily.t0 + daily.markets.length * DAY,
    periods,
  };
}

export interface WipeoutChartSummary {
  markets: number;
  cost: number;
  holders: number;
  /** 这一段里有市场名单满了、没读到、有人查不到成本,或者有没记全的段:数是下限。 */
  lower: boolean;
  /** 没记全的段有几根(画浅的)。 */
  partial: number;
  /** 清零成本最多的那一段;一根柱都没有是 null。 */
  peak: WipeoutPeriod | null;
}

export function wipeoutChartSummary(m: WipeoutChartModel): WipeoutChartSummary {
  const s: WipeoutChartSummary = {
    markets: 0,
    cost: 0,
    holders: 0,
    lower: false,
    partial: 0,
    peak: null,
  };
  for (const p of m.periods) {
    if (p.markets == null || p.cost == null) continue;
    s.markets += p.markets;
    s.cost += p.cost;
    s.holders += p.holders ?? 0;
    if (periodCostLower(p)) s.lower = true;
    if (isPartial(p)) s.partial += 1;
    if (p.cost > 0 && (s.peak == null || p.cost > (s.peak.cost ?? 0))) {
      s.peak = p;
    }
  }
  return s;
}

/**
 * 按小时的那几档在哪几根柱子下面写日期:访客时区每天 0 点所在的那一小时(时差不是整点的
 * 时区,0 点落在一小时中间)。
 */
export function dayStartTicks(m: WipeoutChartModel, days: LocalDays): number[] {
  if (m.unit !== "hour") return [];
  const out: number[] = [];
  m.periods.forEach((p, i) => {
    if (days.start(p.t1 - 1) >= p.t0) out.push(i);
  });
  return out;
}

/* ---------------------------------------------------------------- 按品类的分段条(图表化 V20) */

/** 分段条上单独上色的品类最多几个(系列色只有 4 个),其余并成一段灰的。 */
export const CAT_SEGMENTS = 4;

export interface CatSegment {
  /** 这一段的品类;并起来的那一段是好几个。 */
  keys: string[];
  cost: number;
  /** 占全站清零成本多少,0–1(和表里那一列同一个分母)。 */
  share: number;
  /** 系列色的序号 1–4;并起来的、「其他」是 null(灰)。 */
  color: number | null;
}

/**
 * 按品类那张表上面的分段条:清零成本最多的前 n 个品类各一段(系列色,按表里的顺序),其余的和
 * 「其他」(查不到品类的)并成最后一段灰的。宽度是占全站的比例:市场表截断时各段加起来不到
 * 100%,剩下的留空,不撑满。全站没有清零成本时没有分段条。
 */
export function categorySegments(
  rows: readonly WipeoutCategoryRow[],
  n = CAT_SEGMENTS,
): CatSegment[] {
  const out: CatSegment[] = [];
  const rest: CatSegment = { keys: [], cost: 0, share: 0, color: null };
  for (const r of rows) {
    if (r.share == null || !(r.totals.cost > 0)) continue;
    if (r.key !== FILTER_CAT_OTHER && out.length < n) {
      out.push({
        keys: [r.key],
        cost: r.totals.cost,
        share: r.share,
        color: out.length + 1,
      });
    } else {
      rest.keys.push(r.key);
      rest.cost += r.totals.cost;
      rest.share += r.share;
    }
  }
  if (rest.keys.length > 0) out.push(rest);
  return out;
}

/** 表里这一行的条用哪个系列色;不在前几段里的是 null(灰)。 */
export function segmentColor(
  segs: readonly CatSegment[],
  key: string,
): number | null {
  return (
    segs.find((s) => s.keys.length === 1 && s.keys[0] === key)?.color ?? null
  );
}
