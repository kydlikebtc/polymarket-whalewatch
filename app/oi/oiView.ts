import type { OiCol, OiGlobal, OiMarketRow, OiSeries } from "../../lib/oiBoard";
import {
  OI_CHART_RANGES,
  OI_MIN_VOLUME_USD,
  OI_PAGE_HOURLY_DAYS,
  OI_PAGE_WINDOW_HOURS,
  OI_READINGS,
  oiReading,
  type OiChartRange,
  type OiReading,
} from "../../lib/oiRules";
import { marketMatchesTokens } from "../../lib/searchRules";
import {
  FILTER_WINDOW_HOURS,
  filterCatKey,
  matchesFilterCat,
  type FilterWindow,
} from "../../lib/siteFilterRules";
import { queryTokens, QUERY_MAX_LEN } from "../markets/marketsView";
import type { SortState } from "../table/tableModel";

export { QUERY_MAX_LEN };

// 未平仓量页(/oi)的页面模型:纯函数,有测试。数从 /api/oi(lib/oiBoard.ts)来;这里按
// 时间窗算每个市场的增减和读法、按品类和自选筛、加出指标和品类表,再把全站读数折成
// 走势图要的线和柱(按天的柱按访客自己的时区分日子,时区由页面传进来)。

/* ---------------------------------------------------------------- 市场 */

/** 这个时间窗在 OI_PAGE_WINDOW_HOURS(也就是每行 win)里排第几。 */
export function windowIndex(win: FilterWindow): number {
  const i = (OI_PAGE_WINDOW_HOURS as readonly number[]).indexOf(
    FILTER_WINDOW_HOURS[win],
  );
  return i < 0 ? 0 : i;
}

export interface OiMove {
  row: OiMarketRow;
  /** N 小时前那根小时线上的读数。 */
  ref: number | null;
  delta: number | null;
  /** delta ÷ ref;ref 不是正数是 null。 */
  pct: number | null;
  /** 这一段的成交(所有成交)。 */
  vol: number | null;
  /** delta ÷ 成交;成交不到 OI_MIN_VOLUME_USD 是 null。 */
  ratio: number | null;
  /** 成交不知道(null)就不判:分不出新钱还是换手。 */
  reading: OiReading | null;
  /** 这一段第一个结果的价格变化(0–1);缺一头是 null。 */
  dPrice: number | null;
}

export function marketMove(row: OiMarketRow, idx: number): OiMove {
  const [ref, vol] = row.win[idx] ?? [null, null];
  const delta = ref == null ? null : row.oi - ref;
  return {
    row,
    ref,
    delta,
    pct: delta != null && ref != null && ref > 0 ? delta / ref : null,
    vol,
    ratio:
      delta != null && vol != null && vol >= OI_MIN_VOLUME_USD
        ? delta / vol
        : null,
    reading: delta != null && vol != null ? oiReading(delta, vol) : null,
    dPrice: row.dp?.[idx] ?? null,
  };
}

export interface OiScope {
  cat: string | null;
  /** 只看自选:自选的 conditionId;不筛是 null。 */
  watch: ReadonlySet<string> | null;
}

export function scopedMoves(
  rows: readonly OiMarketRow[],
  idx: number,
  scope: OiScope,
): OiMove[] {
  const out: OiMove[] = [];
  for (const r of rows) {
    if (!matchesFilterCat(r.category, scope.cat)) continue;
    if (scope.watch != null && !scope.watch.has(r.conditionId)) continue;
    out.push(marketMove(r, idx));
  }
  return out;
}

/**
 * 搜索词:和 /markets、顶栏搜索是同一条(lib/searchRules.ts)。每个词都要出现在标题、事件名
 * 或 slug 里;0x 开头、后面至少 4 位的词也可以是 conditionId 的开头。
 */
export function searchMoves(moves: readonly OiMove[], q: string): OiMove[] {
  const tokens = queryTokens(q);
  if (tokens.length === 0) return [...moves];
  return moves.filter((m) => {
    const r = m.row;
    const hay = [r.title, r.eventTitle, r.slug, r.eventSlug]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return marketMatchesTokens(hay, r.conditionId, tokens);
  });
}

