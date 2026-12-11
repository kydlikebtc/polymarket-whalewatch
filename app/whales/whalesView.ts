// 鲸鱼排行(/whales)的页面模型:纯函数,有测试(./whalesView.test.ts)。读取层是
// lib/whalesBoard.ts;这里只做页面的事:看哪一档、品类和搜索词的筛选,品类下拉的选项,
// 表上方的指标,地址栏里这一页自己的参数。

import { BOARD_PERIODS, type BoardPeriod } from "../../lib/officialBoards";
import { filterCatKey, matchesFilterCat } from "../../lib/siteFilterRules";
import type { BoardWhaleRow, PoolWhaleRow } from "../../lib/whalesBoard";
import { queryTokens, QUERY_MAX_LEN } from "../markets/marketsView";
import type { SortState } from "../table/tableModel";

export { QUERY_MAX_LEN };

/** 池内钱包一档,加四张官方榜。 */
export const WHALE_VIEWS = ["pool", ...BOARD_PERIODS] as const;
export type WhaleView = (typeof WHALE_VIEWS)[number];

export const isBoardView = (v: WhaleView): v is BoardPeriod => v !== "pool";

/** 四舍五入到整美元以后是 0 的盈亏算持平(和全市场总表的净流同一条)。 */
export const FLAT_USD = 0.5;

/**
 * 战绩读数比这更旧,近 7 天、近 30 天下面写读的时间。战绩缓存一天(lib/walletStats.ts):
 * 每天补池子时重读榜上的钱包,别的钱包要等有人用到它(钱包档案、自测、大单流的战绩
 * 徽章)才重读。
 */
export const STATS_FRESH_SEC = 36 * 3600;

/** 战绩读数超过 STATS_FRESH_SEC 时给出它有多旧(秒);新的或没有读数给 null。 */
export function readAgeSec(
  statsAt: number | null,
  nowSec: number,
): number | null {
  if (statsAt == null) return null;
  const age = nowSec - statsAt;
  return age > STATS_FRESH_SEC ? age : null;
}

/* ---------------------------------------------------------------- 搜索 */

/**
 * 搜索词:空格分开的每个词都要对上。0x 开头的词是地址的开头;别的词在名字里出现就算
 * (不拿地址中间的几位去对,免得一串数字对上一大片)。
 */
export function walletMatches(
  address: string,
  name: string | null,
  tokens: readonly string[],
): boolean {
  const a = address.toLowerCase();
  const n = (name ?? "").toLowerCase();
  return tokens.every((tok) =>
    tok.startsWith("0x") ? a.startsWith(tok) : n.includes(tok),
  );
}

/** 池内钱包有没有可算主攻品类的仓:持仓快照里有、现值大于 0。 */
const holds = (r: PoolWhaleRow): boolean =>
  r.exposure != null && r.exposure > 0;

/**
 * 池内钱包这一档显示哪些行(顺序不变,排序归表格组件)。品类按主攻品类筛:选了品类,
 * 没有仓的钱包不算在任何一个品类里;有仓、仓位的事件都查不到品类的算「其他」。
 */
export function filterPool(
  rows: readonly PoolWhaleRow[],
  q: string,
  cat: string | null,
): PoolWhaleRow[] {
  const tokens = queryTokens(q);
  return rows.filter((r) => {
    if (cat != null && !(holds(r) && matchesFilterCat(r.mainCat, cat))) {
      return false;
    }
    return tokens.length === 0 || walletMatches(r.address, r.name, tokens);
  });
}

/**
 * 这段时间没有成交的官方榜行(下一轮脑暴 W1,2026-12-11):榜上给的成交是 0,盈利来自赎回旧仓
 * 或者转入(12-10 起周榜前 20 里有 13 行是这种,第一名 $7,035,000,仓位是 2021–23 年的、
 * 均价 0)。成交不知道(null)的不算。页面默认把它们排到最后,标「未交易(赎回或转入)」。
 */
export function isIdleBoardRow(r: Pick<BoardWhaleRow, "volume">): boolean {
  return r.volume === 0;
}

