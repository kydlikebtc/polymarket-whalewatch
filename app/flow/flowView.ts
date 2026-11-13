import type {
  FlowBoard,
  FlowGroup,
  FlowMarketRow,
  FlowQuad,
  FlowSeries,
  FlowSiteWindow,
  FlowSums,
} from "../../lib/flowBoard";
import {
  FLOW_PAGE_HOURLY_DAYS,
  FLOW_PAGE_SHORT_HISTORY_SEC,
} from "../../lib/flowRules";
import { marketMatchesTokens } from "../../lib/searchRules";
import { filterCatKey, matchesFilterCat } from "../../lib/siteFilterRules";
import { queryTokens, QUERY_MAX_LEN } from "../markets/marketsView";
import type { LocalDays } from "../oi/oiView";
import type { SortState } from "../table/tableModel";

export { QUERY_MAX_LEN };

// 资金流向页(/flow)的页面模型:纯函数,有测试。数从 /api/flow(lib/flowBoard.ts)来;这里
// 把每个市场三层成交折成买卖、流向两个结果、净流和几个占比,按品类和自选筛、按品类加,
// 再把全站的小时读数折成走势图的一段一段(按天的那一档按访客自己的时区分日子,时区由
// 页面传进来)。

const HOUR = 3600;
const DAY = 86_400;

/** 三层:大单(单笔不小于最小金额)、聪明钱、新钱包。 */
export const FLOW_LAYERS = ["whale", "smart", "fresh"] as const;
export type FlowLayer = (typeof FLOW_LAYERS)[number];

export const grossOf = (s: FlowSums): number => s.buy + s.sell;
/** 主动买入减主动卖出。 */
export const netBuyOf = (s: FlowSums): number => s.buy - s.sell;
/** a 占 a + b 多少;两个都是 0 是 null。 */
export const shareOf = (a: number, b: number): number | null =>
  a + b > 0 ? a / (a + b) : null;

/**
 * 份额(0–1)写成百分比:整数;不到 1% 但不是 0 的写「<1%」,过了 99% 但不是全部的写
 * 「>99%」(不然 99.6% 会写成 100%,看着像另一边一个人都没有)。没有是「—」。
 */
export function sharePct(f: number | null): string {
  if (f == null || !Number.isFinite(f)) return "—";
  if (f > 0 && f < 0.005) return "<1%";
  if (f < 1 && f > 0.995) return ">99%";
  return `${Math.round(f * 100)}%`;
}

/* ---------------------------------------------------------------- 市场 */

/** 一层成交在一个市场里的读法(都是整美元)。 */
export interface FlowSide {
  /** 吃单一方买入、卖出的金额(两个结果加起来)。 */
  buy: number;
  sell: number;
  gross: number;
  /** 流向第一个结果:买第一个结果 + 卖第二个结果;to1 反过来。 */
  to0: number;
  to1: number;
  /** to0 − to1:正数是净流向第一个结果。 */
  net: number;
  fills: number;
}

export function sideOf(q: FlowQuad | null): FlowSide | null {
  if (!q) return null;
  const [b0, s0, b1, s1, fills] = q;
  const to0 = b0 + s1;
  const to1 = s0 + b1;
  return {
    buy: b0 + b1,
    sell: s0 + s1,
    gross: b0 + s0 + b1 + s1,
    to0,
    to1,
    net: to0 - to1,
    fills,
  };
}

export interface FlowMove {
  row: FlowMarketRow;
  /** 三层;这一段分不出这个市场自己的成交(hours 是 0)是 null。 */
  whale: FlowSide | null;
  smart: FlowSide | null;
  fresh: FlowSide | null;
  /** 这一段三层里至少有一笔。 */
  traded: boolean;
  /** 大单里主动买入占多少。 */
  buyShare: number | null;
  /** 大单流向第一个结果占多少。 */
  flowShare: number | null;
  /** 聪明钱两边的持仓市值合计;持仓快照太旧或者还没有是 null。 */
  smartUsd: number | null;
  /** 聪明钱持仓在第一个结果那边的份额:按市值、按人数。 */
  smartUsdShare: number | null;
  smartWalletShare: number | null;
}

