import type { DB } from "../db";
import {
  fetchPerpsLeaderboardTop,
  PerpsRateLimited,
  type PerpsBoardRead,
  type PerpsBoardSort,
  type PerpsBoardWindow,
  type PerpsFetcher,
} from "./client";

// 永续排行榜页（Y10，T32）：上游官方排行榜，日、周、月、全部四个窗口 × 盈亏、回报率、成交、账户价值四种排序，
// 各取前 100（25 一页，翻 4 页），按需读、进程里缓存 10 分钟，请求过进程共用的 250 毫秒闸门。
// 盈亏排序在运行机上实测过；另外三种排序和翻页参数 12-18 用网页读取工具各读了一次，和文档一致（金丝雀探针各试一次）。
// 读失败时给上一次读到的（标明是旧的）；一次都没读到就给空表和原因。
// 周窗口按盈亏排时多一列「7 天前」：本站每天存的周盈亏榜前 500 名（perps_leaderboard_day）里 7 天前那天的名次。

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

export class PerpsLeaderCache {
  readonly map = new Map<string, Entry>();
  readonly inflight = new Map<string, Promise<PerpsBoardRead>>();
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
