import type { BoardRow } from "../../lib/marketsBoard";
import {
  BOARD_THIN_VOL24_USD,
  FLAT_PRICE_DIFF as BOARD_FLAT_PRICE_DIFF,
} from "../../lib/overviewRules";
import { marketMatchesTokens } from "../../lib/searchRules";
import type { SortState } from "../table/tableModel";

// 全市场总表页面的纯逻辑(有测试):筛选、表上方的合计、按事件归并、URL 里的状态。
// 页面 page.tsx 只负责摆;这里不碰 React,也不碰 localStorage。

/** 24h 成交不到这个数的市场默认不显示(方案的取舍:薄市场不刷屏)。首页读同一个数。 */
export const THIN_VOL24_USD = BOARD_THIN_VOL24_USD;
/** 涨跌的死区:价格差在 ±0.5¢ 以内算持平(全站同一条)。 */
export const FLAT_PRICE_DIFF = BOARD_FLAT_PRICE_DIFF;
/** 「其他」品类(上游没给品类)在筛选和 URL 里的写法。gamma 的品类名首字母大写,撞不上。 */
export const CAT_OTHER = "other";
/** 搜索词最长留多少个字符。 */
export const QUERY_MAX_LEN = 80;

export type MarketsView = "market" | "event";

export interface MarketFilters {
  /** 品类(gamma 的名字)、CAT_OTHER,或 null = 全部。 */
  cat: string | null;
  /** 搜索词:空格分开的每个词都要在标题、事件名或 slug 里出现。 */
  q: string;
  /** 把 24h 成交不到 $1k 的也显示出来。 */
  thin: boolean;
  /** 把短周期盘(几分钟一轮的涨跌盘)也显示出来。 */
  short: boolean;
  /** 只看自选。 */
  watch: boolean;
}

export const DEFAULT_FILTERS: MarketFilters = {
  cat: null,
  q: "",
  thin: false,
  short: false,
  watch: false,
};

const catKey = (row: BoardRow): string => row.category || CAT_OTHER;

/**
 * 「默认就藏起来」的两类行。24h 成交没有读数的市场和不到 $1k 的一起藏:没法说它够
 * $1k。短周期盘几分钟就换一批,本站不给它们存历史,默认不进表。
 */
export function baseRows(
  rows: readonly BoardRow[],
  f: Pick<MarketFilters, "thin" | "short">,
): BoardRow[] {
  return rows.filter((r) => {
    if (!f.short && r.shortWindow) return false;
    if (!f.thin && (r.vol24 == null || r.vol24 < THIN_VOL24_USD)) return false;
    return true;
  });
}

// 和顶栏搜索是同一条(lib/searchRules.ts):每个词都要出现在市场名、事件名或 slug 里;
// conditionId 只认 0x 开头的半截或整个,不拿它当普通文字搜 —— 2026-11-10 之前它也拼在
// 里面,搜「fed」会带出十几个 id 里碰巧有这三个字母的市场。
function matchesQuery(row: BoardRow, tokens: string[]): boolean {
  if (tokens.length === 0) return true;
  const hay = [row.title, row.eventTitle, row.slug, row.eventSlug]
    .filter(Boolean)
    .join("\n")
    .toLowerCase();
  return marketMatchesTokens(hay, row.conditionId, tokens);
}

/** 搜索词拆成小写的词;多余的空白不算。 */
export function queryTokens(q: string): string[] {
  return q.toLowerCase().split(/\s+/).filter(Boolean);
}

/** 表里这一刻显示哪些市场(顺序不变,排序归表格组件)。 */
export function filterRows(
  rows: readonly BoardRow[],
  f: MarketFilters,
  watch: ReadonlySet<string>,
): BoardRow[] {
  const tokens = queryTokens(f.q);
  return baseRows(rows, f).filter((r) => {
    if (f.cat != null && catKey(r) !== f.cat) return false;
    if (f.watch && !watch.has(r.conditionId)) return false;
    return matchesQuery(r, tokens);
  });
}

export interface CategoryOption {
  /** gamma 的品类名,或 CAT_OTHER。 */
  key: string;
  markets: number;
  vol24: number;
}

/**
 * 品类下拉里的选项:默认筛选之后(含不含薄市场、短周期盘)每个品类有几个市场、24h 成交
 * 合计多少,按成交从大到小排。不看搜索词和自选,免得选项随着打字跳来跳去。
 */
export function categoryOptions(
  rows: readonly BoardRow[],
  f: Pick<MarketFilters, "thin" | "short">,
): CategoryOption[] {
  const by = new Map<string, CategoryOption>();
  for (const r of baseRows(rows, f)) {
    const key = catKey(r);
    let o = by.get(key);
    if (!o) {
      o = { key, markets: 0, vol24: 0 };
      by.set(key, o);
    }
    o.markets += 1;
    o.vol24 += r.vol24 ?? 0;
  }
  return [...by.values()].sort(
    (a, b) => b.vol24 - a.vol24 || a.key.localeCompare(b.key),
  );
}

export interface BoardTotals {
  markets: number;
  /** 合计只加有读数的行;一行读数都没有是 null(显示成「—」,不是 $0)。 */
  vol24: number | null;
  liq: number | null;
  /** 未平仓量合计和算进去的市场数:只算有读数的、不是负风险盘的。 */
  oi: number | null;
  oiMarkets: number;
  /** 大单买卖合计、笔数,和有这个读数的市场数。 */
  flowGross: number | null;
  flowN: number | null;
  flowMarkets: number;
  /** 按 24h 价格变化数:涨、跌、持平(±0.5¢ 以内);上游没给变化的不计。 */
  up: number;
  down: number;
  flat: number;
}