export function flowMove(row: FlowMarketRow): FlowMove {
  const whale = sideOf(row.whale);
  const smart = sideOf(row.smart);
  const fresh = sideOf(row.fresh);
  const h = row.holdings;
  return {
    row,
    whale,
    smart,
    fresh,
    traded: (whale?.fills ?? 0) + (smart?.fills ?? 0) + (fresh?.fills ?? 0) > 0,
    buyShare: whale ? shareOf(whale.buy, whale.sell) : null,
    flowShare: whale ? shareOf(whale.to0, whale.to1) : null,
    smartUsd: h ? h.usd0 + h.usd1 : null,
    smartUsdShare: h ? shareOf(h.usd0, h.usd1) : null,
    smartWalletShare: h ? shareOf(h.w0, h.w1) : null,
  };
}

export interface FlowScope {
  cat: string | null;
  /** 只看自选:自选的 conditionId;不筛是 null。 */
  watch: ReadonlySet<string> | null;
}

export function scopedMoves(
  rows: readonly FlowMarketRow[],
  scope: FlowScope,
): FlowMove[] {
  const out: FlowMove[] = [];
  for (const r of rows) {
    if (!matchesFilterCat(r.category, scope.cat)) continue;
    if (scope.watch != null && !scope.watch.has(r.conditionId)) continue;
    out.push(flowMove(r));
  }
  return out;
}

