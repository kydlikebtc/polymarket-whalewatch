import type { DB } from "../db";
import {
  fetchPerpsLeaderboardTop,
  fetchPerpsWins,
  PerpsRateLimited,
  type PerpsBoardRead,
  type PerpsBoardSort,
  type PerpsBoardWindow,
  type PerpsFetcher,
  type PerpsWinRow,
} from "./client";
import { perpsSlug } from "./board";

// 永续排行榜页（Y10，T32）：上游官方排行榜，日、周、月、全部四个窗口 × 盈亏、回报率、成交、账户价值四种排序，
// 各取前 100（25 一页，翻 4 页），按需读、进程里缓存 10 分钟，请求过进程共用的 250 毫秒闸门。
// 盈亏排序在运行机上实测过；另外三种排序和翻页参数 12-18 用网页读取工具各读了一次，和文档一致（金丝雀探针各试一次）。
// 读失败时给上一次读到的（标明是旧的）；一次都没读到就给空表和原因。
// 周窗口按盈亏排时多一列「7 天前」：本站每天存的周盈亏榜前 500 名（perps_leaderboard_day）里 7 天前那天的名次。
//
// Z2：多一个「单笔盈利」页签（leaderboard/wins）：每一行是一次平仓赚的钱，同一个地址可以占好几行。上游一次最多给
// 100 行、不翻页，四个窗口各读一次，缓存 5 分钟；和排行榜共用进程里的退避（一边被限流，另一边也等）。

export const PERPS_BOARD_WINDOWS = ["day", "week", "month", "all"] as const;
export type PerpsLeaderWindow = (typeof PERPS_BOARD_WINDOWS)[number];
/** 页面上的四种排序 → 上游的 sort_by。 */
export const PERPS_BOARD_SORTS = ["pnl", "roi", "volume", "value"] as const;
export type PerpsLeaderSort = (typeof PERPS_BOARD_SORTS)[number];
const UPSTREAM_SORT: Record<PerpsLeaderSort, PerpsBoardSort> = {
  pnl: "pnl",
  roi: "roi",
  volume: "notional",
  value: "account_value",
};
export const PERPS_LEADER_TOP = 100;
export const PERPS_LEADER_CACHE_SEC = 600;
/** 页面上的五个页签：四种排序，加单笔盈利（Z2）。 */
export const PERPS_LEADER_TABS = [
  "pnl",
  "roi",
  "volume",
  "value",
  "wins",
] as const;
export type PerpsLeaderTab = (typeof PERPS_LEADER_TABS)[number];
/** 单笔盈利榜缓存几秒（Z2）。 */
export const PERPS_WINS_CACHE_SEC = 300;
const WEB_BACKOFF_SEC = 60;

export function parseLeaderWindow(
  v: string | null | undefined,
): PerpsLeaderWindow {
  return (PERPS_BOARD_WINDOWS as readonly string[]).includes(v ?? "")
    ? (v as PerpsLeaderWindow)
    : "week";
}
export function parseLeaderSort(v: string | null | undefined): PerpsLeaderSort {
  return (PERPS_BOARD_SORTS as readonly string[]).includes(v ?? "")
    ? (v as PerpsLeaderSort)
    : "pnl";
}

export interface PerpsLeaderRowView {
  rank: number;
  account: string;
  pnl: number | null;
  roi: number | null;
  notional: number | null;
  accountValue: number | null;
  /** 7 天前那天本站存的周盈亏榜名次（只在周 × 盈亏时给；那天不在前 500 名是 null）。 */
  rankWeekAgo: number | null;
  /** 预测盘钱包表里有这个地址。 */
  inPrediction: boolean;
}

export interface PerpsLeaderView {
  window: PerpsLeaderWindow;
  sort: PerpsLeaderSort;
  updatedAt: number;
  rows: PerpsLeaderRowView[];
  /** 上游报的榜上总人数。 */
  total: number | null;
  /** 这份数据读于何时；一次都没读到是 null。 */
  readAt: number | null;
  /** 这次读失败了，给的是上一次的。 */
  stale: boolean;
  error: string | null;
  /** 没翻够 100 行（上游的 total 更多）。 */
  short: boolean;
  /** 「7 天前」用的是哪天；不是周 × 盈亏、或者本站还没存过 7 天前的榜是 null。 */
  weekAgoDay: string | null;
}

interface Entry {
  at: number;
  read: PerpsBoardRead;
}

interface WinsEntry {
  at: number;
  rows: PerpsWinRow[];
}

export class PerpsLeaderCache {
  readonly map = new Map<string, Entry>();
  readonly inflight = new Map<string, Promise<PerpsBoardRead>>();
  /** 单笔盈利榜（Z2），按窗口。 */
  readonly wins = new Map<string, WinsEntry>();
  readonly winsInflight = new Map<string, Promise<PerpsWinRow[]>>();
  pausedUntil = 0;
}

