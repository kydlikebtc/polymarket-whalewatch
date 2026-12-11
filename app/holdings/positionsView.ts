// 仓位总表(/holdings 的「按仓位」视图,Coinglass 方向 G21)的页面模型:纯函数,有测试
// (./positionsView.test.ts)。读取层是 lib/positionsBoard.ts;这里做页面的事:把下标接回成
// 一行一行(均价、浮盈亏、持有时长在这里算),持有时长、品类、自选、搜索词的筛选,表上方的
// 指标,品类下拉的选项,地址栏里这一页自己的参数。
//
// 「低价埋伏」视图(下一轮脑暴 W6,lib/cheapPositions.ts)和「按仓位」同一个形状、同一套筛选,
// 只是金额下限按成本算、档位不同、默认按成本排:两边的不同都在 PositionsMode 上。

import {
  CHEAP_MIN_COST_CHOICES,
  DEFAULT_CHEAP_MIN_COST,
  DEFAULT_POSITION_MIN_USD,
  FRESH_DAYS,
  HOLD_FILTERS,
  LONG_DAYS,
  POSITION_MIN_USD_CHOICES,
  type HoldFilter,
} from "../../lib/holdingsRules";
import type { PositionsBoard } from "../../lib/positionsBoard";
import { filterCatKey, matchesFilterCat } from "../../lib/siteFilterRules";
import { queryTokens, QUERY_MAX_LEN } from "../markets/marketsView";
import type { SortState } from "../table/tableModel";

export { QUERY_MAX_LEN };

const DAY = 86_400;
/** 四舍五入到整美元以后是 0 的浮盈亏算持平(和鲸鱼排行、总表的净流同一条)。 */
export const FLAT_USD = 0.5;

/** 「按仓位」还是「低价埋伏」。 */
export type PositionsMode = "positions" | "cheap";

/** 这一视图金额下限的几档和默认那一档。 */
export function minUsdChoices(mode: PositionsMode): readonly number[] {
  return mode === "cheap" ? CHEAP_MIN_COST_CHOICES : POSITION_MIN_USD_CHOICES;
}
export function defaultMinUsd(mode: PositionsMode): number {
  return mode === "cheap" ? DEFAULT_CHEAP_MIN_COST : DEFAULT_POSITION_MIN_USD;
}

/**
 * 市场格子里写什么(纯函数)。多结果事件(负风险盘)里一个市场是一档:问题整句又长又重复,
 * 写档名(group_item_title),事件名放在第二行;单一市场、或上游没给档名的,照旧写问题。
 * event = null 时第二行不写事件。
 */
export function marketLabel(m: {
  title: string;
  slug: string;
  conditionId: string;
  eventTitle: string;
  groupItemTitle: string;
}): { main: string; event: string | null; full: string | null } {
  const title = m.title || m.slug || m.conditionId;
  const event = m.eventTitle.trim();
  const item = m.groupItemTitle.trim();
  if (item && event && event !== title) {
    return { main: item, event, full: title };
  }
  return {
    main: title,
    event: event && event !== title ? event : null,
    full: null,
  };
}

/** 表里的一行:一个钱包在一个市场一边的仓。 */
export interface PositionView {
  /** 钱包:市场:哪一边,一行一个。 */
  key: string;
  wallet: string;
  name: string | null;
  score: number | null;
  isWhitelist: boolean;
  conditionId: string;
  title: string;
  slug: string;
  eventSlug: string;
  /** 事件名、这一档的短名(多结果事件才有);没有是空串。 */
  eventTitle: string;
  groupItemTitle: string;
  endDate: string | null;
  category: string | null;
  subcategory: string | null;
  side: 0 | 1;
  outcome: string;
  size: number;
  costUsd: number;
  valueUsd: number;
  /** 成本和现值取大的:金额下限看的就是它。 */
  stakeUsd: number;
  curPrice: number | null;
  /** 成本 ÷ 股数(不含手续费)。 */
  avgPrice: number | null;
  /** 现值 − 成本。 */
  pnlUsd: number;
  /** 浮盈亏 ÷ 成本;成本是 0 的是 null。 */
  roi: number | null;
  firstEntryAt: number | null;
  lastEventAt: number | null;
  /** 从首次建仓到快照时刻(秒);没有建仓时间是 null。 */
  heldSec: number | null;
  otherUsd: number | null;
  hedged: boolean;
  carriedAt: number | null;
}