/* ---------------------------------------------------------------- 地址栏 */

/** 市场表能按哪几列排(和页面的列 key 一致)。 */
export const OI_SORT_KEYS = [
  "market",
  "price",
  "oi",
  "delta",
  "pct",
  "vol",
  "ratio",
  "reading",
] as const;
export const DEFAULT_OI_SORT: SortState = { key: "delta", dir: "desc" };

/**
 * 读法那一列按什么排:从大到小是新钱进场、两者都有、只是换手、资金撤出(OI_READINGS 的
 * 顺序),不判的排在最后(DataTable 把 null 一直放在最后)。
 */
export function readingRank(r: OiReading | null): number | null {
  return r == null ? null : OI_READINGS.length - OI_READINGS.indexOf(r);
}

export interface OiQuery {
  q: string;
  sort: SortState | null;
}

export const DEFAULT_OI_QUERY: OiQuery = { q: "", sort: null };

export function parseOiQuery(search: string): OiQuery {
  const p = new URLSearchParams(search);
  const key = p.get("sort");
  const sort: SortState | null =
    key != null && (OI_SORT_KEYS as readonly string[]).includes(key)
      ? { key, dir: p.get("dir") === "asc" ? "asc" : "desc" }
      : null;
  return { q: (p.get("q") ?? "").trim().slice(0, QUERY_MAX_LEN), sort };
}

/** 写回地址栏的那几样(页面把全局筛选的接在后面);等于默认的不写。 */
export function oiQueryEntries(q: OiQuery): [string, string | null][] {
  const sort =
    q.sort &&
    !(q.sort.key === DEFAULT_OI_SORT.key && q.sort.dir === DEFAULT_OI_SORT.dir)
      ? q.sort
      : null;
  return [
    ["q", q.q.trim() === "" ? null : q.q.trim()],
    ["sort", sort?.key ?? null],
    ["dir", sort && sort.dir === "asc" ? "asc" : null],
  ];
}

export type ReadingCounts = Record<OiReading, number>;

const noReadings = (): ReadingCounts =>
  Object.fromEntries(OI_READINGS.map((r) => [r, 0])) as ReadingCounts;

export interface OiTotals {
  markets: number;
  oi: number;
  /** 有 N 小时前读数的市场:几个、那时候加起来多少、增减加起来多少。 */
  matched: number;
  ref: number;
  delta: number;
  readings: ReadingCounts;
}

export function totalsOf(moves: readonly OiMove[]): OiTotals {
  const t: OiTotals = {
    markets: 0,
    oi: 0,
    matched: 0,
    ref: 0,
    delta: 0,
    readings: noReadings(),
  };
  for (const m of moves) {
    t.markets++;
    t.oi += m.row.oi;
    if (m.delta != null && m.ref != null) {
      t.matched++;
      t.ref += m.ref;
      t.delta += m.delta;
    }
    if (m.reading) t.readings[m.reading]++;
  }
  return t;
}

export interface OiCategoryRow extends OiTotals {
  /** 筛选里的品类名(没有品类的是 FILTER_CAT_OTHER)。 */
  key: string;
  /** 占所有列出的二元市场的未平仓量多少,0–1。 */
  share: number;
}

/** 按品类加:未平仓量从大到小,一样大按名字。 */
export function categoryRows(moves: readonly OiMove[]): OiCategoryRow[] {
  const by = new Map<string, OiMove[]>();
  for (const m of moves) {
    const key = filterCatKey(m.row.category);
    const list = by.get(key);
    if (list) list.push(m);
    else by.set(key, [m]);
  }
  let total = 0;
  for (const m of moves) total += m.row.oi;
  return [...by.entries()]
    .map(([key, list]) => {
      const t = totalsOf(list);
      return { key, ...t, share: total > 0 ? t.oi / total : 0 };
    })
    .sort((a, b) => b.oi - a.oi || a.key.localeCompare(b.key));
}