const sharedCache = new PerpsLeaderCache();

export interface PerpsLeaderDeps {
  fetcher: PerpsFetcher;
  nowSec?: number;
  cache?: PerpsLeaderCache;
  engineNextAllowedAt?: number | null;
}

const dayOf = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 10);

function decorate(
  db: DB,
  read: PerpsBoardRead,
  window: PerpsLeaderWindow,
  sort: PerpsLeaderSort,
  nowSec: number,
): Pick<PerpsLeaderView, "rows" | "weekAgoDay"> {
  let weekAgoDay: string | null = null;
  const weekAgo = new Map<string, number>();
  if (window === "week" && sort === "pnl") {
    const d = (
      db
        .prepare(
          "SELECT MAX(day) AS d FROM perps_leaderboard_day WHERE day <= ?",
        )
        .get(dayOf(nowSec - 7 * 86_400)) as { d: string | null }
    ).d;
    if (d) {
      weekAgoDay = d;
      for (const r of db
        .prepare(
          "SELECT account, rank FROM perps_leaderboard_day WHERE day = ?",
        )
        .all(d) as { account: string; rank: number }[])
        weekAgo.set(r.account, r.rank);
    }
  }
  const accounts = read.rows.map((r) => r.account);
  const inPred = new Set<string>();
  if (accounts.length) {
    try {
      for (const r of db
        .prepare(
          `SELECT wallet FROM wallet_stats WHERE wallet IN (${accounts.map(() => "?").join(",")})`,
        )
        .all(...accounts) as { wallet: string }[])
        inPred.add(r.wallet);
    } catch {
      // 没有钱包表（测试库）：都当不在。
    }
  }
  return {
    weekAgoDay,
    rows: read.rows.map((r, i) => ({
      rank: r.rank ?? i + 1,
      account: r.account,
      pnl: r.pnl,
      roi: r.roi,
      notional: r.notional,
      accountValue: r.accountValue,
      rankWeekAgo: weekAgoDay ? (weekAgo.get(r.account) ?? null) : null,
      inPrediction: inPred.has(r.account),
    })),
  };
}

export async function readPerpsLeaderboard(
  db: DB,
  window: PerpsLeaderWindow,
  sort: PerpsLeaderSort,
  deps: PerpsLeaderDeps,
): Promise<PerpsLeaderView> {
  const now = deps.nowSec ?? Math.floor(Date.now() / 1000);
  const cache = deps.cache ?? sharedCache;
  const key = `${window}|${sort}`;
  const hit = cache.map.get(key);
  const view = (
    e: Entry,
    stale: boolean,
    error: string | null,
  ): PerpsLeaderView => ({
    window,
    sort,
    updatedAt: now,
    total: e.read.total,
    readAt: e.at,
    stale,
    error,
    short: e.read.short,
    ...decorate(db, e.read, window, sort, now),
  });
  if (hit && now - hit.at < PERPS_LEADER_CACHE_SEC)
    return view(hit, false, null);
  const empty = (error: string): PerpsLeaderView => ({
    window,
    sort,
    updatedAt: now,
    rows: [],
    total: null,
    readAt: null,
    stale: false,
    error,
    short: false,
    weekAgoDay: null,
  });
  const paused = Math.max(cache.pausedUntil, deps.engineNextAllowedAt ?? 0);
  if (paused > now) {
    const why = "上游限流，稍后再试";
    return hit ? view(hit, true, why) : empty(why);
  }
  try {
    let p = cache.inflight.get(key);
    if (!p) {
      p = fetchPerpsLeaderboardTop(
        window,
        UPSTREAM_SORT[sort],
        PERPS_LEADER_TOP,
        { fetcher: deps.fetcher },
      );
      cache.inflight.set(key, p);
      p.finally(() => cache.inflight.delete(key)).catch(() => undefined);
    }
    const read = await p;
    const e = { at: now, read };
    cache.map.set(key, e);
    return view(e, false, null);
  } catch (err) {
    if (err instanceof PerpsRateLimited)
      cache.pausedUntil =
        now + Math.max(WEB_BACKOFF_SEC, err.retryAfterSec ?? 0);
    const why = err instanceof Error ? err.message : String(err);
    return hit ? view(hit, true, why) : empty(why);
  }
}

// ---------------------------------------------------------------- 单笔盈利（Z2）

export function parseLeaderTab(v: string | null | undefined): PerpsLeaderTab {
  return (PERPS_LEADER_TABS as readonly string[]).includes(v ?? "")
    ? (v as PerpsLeaderTab)
    : "pnl";
}