const add = (sum: number | null, v: number | null): number | null =>
  v == null ? sum : (sum ?? 0) + v;

/** 表上方那一排合计:对表里显示的这一批行算,和下面的表永远是同一批。 */
export function boardTotals(rows: readonly BoardRow[]): BoardTotals {
  const t: BoardTotals = {
    markets: rows.length,
    vol24: null,
    liq: null,
    oi: null,
    oiMarkets: 0,
    flowGross: null,
    flowN: null,
    flowMarkets: 0,
    up: 0,
    down: 0,
    flat: 0,
  };
  for (const r of rows) {
    t.vol24 = add(t.vol24, r.vol24);
    t.liq = add(t.liq, r.liq);
    // 负风险盘的未平仓量读数会跟着价格动(lib/oiSnapshot.ts 开头),不计入合计。
    if (r.oi != null && !r.negRisk) {
      t.oi = add(t.oi, r.oi);
      t.oiMarkets += 1;
    }
    t.flowGross = add(t.flowGross, r.flowGross);
    t.flowN = add(t.flowN, r.flowN);
    if (r.flowGross != null) t.flowMarkets += 1;
    if (r.ch24h != null) {
      if (r.ch24h > FLAT_PRICE_DIFF) t.up += 1;
      else if (r.ch24h < -FLAT_PRICE_DIFF) t.down += 1;
      else t.flat += 1;
    }
  }
  return t;
}

export interface EventRow {
  /** 事件 slug;没有事件的市场自己算一行,key 是它的 conditionId。 */
  key: string;
  eventSlug: string | null;
  title: string | null;
  category: string | null;
  subcategory: string | null;
  /** 这个事件有几个市场在表里(事件里排在 1,000 名以外的市场不在)。 */
  markets: number;
  /** 表里这几个市场的合计。 */
  vol24: number | null;
  vol1w: number | null;
  liq: number | null;
  flowGross: number | null;
  /** gamma 给的整个事件的数(含不在表里的市场)。 */
  eventVol24: number | null;
  eventOi: number | null;
  /** 表里 24h 成交最大的那个市场。 */
  lead: BoardRow;
  /** 表里这几个市场里最早的截止时间。 */
  endTs: number | null;
}

/** 按事件归并:一行一个事件。顺序是每个事件第一次出现的先后。 */
export function groupEvents(rows: readonly BoardRow[]): EventRow[] {
  const by = new Map<string, EventRow>();
  for (const r of rows) {
    const key = r.eventSlug || r.conditionId;
    const e = by.get(key);
    if (!e) {
      by.set(key, {
        key,
        eventSlug: r.eventSlug,
        title: r.eventTitle || r.title,
        category: r.category,
        subcategory: r.subcategory,
        markets: 1,
        vol24: r.vol24,
        vol1w: r.vol1w,
        liq: r.liq,
        flowGross: r.flowGross,
        eventVol24: r.eventVol24,
        eventOi: r.eventOi,
        lead: r,
        endTs: r.endTs,
      });
      continue;
    }
    e.markets += 1;
    e.vol24 = add(e.vol24, r.vol24);
    e.vol1w = add(e.vol1w, r.vol1w);
    e.liq = add(e.liq, r.liq);
    e.flowGross = add(e.flowGross, r.flowGross);
    e.eventVol24 ??= r.eventVol24;
    e.eventOi ??= r.eventOi;
    e.category ??= r.category;
    e.subcategory ??= r.subcategory;
    if ((r.vol24 ?? -1) > (e.lead.vol24 ?? -1)) e.lead = r;
    if (r.endTs != null && (e.endTs == null || r.endTs < e.endTs)) {
      e.endTs = r.endTs;
    }
  }
  return [...by.values()];
}

/* ------------------------------------------------------------- URL 状态 */

export interface MarketsQuery extends MarketFilters {
  view: MarketsView;
  /** null = 这个视图的默认排序。 */
  sort: SortState | null;
}

export const DEFAULT_QUERY: MarketsQuery = {
  ...DEFAULT_FILTERS,
  view: "market",
  sort: null,
};

const flag = (raw: string | null): boolean => raw === "1";

/**
 * 读地址栏。每个参数都验过:认不出来的回到默认,手改的地址造不出坏状态。
 * sortKeys 是当前视图里能排序的列。
 */
export function parseMarketsQuery(
  search: string,
  sortKeys: (view: MarketsView) => readonly string[],
): MarketsQuery {
  const p = new URLSearchParams(search);
  const view: MarketsView = p.get("view") === "event" ? "event" : "market";
  const key = p.get("sort");
  const sort: SortState | null =
    key != null && sortKeys(view).includes(key)
      ? { key, dir: p.get("dir") === "asc" ? "asc" : "desc" }
      : null;
  const cat = (p.get("cat") ?? "").trim().slice(0, 40);
  return {
    view,
    sort,
    cat: cat === "" ? null : cat,
    q: (p.get("q") ?? "").trim().slice(0, QUERY_MAX_LEN),
    thin: flag(p.get("thin")),
    short: flag(p.get("short")),
    watch: flag(p.get("watch")),
  };
}

/** 写回地址栏的参数:等于默认的不写,默认视图就是一个干净的 /markets。 */
export function marketsQueryEntries(
  q: MarketsQuery,
): Array<[key: string, value: string | null]> {
  return [
    ["view", q.view === "event" ? "event" : null],
    ["cat", q.cat],
    ["q", q.q.trim() === "" ? null : q.q.trim()],
    ["sort", q.sort ? q.sort.key : null],
    ["dir", q.sort && q.sort.dir === "asc" ? "asc" : null],
    ["thin", q.thin ? "1" : null],
    ["short", q.short ? "1" : null],
    ["watch", q.watch ? "1" : null],
  ];
}