/** 官方榜这一档显示哪些行。官方榜是全站的榜,不分品类,只按搜索词筛。 */
export function filterBoard(
  rows: readonly BoardWhaleRow[],
  q: string,
): BoardWhaleRow[] {
  const tokens = queryTokens(q);
  if (tokens.length === 0) return [...rows];
  return rows.filter((r) => walletMatches(r.address, r.name, tokens));
}

/**
 * 筛选条品类下拉的选项:每个主攻品类有几个池内钱包,按这些钱包的敞口合计从大到小。不看
 * 搜索词,免得选项随着打字跳来跳去。
 */
export function poolCategoryOptions(
  rows: readonly PoolWhaleRow[],
): { key: string; markets: number }[] {
  const by = new Map<string, { n: number; usd: number }>();
  for (const r of rows) {
    if (!holds(r)) continue;
    const key = filterCatKey(r.mainCat);
    const a = by.get(key) ?? { n: 0, usd: 0 };
    a.n += 1;
    a.usd += r.exposure ?? 0;
    by.set(key, a);
  }
  return [...by.entries()]
    .sort((a, b) => b[1].usd - a[1].usd || a[0].localeCompare(b[0]))
    .map(([key, a]) => ({ key, markets: a.n }));
}

/* ---------------------------------------------------------------- 名次 */

/** 一个池内钱包上了哪几张官方榜、第几名,按日、周、月、总的顺序。 */
export function rankList(
  ranks: Partial<Record<BoardPeriod, number>>,
): { period: BoardPeriod; rank: number }[] {
  const out: { period: BoardPeriod; rank: number }[] = [];
  for (const period of BOARD_PERIODS) {
    const rank = ranks[period];
    if (rank != null) out.push({ period, rank });
  }
  return out;
}

/** 排序用:几张榜里最好的名次;一张都没上是 null(排在最后)。 */
export function bestRank(
  ranks: Partial<Record<BoardPeriod, number>>,
): number | null {
  const all = rankList(ranks).map((r) => r.rank);
  return all.length > 0 ? Math.min(...all) : null;
}

/* ---------------------------------------------------------------- 指标 */

export interface PoolKpis {
  wallets: number;
  whitelist: number;
  /** 有持仓读数的钱包的敞口合计;一个读数都没有是 null。 */
  exposure: number | null;
  exposureWallets: number;
  /** 有钱包的仓位没翻完:合计是下限。 */
  exposureLowerBound: boolean;
  /** 近 7 天赚了、亏了的钱包数,和有这个读数的钱包数。 */
  up7d: number;
  down7d: number;
  known7d: number;
  /** 上了至少一张官方榜的钱包数;其中在周榜上的。 */
  onBoards: number;
  onWeek: number;
}

/** 池内钱包那一档表上方的指标:对表里显示的这一批算,和下面的表永远是同一批。 */
export function poolKpis(rows: readonly PoolWhaleRow[]): PoolKpis {
  const k: PoolKpis = {
    wallets: rows.length,
    whitelist: 0,
    exposure: null,
    exposureWallets: 0,
    exposureLowerBound: false,
    up7d: 0,
    down7d: 0,
    known7d: 0,
    onBoards: 0,
    onWeek: 0,
  };
  for (const r of rows) {
    if (r.isWhitelist) k.whitelist += 1;
    if (r.exposure != null) {
      k.exposure = (k.exposure ?? 0) + r.exposure;
      k.exposureWallets += 1;
      if (!r.exposureFull) k.exposureLowerBound = true;
    }
    if (r.pnl7d != null) {
      k.known7d += 1;
      if (r.pnl7d > FLAT_USD) k.up7d += 1;
      else if (r.pnl7d < -FLAT_USD) k.down7d += 1;
    }
    if (rankList(r.ranks).length > 0) k.onBoards += 1;
    if (r.ranks.week != null) k.onWeek += 1;
  }
  return k;
}