/** 接口的一档 → 表里的行(顺序不变:金额从大到小)。 */
export function joinPositions(board: PositionsBoard): PositionView[] {
  const at = board.snapshotAt;
  return board.positions.map((p) => {
    const m = board.markets[p.m];
    const w = board.wallets[p.w];
    const pnlUsd = p.valueUsd - p.costUsd;
    return {
      key: `${w.address}:${m.conditionId}:${p.side}`,
      wallet: w.address,
      name: w.name,
      score: w.score,
      isWhitelist: w.isWhitelist,
      conditionId: m.conditionId,
      title: m.title,
      slug: m.slug,
      eventSlug: m.eventSlug,
      eventTitle: m.eventTitle ?? "",
      groupItemTitle: m.groupItemTitle ?? "",
      endDate: m.endDate,
      category: m.category,
      subcategory: m.subcategory,
      side: p.side,
      outcome: m.outcomes[p.side],
      size: p.size,
      costUsd: p.costUsd,
      valueUsd: p.valueUsd,
      stakeUsd: Math.max(p.costUsd, p.valueUsd),
      curPrice: p.curPrice,
      avgPrice: p.size > 0 ? p.costUsd / p.size : null,
      pnlUsd,
      roi: p.costUsd > 0 ? pnlUsd / p.costUsd : null,
      firstEntryAt: p.firstEntryAt,
      lastEventAt: p.lastEventAt,
      heldSec:
        at != null && p.firstEntryAt != null
          ? Math.max(0, at - p.firstEntryAt)
          : null,
      otherUsd: p.otherUsd,
      hedged: p.hedged,
      carriedAt: p.carriedAt,
    };
  });
}

/**
 * 持有几天:按天四舍五入,不满半天写「<1」(和持仓榜的持有时长同一个取整)。没有建仓
 * 时间是 null。
 */
export function heldDays(heldSec: number | null): string | null {
  if (heldSec == null) return null;
  const n = Math.round(heldSec / DAY);
  return n < 1 ? "<1" : String(n);
}

/** 这个仓归不归这一档持有时长:刚建仓 = FRESH_DAYS 天以内,拿了很久 = LONG_DAYS 天以上。 */
export function holdMatches(heldSec: number | null, hold: HoldFilter): boolean {
  if (hold === "all") return true;
  if (heldSec == null) return false;
  return hold === "fresh"
    ? heldSec <= FRESH_DAYS * DAY
    : heldSec >= LONG_DAYS * DAY;
}

/**
 * 搜索词:空格分开的每个词都要对上。0x 开头的词是钱包地址或市场 id 的开头;别的词在市场名、
 * slug、结果名或钱包名字里出现就算。
 */
export function positionMatches(
  r: PositionView,
  tokens: readonly string[],
): boolean {
  if (tokens.length === 0) return true;
  const text = [
    r.title,
    r.slug,
    r.eventTitle,
    r.groupItemTitle,
    r.outcome,
    r.name ?? "",
  ]
    .join("\n")
    .toLowerCase();
  return tokens.every((tok) =>
    tok.startsWith("0x")
      ? r.wallet.startsWith(tok) || r.conditionId.startsWith(tok)
      : text.includes(tok),
  );
}

/** 表里显示哪些行(顺序不变,排序归表格组件)。watch 是自选市场;null = 不按自选筛。 */
export function filterPositions(
  rows: readonly PositionView[],
  f: {
    hold: HoldFilter;
    cat: string | null;
    watch: ReadonlySet<string> | null;
    q: string;
  },
): PositionView[] {
  const tokens = queryTokens(f.q);
  return rows.filter(
    (r) =>
      holdMatches(r.heldSec, f.hold) &&
      matchesFilterCat(r.category, f.cat) &&
      (f.watch == null || f.watch.has(r.conditionId)) &&
      positionMatches(r, tokens),
  );
}

/**
 * 筛选条品类下拉的选项:每个品类有几个仓,按这些仓的市值合计从大到小。只看这一档,不看
 * 持有时长和搜索词,免得选项随着点来点去跳动。
 */
export function positionCategoryOptions(
  rows: readonly PositionView[],
): { key: string; markets: number }[] {
  const by = new Map<string, { n: number; usd: number }>();
  for (const r of rows) {
    const key = filterCatKey(r.category);
    const a = by.get(key) ?? { n: 0, usd: 0 };
    a.n += 1;
    a.usd += r.valueUsd;
    by.set(key, a);
  }
  return [...by.entries()]
    .sort((a, b) => b[1].usd - a[1].usd || a[0].localeCompare(b[0]))
    .map(([key, a]) => ({ key, markets: a.n }));
}

export interface PositionKpis {
  positions: number;
  wallets: number;
  markets: number;
  valueUsd: number;
  costUsd: number;
  pnlUsd: number;
  /** 浮盈、浮亏的仓数(±$0.5 以内算持平,两边都不算)。 */
  up: number;
  down: number;
  /** FRESH_DAYS 天以内首次建仓的仓数和它们的市值。 */
  fresh: number;
  freshUsd: number;
  hedged: number;
  /** 押中能拿多少:股数合计(一股兑 $1)。「低价埋伏」的第四格。 */
  payoutUsd: number;
}