/** 筛选条品类下拉的选项:每个品类有几个市场,按未平仓量从大到小(和品类表同序)。 */
export function categoryOptions(
  rows: readonly OiMarketRow[],
): { key: string; markets: number }[] {
  return categoryRows(rows.map((r) => marketMove(r, 0))).map((c) => ({
    key: c.key,
    markets: c.markets,
  }));
}

/* ---------------------------------------------------------------- 走势图 */

/** 访客时区里的日子。页面传 Date 的本地时间进来,测试传固定时差。 */
export interface LocalDays {
  /** 这一刻所在那一天的 0 点(unix 秒)。 */
  start(ts: number): number;
  /** 从某一天 0 点往后数 n 天(负数往前)的 0 点。 */
  add(dayStart: number, n: number): number;
}

export const browserDays: LocalDays = {
  start(ts) {
    const d = new Date(ts * 1000);
    return (
      new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000
    );
  },
  add(dayStart, n) {
    const d = new Date(dayStart * 1000);
    return (
      new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime() / 1000
    );
  },
};

export interface ChartPoint {
  t: number;
  v: number;
}

export interface ChartPeriod {
  t0: number;
  t1: number;
  /** 这一段最后一个读数;没有是 null。 */
  close: number | null;
  /** 前一段最后一个读数。 */
  prev: number | null;
  /** close − prev;缺一头是 null(不画柱)。 */
  change: number | null;
  /** 这一段还没过完(现在就在这一段里)。 */
  open: boolean;
}

export type PeriodUnit = "hour" | "day" | "utcDay";

export interface ChartModel {
  range: OiChartRange;
  /** 横轴从哪到哪(unix 秒)。 */
  from: number;
  to: number;
  /** 线上的点,按时刻;null 是缺口(把线断开)。 */
  line: (ChartPoint | null)[];
  periods: ChartPeriod[];
  unit: PeriodUnit;
}

const HOUR = 3600;
const DAY = 86_400;
const SLOT = 600;

/** 有哪几档区间:「全部」等本站的读数超过小时那一份的天数以后才有。 */
export function chartRanges(
  since: number | null,
  nowSec: number,
): OiChartRange[] {
  const long = since != null && nowSec - since > OI_PAGE_HOURLY_DAYS * DAY;
  return OI_CHART_RANGES.filter((r) => r !== "all" || long);
}

/** 本站记录不满这么久时,走势图默认看近 24 小时:不然 7 天的轴上只有右边一小段线。 */
export const SHORT_HISTORY_SEC = 3 * DAY;

/** 走势图默认看哪一档:平常是近 7 天;刚开始记录(或还没有读数)时是近 24 小时。 */
export function defaultChartRange(
  since: number | null,
  nowSec: number,
): OiChartRange {
  return since == null || nowSec - since < SHORT_HISTORY_SEC ? "1d" : "7d";
}

/** 一份对齐的读数,第 i 格的时刻和值。 */
function cells(s: OiSeries, col: OiCol): { t: number; v: number | null }[] {
  return s[col].map((v, i) => ({ t: s.t0 + i * s.step, v }));
}

function valueAt(s: OiSeries, col: OiCol, t: number): number | null {
  const i = (t - s.t0) / s.step;
  if (!Number.isInteger(i) || i < 0 || i >= s[col].length) return null;
  return s[col][i];
}

/** 把一串格子变成线:范围以外的不要,没读数的格是缺口,连着的缺口只留一个。 */
function lineOf(
  pts: { t: number; v: number | null }[],
  from: number,
  to: number,
): (ChartPoint | null)[] {
  const out: (ChartPoint | null)[] = [];
  for (const p of pts) {
    if (p.t < from || p.t >= to) continue;
    if (p.v == null) {
      if (out.length > 0 && out[out.length - 1] != null) out.push(null);
      continue;
    }
    out.push({ t: p.t, v: p.v });
  }
  while (out.length > 0 && out[out.length - 1] == null) out.pop();
  return out;
}

const period = (
  t0: number,
  t1: number,
  close: number | null,
  prev: number | null,
  nowSec: number,
): ChartPeriod => ({
  t0,
  t1,
  close,
  prev,
  change: close != null && prev != null ? close - prev : null,
  open: nowSec >= t0 && nowSec < t1,
});