/** 搜索词:和 /markets、顶栏搜索是同一条(lib/searchRules.ts)。 */
export function searchMoves(moves: readonly FlowMove[], q: string): FlowMove[] {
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

/* ---------------------------------------------------------------- 两张表 */

/** 市场表的两种看法:资金流向(G14)、多空比(G15)。 */
export const FLOW_VIEWS = ["flow", "ls"] as const;
export type FlowView = (typeof FLOW_VIEWS)[number];

/** 资金流向只列这一段有成交的;多空比把只有聪明钱持仓的也列上。 */
export function viewMoves(
  moves: readonly FlowMove[],
  view: FlowView,
): FlowMove[] {
  return view === "flow" ? moves.filter((m) => m.traded) : [...moves];
}

/** 每种看法能按哪几列排(和页面的列 key 一致)。 */
export const FLOW_SORT_KEYS: Record<FlowView, readonly string[]> = {
  flow: [
    "market",
    "price",
    "net",
    "gross",
    "buy",
    "sell",
    "buyShare",
    "smartNet",
    "freshNet",
  ],
  ls: ["market", "price", "smartUsd", "smartShare", "flowShare", "holders"],
};

export const DEFAULT_FLOW_SORT: Record<FlowView, SortState> = {
  flow: { key: "gross", dir: "desc" },
  ls: { key: "smartUsd", dir: "desc" },
};

export interface FlowQuery {
  q: string;
  view: FlowView;
  sort: SortState | null;
}

export const DEFAULT_FLOW_QUERY: FlowQuery = {
  q: "",
  view: "flow",
  sort: null,
};

export function parseFlowQuery(search: string): FlowQuery {
  const p = new URLSearchParams(search);
  const view: FlowView = p.get("view") === "ls" ? "ls" : "flow";
  const key = p.get("sort");
  const sort: SortState | null =
    key != null && FLOW_SORT_KEYS[view].includes(key)
      ? { key, dir: p.get("dir") === "asc" ? "asc" : "desc" }
      : null;
  return {
    q: (p.get("q") ?? "").trim().slice(0, QUERY_MAX_LEN),
    view,
    sort,
  };
}

/** 这一刻按什么排:没点过、或者点的那一列这种看法里没有,就是这种看法的默认。 */
export function sortOf(q: FlowQuery): SortState {
  return q.sort && FLOW_SORT_KEYS[q.view].includes(q.sort.key)
    ? q.sort
    : DEFAULT_FLOW_SORT[q.view];
}

/** 写回地址栏的那几样(页面把全局筛选的接在后面);等于默认的不写。 */
export function flowQueryEntries(q: FlowQuery): [string, string | null][] {
  const s = sortOf(q);
  const def = DEFAULT_FLOW_SORT[q.view];
  const sort = s.key === def.key && s.dir === def.dir ? null : s;
  return [
    ["q", q.q.trim() === "" ? null : q.q.trim()],
    ["view", q.view === "flow" ? null : q.view],
    ["sort", sort?.key ?? null],
    ["dir", sort && sort.dir === "asc" ? "asc" : null],
  ];
}

/* ---------------------------------------------------------------- 按品类 */

const zeroSums = (): FlowSums => ({ buy: 0, sell: 0, fills: 0 });

function addSide(into: FlowSums, s: FlowSide | null): void {
  if (!s) return;
  into.buy += s.buy;
  into.sell += s.sell;
  into.fills += s.fills;
}

export interface FlowCategoryRow {
  /** 筛选里的品类名(没有品类的是 FILTER_CAT_OTHER)。 */
  key: string;
  /** 这一段有成交的市场几个。 */
  markets: number;
  whale: FlowSums;
  smart: FlowSums;
  fresh: FlowSums;
  /** 大单买卖占全站多少,0–1;全站这一段没有大单是 null。 */
  share: number | null;
}

/**
 * 表里的市场按品类加(只加这一段有成交的),按大单买卖从大到小,一样大按聪明钱和新钱包,
 * 再按名字。share 的分母是全站(series_flow_hour 的合计),所以品类加上没列的那几份
 * 就是 100%(逐行四舍五入,可能差几美元)。
 */
export function categoryRows(
  moves: readonly FlowMove[],
  site: FlowSiteWindow | null,
): FlowCategoryRow[] {
  const by = new Map<string, FlowCategoryRow>();
  for (const m of moves) {
    if (!m.traded) continue;
    const key = filterCatKey(m.row.category);
    let r = by.get(key);
    if (!r) {
      r = {
        key,
        markets: 0,
        whale: zeroSums(),
        smart: zeroSums(),
        fresh: zeroSums(),
        share: null,
      };
      by.set(key, r);
    }
    r.markets += 1;
    addSide(r.whale, m.whale);
    addSide(r.smart, m.smart);
    addSide(r.fresh, m.fresh);
  }
  const total = site ? grossOf(site.whale) : 0;
  return [...by.values()]
    .map((r) => ({ ...r, share: total > 0 ? grossOf(r.whale) / total : null }))
    .sort(
      (a, b) =>
        grossOf(b.whale) - grossOf(a.whale) ||
        grossOf(b.smart) +
          grossOf(b.fresh) -
          grossOf(a.smart) -
          grossOf(a.fresh) ||
        a.key.localeCompare(b.key),
    );
}

export type FlowOtherKey = "unlisted" | "outside" | "short";

export interface FlowOtherRow {
  key: FlowOtherKey;
  group: FlowGroup;
  share: number | null;
}

/** 没列的那几份(掉出总表的市场、字典外的小市场、短周期盘):三层都没有成交的不写。 */
export function otherRows(
  others: FlowBoard["others"],
  site: FlowSiteWindow | null,
): FlowOtherRow[] {
  const total = site ? grossOf(site.whale) : 0;
  return (["unlisted", "outside", "short"] as const)
    .map((key) => ({
      key,
      group: others[key],
      share: total > 0 ? grossOf(others[key].whale) / total : null,
    }))
    .filter(
      (r) =>
        r.group.whale.fills + r.group.smart.fills + r.group.fresh.fills > 0,
    );
}

/**
 * 筛选条品类下拉的选项:每个品类表里有几个市场(两种看法里多的那一种:有成交的加上
 * 只有聪明钱持仓的),和品类表同序;这一段一笔都没有的品类排在后面。
 */
export function categoryOptions(
  moves: readonly FlowMove[],
): { key: string; markets: number }[] {
  const counts = new Map<string, number>();
  for (const m of moves) {
    const key = filterCatKey(m.row.category);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const order = categoryRows(moves, null).map((r) => r.key);
  const rest = [...counts.keys()]
    .filter((k) => !order.includes(k))
    .sort(
      (a, b) =>
        (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(b),
    );
  return [...order, ...rest].map((key) => ({
    key,
    markets: counts.get(key) ?? 0,
  }));
}

/** 这些市场的大单买卖占全站多少;全站这一段没有大单是 null。 */
export function listedShare(
  moves: readonly FlowMove[],
  site: FlowSiteWindow | null,
): { gross: number; share: number | null } {
  let gross = 0;
  for (const m of moves) gross += m.whale?.gross ?? 0;
  const total = site ? grossOf(site.whale) : 0;
  return { gross, share: total > 0 ? gross / total : null };
}

/* ---------------------------------------------------------------- 走势图 */

/** 走势图的几档区间。「全部」等本站记录超过按小时的那一份(30 天)以后才有。 */
export const FLOW_CHART_RANGES = ["1d", "7d", "30d", "all"] as const;
export type FlowChartRange = (typeof FLOW_CHART_RANGES)[number];

export function flowChartRanges(
  since: number | null,
  end: number | null,
): FlowChartRange[] {
  const long =
    since != null && end != null && end - since > FLOW_PAGE_HOURLY_DAYS * DAY;
  return FLOW_CHART_RANGES.filter((r) => r !== "all" || long);
}

/** 默认看哪一档:平常是近 7 天;刚开始记录(不满 3 天)时是近 24 小时。 */
export function defaultFlowRange(
  since: number | null,
  end: number | null,
): FlowChartRange {
  return since == null ||
    end == null ||
    end - since < FLOW_PAGE_SHORT_HISTORY_SEC
    ? "1d"
    : "7d";
}

export type FlowPeriodUnit = "hour" | "day" | "utcDay";

export interface FlowChartPeriod {
  t0: number;
  t1: number;
  /** 这一段里读全了的小时加起来;一个小时都没读全是 null(不画柱,不是 0)。 */
  buy: number | null;
  sell: number | null;
  fills: number | null;
  /** 这一段本站该有几个整点小时(开始记录以后、到最近一个读全的小时为止),读全了几个。 */
  span: number;
  read: number;
  /** 这一段里本站开始记录以前的小时。 */
  before: number;
  /** 这一段还没过完:最近一个读全的小时在这一段里,后面的小时还没到。 */
  open: boolean;
}

/** 这一段的柱子只是下限:有没读全的小时,有一截在本站开始记录以前,或者这一段还没过完
 *  (按天的最后一根只加到最近一个读全的小时,比别的天矮一截不是买卖少了)。 */
export const isPartial = (p: FlowChartPeriod): boolean =>
  p.read > 0 && (p.read < p.span || p.before > 0 || p.open);

export interface FlowChartModel {
  range: FlowChartRange;
  layer: FlowLayer;
  unit: FlowPeriodUnit;
  /** 横轴从哪到哪(unix 秒)。 */
  from: number;
  to: number;
  periods: FlowChartPeriod[];
}

function layerCols(
  s: FlowSeries,
  layer: FlowLayer,
): { buy: number[]; sell: number[]; fills: number[] } {
  if (layer === "smart") {
    return { buy: s.smartBuy, sell: s.smartSell, fills: s.smartFills };
  }
  if (layer === "fresh") {
    return { buy: s.freshBuy, sell: s.freshSell, fills: s.freshFills };
  }
  return { buy: s.whaleBuy, sell: s.whaleSell, fills: s.whaleFills };
}

/** [a, b) 里有几个整点小时的开头。 */
const hoursIn = (a: number, b: number): number =>
  b > a ? Math.max(0, Math.ceil(b / HOUR) - Math.ceil(a / HOUR)) : 0;

/**
 * 一档区间、一层的柱子。都到最近一个读全的整点小时(end)为止:
 *   1d / 7d:往回 24 / 168 个整点小时,一小时一根。
 *   30d:访客时区的最近 30 天(含 end 所在的那一天),一天一根;一个小时按它开头那一刻
 *        算在哪一天(时差不是整点的时区,一小时会跨日)。
 *   all:按 UTC 日,从本站开始记录的那一天起。
 * 没有读全的小时(board.end 是 null)时是 null。
 */
export function flowChartModel(
  board: Pick<FlowBoard, "end" | "since" | "hourly" | "daily">,
  layer: FlowLayer,
  range: FlowChartRange,
  days: LocalDays,
): FlowChartModel | null {
  const { end, hourly, daily } = board;
  if (end == null || hourly == null || daily == null) return null;
  const sinceHour =
    board.since == null ? end : Math.floor(board.since / HOUR) * HOUR;

  if (range === "1d" || range === "7d") {
    const n = range === "1d" ? 24 : 168;
    const from = end - n * HOUR;
    const cols = layerCols(hourly, layer);
    const periods: FlowChartPeriod[] = [];
    for (let h = from; h < end; h += HOUR) {
      const i = (h - hourly.t0) / HOUR;
      const read = i >= 0 && i < hourly.read.length ? hourly.read[i] : 0;
      const before = h < sinceHour ? 1 : 0;
      periods.push({
        t0: h,
        t1: h + HOUR,
        buy: read > 0 ? cols.buy[i] : null,
        sell: read > 0 ? cols.sell[i] : null,
        fills: read > 0 ? cols.fills[i] : null,
        span: 1 - before,
        read,
        before,
        open: false,
      });
    }
    return { range, layer, unit: "hour", from, to: end, periods };
  }

  if (range === "30d") {
    const today = days.start(end - 1);
    const from = days.add(today, -(FLOW_PAGE_HOURLY_DAYS - 1));
    const to = days.add(today, 1);
    const cols = layerCols(hourly, layer);
    const acc = new Map<
      number,
      { buy: number; sell: number; fills: number; read: number }
    >();
    for (let i = 0; i < hourly.read.length; i++) {
      if (hourly.read[i] === 0) continue;
      const d = days.start(hourly.t0 + i * HOUR);
      const a = acc.get(d) ?? { buy: 0, sell: 0, fills: 0, read: 0 };
      a.buy += cols.buy[i];
      a.sell += cols.sell[i];
      a.fills += cols.fills[i];
      a.read += hourly.read[i];
      acc.set(d, a);
    }
    const periods: FlowChartPeriod[] = [];
    for (let d = from; d < to; d = days.add(d, 1)) {
      const d1 = days.add(d, 1);
      const a = acc.get(d);
      periods.push({
        t0: d,
        t1: d1,
        buy: a ? a.buy : null,
        sell: a ? a.sell : null,
        fills: a ? a.fills : null,
        span: hoursIn(Math.max(d, sinceHour), Math.min(d1, end)),
        read: a?.read ?? 0,
        before: hoursIn(d, Math.min(d1, sinceHour)),
        open: d1 > end,
      });
    }
    return { range, layer, unit: "day", from, to, periods };
  }

  const cols = layerCols(daily, layer);
  const periods = daily.read.map((read, i): FlowChartPeriod => {
    const d = daily.t0 + i * DAY;
    const d1 = d + DAY;
    return {
      t0: d,
      t1: d1,
      buy: read > 0 ? cols.buy[i] : null,
      sell: read > 0 ? cols.sell[i] : null,
      fills: read > 0 ? cols.fills[i] : null,
      span: hoursIn(Math.max(d, sinceHour), Math.min(d1, end)),
      read,
      before: hoursIn(d, Math.min(d1, sinceHour)),
      open: d1 > end,
    };
  });
  return {
    range,
    layer,
    unit: "utcDay",
    from: daily.t0,
    to: daily.t0 + daily.read.length * DAY,
    periods,
  };
}

export interface FlowChartSummary {
  buy: number;
  sell: number;
  fills: number;
  /** 这一段读全了几个整点小时、该有几个。 */
  read: number;
  span: number;
  /** 买多于卖、卖多于买的段数(没读数的段不算)。 */
  up: number;
  down: number;
}

export function flowChartSummary(m: FlowChartModel): FlowChartSummary {
  const s: FlowChartSummary = {
    buy: 0,
    sell: 0,
    fills: 0,
    read: 0,
    span: 0,
    up: 0,
    down: 0,
  };
  for (const p of m.periods) {
    s.read += p.read;
    s.span += p.span;
    if (p.buy == null || p.sell == null) continue;
    s.buy += p.buy;
    s.sell += p.sell;
    s.fills += p.fills ?? 0;
    if (p.buy > p.sell) s.up++;
    else if (p.sell > p.buy) s.down++;
  }
  return s;
}

/**
 * 按小时的那几档在哪几根柱子下面写日期:访客时区每天 0 点所在的那一小时(时差不是整点的
 * 时区,0 点落在一小时中间)。
 */
export function dayStartTicks(m: FlowChartModel, days: LocalDays): number[] {
  if (m.unit !== "hour") return [];
  const out: number[] = [];
  m.periods.forEach((p, i) => {
    if (days.start(p.t1 - 1) >= p.t0) out.push(i);
  });
  return out;
}

/* ---------------------------------------------------------------- 前 100 名持有人 */

/** 前 100 名持有人两边的现值和人数(按需读的 /api/market/[cid]/holders)。 */
export interface HolderSplit {
  v0: number;
  v1: number;
  n0: number;
  n1: number;
  /** 有一边上游给满了 100 条:名单外还有人。 */
  capped: boolean;
  /** 上游那一份是什么时候读的(unix 秒)。 */
  at: number;
}

/** 接口答的持有人名单里挑出两边;一边都对不上结果(结果名单没读到)是 null。 */
export function holderSplit(j: {
  sides?: {
    outcomeIndex: number | null;
    listedValueUsd: number;
    listedCount: number;
    capped: boolean;
  }[];
  fetchedAt?: number;
}): HolderSplit | null {
  const sides = j.sides ?? [];
  const s0 = sides.find((s) => s.outcomeIndex === 0);
  const s1 = sides.find((s) => s.outcomeIndex === 1);
  if (!s0 && !s1) return null;
  return {
    v0: s0?.listedValueUsd ?? 0,
    v1: s1?.listedValueUsd ?? 0,
    n0: s0?.listedCount ?? 0,
    n1: s1?.listedCount ?? 0,
    capped: s0?.capped === true || s1?.capped === true,
    at: j.fetchedAt ?? 0,
  };
}

/**
 * 这一段累计净买入(图表化 V18,买卖柱下面那一格):从区间的第一段起,每段的买入减卖出一路
 * 加上去,点落在段的正中。没读数的段是 null(线断开),后面接着加读到的段:累计里不含它。
 */
export function cumulativeNet(
  periods: readonly FlowChartPeriod[],
): ({ t: number; v: number } | null)[] {
  let acc = 0;
  return periods.map((p) => {
    if (p.buy == null || p.sell == null) return null;
    acc += p.buy - p.sell;
    return { t: (p.t0 + p.t1) / 2, v: Math.round(acc) };
  });
}