/** 表上方的指标:对表里显示的这一批算,和下面的表永远是同一批。 */
export function positionKpis(rows: readonly PositionView[]): PositionKpis {
  const wallets = new Set<string>();
  const markets = new Set<string>();
  const k: PositionKpis = {
    positions: rows.length,
    wallets: 0,
    markets: 0,
    valueUsd: 0,
    costUsd: 0,
    pnlUsd: 0,
    up: 0,
    down: 0,
    fresh: 0,
    freshUsd: 0,
    hedged: 0,
    payoutUsd: 0,
  };
  for (const r of rows) {
    wallets.add(r.wallet);
    markets.add(r.conditionId);
    k.valueUsd += r.valueUsd;
    k.costUsd += r.costUsd;
    k.pnlUsd += r.pnlUsd;
    if (r.pnlUsd > FLAT_USD) k.up += 1;
    else if (r.pnlUsd < -FLAT_USD) k.down += 1;
    if (holdMatches(r.heldSec, "fresh")) {
      k.fresh += 1;
      k.freshUsd += r.valueUsd;
    }
    if (r.hedged) k.hedged += 1;
    k.payoutUsd += r.size;
  }
  k.wallets = wallets.size;
  k.markets = markets.size;
  return k;
}

/* ---------------------------------------------------------------- 地址栏 */

export interface PositionsQuery {
  /** 金额下限(接口的参数)。 */
  minUsd: number;
  hold: HoldFilter;
  /** 搜索词。 */
  q: string;
  /** null = 默认排序(市值从大到小)。 */
  sort: SortState | null;
}

export const DEFAULT_POSITIONS_QUERY: PositionsQuery = {
  minUsd: DEFAULT_POSITION_MIN_USD,
  hold: "all",
  q: "",
  sort: null,
};

export const POSITION_SORT_KEYS = [
  "market",
  "side",
  "wallet",
  "value",
  "avg",
  "price",
  "pnl",
  "roi",
  "held",
  "last",
  "score",
  "cat",
  "cost",
  "size",
  "end",
] as const;

export const DEFAULT_POSITIONS_SORT: SortState = { key: "value", dir: "desc" };
/** 「低价埋伏」默认按成本从大到小:押了多少钱。 */
export const DEFAULT_CHEAP_SORT: SortState = { key: "cost", dir: "desc" };

export function defaultSort(mode: PositionsMode): SortState {
  return mode === "cheap" ? DEFAULT_CHEAP_SORT : DEFAULT_POSITIONS_SORT;
}

export function defaultPositionsQuery(mode: PositionsMode): PositionsQuery {
  return { ...DEFAULT_POSITIONS_QUERY, minUsd: defaultMinUsd(mode) };
}

/**
 * 读地址栏里这一视图自己的那几样(view=positions 由页面认);每个参数都验过,认不出来的回到
 * 默认。金额下限在地址栏里叫 usd(min 是「按市场」视图的最少钱包数)。
 */
export function parsePositionsQuery(
  search: string,
  mode: PositionsMode = "positions",
): PositionsQuery {
  const p = new URLSearchParams(search);
  const usd = p.get("usd");
  const minUsd =
    minUsdChoices(mode).find((n) => String(n) === usd) ?? defaultMinUsd(mode);
  const holdRaw = p.get("hold");
  const hold: HoldFilter = (HOLD_FILTERS as readonly string[]).includes(
    holdRaw ?? "",
  )
    ? (holdRaw as HoldFilter)
    : "all";
  const key = p.get("sort");
  const sort: SortState | null =
    key != null && (POSITION_SORT_KEYS as readonly string[]).includes(key)
      ? { key, dir: p.get("dir") === "asc" ? "asc" : "desc" }
      : null;
  return {
    minUsd,
    hold,
    q: (p.get("q") ?? "").trim().slice(0, QUERY_MAX_LEN),
    sort,
  };
}

/** 写回地址栏的那几样(页面把 view 写在前面、全局筛选的接在后面);等于默认的不写。 */
export function positionsQueryEntries(
  q: PositionsQuery,
  mode: PositionsMode = "positions",
): [string, string | null][] {
  const def = defaultSort(mode);
  const sort =
    q.sort && !(q.sort.key === def.key && q.sort.dir === def.dir)
      ? q.sort
      : null;
  return [
    ["usd", q.minUsd === defaultMinUsd(mode) ? null : String(q.minUsd)],
    ["hold", q.hold === "all" ? null : q.hold],
    ["q", q.q.trim() === "" ? null : q.q.trim()],
    ["sort", sort?.key ?? null],
    ["dir", sort && sort.dir === "asc" ? "asc" : null],
  ];
}