/**
 * 一档区间的线和柱。
 *   1d:最近 24 个整点小时(含现在这一小时)。线是 10 分钟一格,柱是每小时的净变化(这一
 *       小时最后一个读数减上一小时最后一个读数)。
 *   7d / 30d:访客时区的最近 7 / 30 天(含今天)。线是每小时最后一个读数,柱是每天的净
 *       变化(这一天最后一个读数减前一天最后一个读数)。
 *   all:每个 UTC 日最后一个读数,柱按 UTC 日。
 * 一小时的读数画在这一小时最后一格上(不晚于现在),一天的画在这一天最后一格上。
 */
export function chartModel(
  g: OiGlobal,
  col: OiCol,
  range: OiChartRange,
  nowSec: number,
  days: LocalDays,
): ChartModel {
  const slotNow = Math.floor(nowSec / SLOT) * SLOT;
  const hourNow = Math.floor(nowSec / HOUR) * HOUR;
  if (range === "1d") {
    const to = hourNow + HOUR;
    const from = to - 24 * HOUR;
    const periods: ChartPeriod[] = [];
    for (let h = from; h < to; h += HOUR) {
      periods.push(
        period(
          h,
          h + HOUR,
          valueAt(g.hourly, col, h),
          valueAt(g.hourly, col, h - HOUR),
          nowSec,
        ),
      );
    }
    return {
      range,
      from,
      to,
      line: lineOf(cells(g.recent, col), from, to),
      periods,
      unit: "hour",
    };
  }
  if (range === "all") {
    const to = Math.floor(nowSec / DAY) * DAY + DAY;
    const from = Math.min(g.daily.t0, to - DAY);
    const pts = cells(g.daily, col).map((p) => ({
      t: Math.min(p.t + DAY - SLOT, slotNow),
      v: p.v,
    }));
    const periods: ChartPeriod[] = [];
    for (let d = from; d < to; d += DAY) {
      periods.push(
        period(
          d,
          d + DAY,
          valueAt(g.daily, col, d),
          valueAt(g.daily, col, d - DAY),
          nowSec,
        ),
      );
    }
    return {
      range,
      from,
      to,
      line: lineOf(pts, from, to),
      periods,
      unit: "utcDay",
    };
  }
  const n = range === "7d" ? 7 : 30;
  const today = days.start(nowSec);
  const from = days.add(today, -(n - 1));
  const to = days.add(today, 1);
  const pts = cells(g.hourly, col).map((p) => ({
    t: Math.min(p.t + HOUR - SLOT, slotNow),
    v: p.v,
  }));
  // 每个日子最后一个读数:按读数画在哪一刻分日子(时差不是整点的时区,一小时会跨日)。
  const closes = new Map<number, number>();
  for (const p of pts) if (p.v != null) closes.set(days.start(p.t), p.v);
  const periods: ChartPeriod[] = [];
  for (let d = from; d < to; d = days.add(d, 1)) {
    periods.push(
      period(
        d,
        days.add(d, 1),
        closes.get(d) ?? null,
        closes.get(days.add(d, -1)) ?? null,
        nowSec,
      ),
    );
  }
  return { range, from, to, line: lineOf(pts, from, to), periods, unit: "day" };
}

export interface ChartSummary {
  first: ChartPoint | null;
  last: ChartPoint | null;
  /** last − first。 */
  change: number | null;
  pct: number | null;
  /** 有净变化的段里涨、跌各几段。 */
  up: number;
  down: number;
}

export function chartSummary(m: ChartModel): ChartSummary {
  const pts = m.line.filter((p): p is ChartPoint => p != null);
  const first = pts[0] ?? null;
  const last = pts[pts.length - 1] ?? null;
  const change = first && last ? last.v - first.v : null;
  let up = 0;
  let down = 0;
  for (const p of m.periods) {
    if (p.change == null) continue;
    if (p.change > 0) up++;
    else if (p.change < 0) down++;
  }
  return {
    first,
    last,
    change,
    pct:
      change != null && first != null && first.v > 0 ? change / first.v : null,
    up,
    down,
  };
}