export interface BoardKpis {
  rows: number;
  /** 在本站池子里的(含白名单),其中白名单的。 */
  inPool: number;
  whitelist: number;
  /** 30 天内有候选证据、还没进池子的。 */
  candidates: number;
  /** 榜上这些钱包这段时间的盈利加起来;一行都没有是 null。 */
  pnlSum: number | null;
  /** 其中这段时间没有成交的(isIdleBoardRow)。 */
  idle: number;
}

export function boardKpis(rows: readonly BoardWhaleRow[]): BoardKpis {
  const k: BoardKpis = {
    rows: rows.length,
    inPool: 0,
    whitelist: 0,
    candidates: 0,
    pnlSum: null,
    idle: 0,
  };
  for (const r of rows) {
    if (isIdleBoardRow(r)) k.idle += 1;
    if (r.status === "pool" || r.status === "whitelist") k.inPool += 1;
    if (r.status === "whitelist") k.whitelist += 1;
    if (r.status === "candidate") k.candidates += 1;
    k.pnlSum = (k.pnlSum ?? 0) + r.pnl;
  }
  return k;
}

/* ---------------------------------------------------------------- 地址栏 */

export interface WhalesQuery {
  view: WhaleView;
  /** 搜索词。 */
  q: string;
  /** null = 这一档的默认排序。 */
  sort: SortState | null;
  /**
   * 官方榜上没有成交的行跟别的行一起按名次排(W1);默认 false = 排到最后。地址栏 idle=rank。
   * 只管官方榜那几档。
   */
  idleInRank: boolean;
}

export const DEFAULT_WHALES_QUERY: WhalesQuery = {
  view: "pool",
  q: "",
  sort: null,
  idleInRank: false,
};

export const POOL_SORT_KEYS = [
  "wallet",
  "score",
  "pnl7d",
  "pnl30d",
  "netPnl",
  "economicPnl",
  "winRate",
  "follow",
  "roi",
  "exposure",
  "mainCat",
  "ranks",
] as const;
export const BOARD_SORT_KEYS = [
  "rank",
  "wallet",
  "pnl",
  "volume",
  "status",
  "exposure",
  "mainCat",
] as const;

/** 池内钱包按本站评分从高到低;官方榜按名次。 */
export function defaultSort(view: WhaleView): SortState {
  return isBoardView(view)
    ? { key: "rank", dir: "asc" }
    : { key: "score", dir: "desc" };
}

const sortKeysOf = (view: WhaleView): readonly string[] =>
  isBoardView(view) ? BOARD_SORT_KEYS : POOL_SORT_KEYS;

/** 读地址栏里这一页自己的那几样;每个参数都验过,认不出来的回到默认。 */
export function parseWhalesQuery(search: string): WhalesQuery {
  const p = new URLSearchParams(search);
  const v = p.get("v");
  const view: WhaleView =
    v != null && (WHALE_VIEWS as readonly string[]).includes(v)
      ? (v as WhaleView)
      : "pool";
  const key = p.get("sort");
  const sort: SortState | null =
    key != null && sortKeysOf(view).includes(key)
      ? { key, dir: p.get("dir") === "asc" ? "asc" : "desc" }
      : null;
  return {
    view,
    q: (p.get("q") ?? "").trim().slice(0, QUERY_MAX_LEN),
    sort,
    idleInRank: p.get("idle") === "rank",
  };
}

/** 写回地址栏的那几样(页面把全局筛选的接在后面);等于默认的不写。 */
export function whalesQueryEntries(q: WhalesQuery): [string, string | null][] {
  const def = defaultSort(q.view);
  const sort =
    q.sort && !(q.sort.key === def.key && q.sort.dir === def.dir)
      ? q.sort
      : null;
  return [
    ["v", q.view === "pool" ? null : q.view],
    ["q", q.q.trim() === "" ? null : q.q.trim()],
    ["sort", sort?.key ?? null],
    ["dir", sort && sort.dir === "asc" ? "asc" : null],
    ["idle", q.idleInRank && isBoardView(q.view) ? "rank" : null],
  ];
}