export interface PerpsWinRowView {
  rank: number;
  account: string;
  instrumentId: number | null;
  /** 品种名：本站品种表里的 display_symbol，没有就用上游给的 symbol；都没有是 null。 */
  display: string | null;
  /** 本站有这个品种、没下架时的品种页路径段；否则 null（不给链接）。 */
  slug: string | null;
  side: "long" | "short" | null;
  pnl: number | null;
  /** 这一笔平仓的时刻（秒）。 */
  at: number | null;
  /** 平仓成交那一刻的杠杆；上游 11-19 起才有。 */
  leverage: number | null;
  inPrediction: boolean;
}

export interface PerpsWinsView {
  window: PerpsLeaderWindow;
  updatedAt: number;
  rows: PerpsWinRowView[];
  /** 这份数据读于何时；一次都没读到是 null。 */
  readAt: number | null;
  /** 这次读失败了，给的是上一次的。 */
  stale: boolean;
  error: string | null;
}

function decorateWins(db: DB, rows: readonly PerpsWinRow[]): PerpsWinRowView[] {
  const ids = [
    ...new Set(
      rows.map((r) => r.instrumentId).filter((x): x is number => x != null),
    ),
  ];
  const insts = new Map<
    number,
    { symbol: string; display_symbol: string | null; settled: number | null }
  >();
  if (ids.length) {
    try {
      for (const r of db
        .prepare(
          `SELECT instrument_id, symbol, display_symbol, settled FROM perps_instruments WHERE instrument_id IN (${ids.map(() => "?").join(",")})`,
        )
        .all(...ids) as {
        instrument_id: number;
        symbol: string;
        display_symbol: string | null;
        settled: number | null;
      }[])
        insts.set(r.instrument_id, r);
    } catch {
      // 没有品种表（测试库）：只用上游给的名字。
    }
  }
  const accounts = [...new Set(rows.map((r) => r.account))];
  const inPred = new Set<string>();
  if (accounts.length) {
    try {
      for (const r of db
        .prepare(
          `SELECT wallet FROM wallet_stats WHERE wallet IN (${accounts.map(() => "?").join(",")})`,
        )
        .all(...accounts) as { wallet: string }[])
        inPred.add(r.wallet);
    } catch {
      // 没有钱包表（测试库）：都当不在。
    }
  }
  return rows.map((r, i) => {
    const inst = r.instrumentId != null ? insts.get(r.instrumentId) : undefined;
    return {
      rank: r.rank ?? i + 1,
      account: r.account,
      instrumentId: r.instrumentId,
      display: inst?.display_symbol ?? inst?.symbol ?? r.symbol,
      slug: inst && inst.settled !== 1 ? perpsSlug(inst.symbol) : null,
      side: r.side,
      pnl: r.pnl,
      at: r.at,
      leverage: r.leverage,
      inPrediction: inPred.has(r.account),
    };
  });
}

/** 单笔盈利榜（Z2）：一个窗口读一次上游（最多 100 行），缓存 5 分钟；读失败给上一次的并标明。 */
export async function readPerpsWins(
  db: DB,
  window: PerpsLeaderWindow,
  deps: PerpsLeaderDeps,
): Promise<PerpsWinsView> {
  const now = deps.nowSec ?? Math.floor(Date.now() / 1000);
  const cache = deps.cache ?? sharedCache;
  const hit = cache.wins.get(window);
  const view = (
    e: WinsEntry,
    stale: boolean,
    error: string | null,
  ): PerpsWinsView => ({
    window,
    updatedAt: now,
    rows: decorateWins(db, e.rows),
    readAt: e.at,
    stale,
    error,
  });
  if (hit && now - hit.at < PERPS_WINS_CACHE_SEC) return view(hit, false, null);
  const empty = (error: string): PerpsWinsView => ({
    window,
    updatedAt: now,
    rows: [],
    readAt: null,
    stale: false,
    error,
  });
  const paused = Math.max(cache.pausedUntil, deps.engineNextAllowedAt ?? 0);
  if (paused > now) {
    const why = "上游限流，稍后再试";
    return hit ? view(hit, true, why) : empty(why);
  }
  try {
    let p = cache.winsInflight.get(window);
    if (!p) {
      p = fetchPerpsWins(window, { fetcher: deps.fetcher }).then((l) => l.rows);
      cache.winsInflight.set(window, p);
      p.finally(() => cache.winsInflight.delete(window)).catch(() => undefined);
    }
    const rows = await p;
    const e = { at: now, rows };
    cache.wins.set(window, e);
    return view(e, false, null);
  } catch (err) {
    if (err instanceof PerpsRateLimited)
      cache.pausedUntil =
        now + Math.max(WEB_BACKOFF_SEC, err.retryAfterSec ?? 0);
    const why = err instanceof Error ? err.message : String(err);
    return hit ? view(hit, true, why) : empty(why);
  }
}
