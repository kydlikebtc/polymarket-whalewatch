import {
  BOARD_TOP,
  composeWinnersView,
  fetchBiggestWinners,
  lookupWallets,
  winKey,
  type BigWin,
  type WinnersCategory,
  type WinnersPeriod,
  type WinnersView,
} from "./bigWinners";
import type { DB } from "./db";
import { fetchLeaderboard, type LeaderboardRow } from "./leaderboard";
import { createPromiseCache } from "./promiseCache";
import {
  holdingsArchiveFrom,
  loadBacktracks,
  type WinnerBacktrack,
} from "./winnerBacktrack";
import { logBigWinSightings } from "./bigWinSightings";
import {
  logWinnerLeads,
  readLeadsSummary,
  type LeadsSummary,
} from "./winnerLeads";

// 大赢家的取数与组装(2026-11-03)。站内 /api/discovery/winners 与对外
// /api/big-winners 共用这一份:上游缓存只有一份,两条路由加起来对 Polymarket 的
// 开销仍是「6 个键 × 每 10 分钟至多 1 次」,不随订阅方或访客数涨。
//
// 单独成文件而不放进 lib/bigWinners:路由测试 mock 的是 bigWinners 的
// fetchBiggestWinners 导出,同一模块内部的调用绕得过 mock,从这里 import 才走得到。

const CACHE_TTL_MS = 10 * 60_000;

/**
 * 限流档。上游开销由上面的共用缓存封顶,这道闸挡的是组装(每次现读本地读数)的
 * 开销。站内按访客、对外按 key 计主体预算,全站上限(guardExpensive 的路由名
 * discovery-winners)两边共用。
 */
export const WINNERS_LIMITS = { perIp: 30, global: 120 };

export interface WinnersSnapshot {
  wins: BigWin[];
  board: LeaderboardRow[] | null;
  fetchedAt: number;
}

const upstream = createPromiseCache<WinnersSnapshot>(CACHE_TTL_MS);

const BOARD_PERIOD = { day: "DAY", week: "WEEK" } as const;

/** 一份视图的上游部分:大赢家 1 次 + 同时段同分类的盈利榜 1 次,全站共用。 */
export function getWinnersSnapshot(
  period: WinnersPeriod,
  category: WinnersCategory,
): Promise<WinnersSnapshot> {
  return upstream(`${period}:${category}`, async () => {
    const [wins, board] = await Promise.all([
      fetchBiggestWinners(period, category),
      // 榜单只是第二张表:拿不到就降级成 null,不连累大赢家。
      fetchLeaderboard({
        period: BOARD_PERIOD[period],
        maxEntries: BOARD_TOP,
        category: category === "overall" ? undefined : category,
        cacheBust: true,
      }).catch((e) => {
        console.warn("[winners] board failed:", e);
        return null;
      }),
    ]);
    return { wins, board, fetchedAt: Math.floor(Date.now() / 1000) };
  });
}

// 每份快照只记一次线索:同一份快照(同一个键、同一个取数时刻)在 10 分钟缓存里
// 会被组装很多次,不必每次都写库。只记这个进程见过的,重启后多记一遍也无妨(幂等)。
const leadsLogged = new Set<string>();
const LEADS_LOGGED_MAX = 64;

/**
 * 上游快照 + 本站读数(池子、候选、做市、结算前的回溯,每次现读本地)→ 视图,
 * 顺手把池外的大赢家记成线索。路由先等完上游再开库调这里 —— 不拿着连接等网络。
 * 回溯、记线索、线索读数各自出错只降级那一块(打日志),大赢家照常出。
 */
export function composeWinners(
  db: DB,
  snap: WinnersSnapshot,
  period: WinnersPeriod,
  category: WinnersCategory,
  nowSec: number,
): WinnersView {
  const locals = lookupWallets(
    db,
    [
      ...snap.wins.map((w) => w.wallet),
      ...(snap.board ?? []).map((r) => r.proxyWallet),
    ],
    nowSec,
  );
  let backtracks = new Map<string, WinnerBacktrack | null>();
  let archiveFrom: string | null = null;
  try {
    const judged = loadBacktracks(db, snap.wins);
    backtracks = new Map(snap.wins.map((w, i) => [winKey(w), judged[i]]));
    archiveFrom = holdingsArchiveFrom(db);
  } catch (e) {
    console.warn("[winners] backtrack unavailable:", e);
  }
  const view = composeWinnersView({
    period,
    category,
    fetchedAt: snap.fetchedAt,
    wins: snap.wins,
    board: snap.board,
    locals,
    nowSec,
    backtracks,
    holdingsArchiveFrom: archiveFrom,
  });

  const snapKey = `${period}:${category}:${snap.fetchedAt}`;
  if (!leadsLogged.has(snapKey)) {
    // 每一笔大赢第一次被看到的时刻(个人规则的大赢家事件,lib/bigWinSightings)。
    // 与线索分开降级:一边写失败不连累另一边。
    try {
      logBigWinSightings(db, view.winners, { period, category }, nowSec);
    } catch (e) {
      console.warn("[winners] sighting logging failed:", e);
    }
    try {
      logWinnerLeads(
        db,
        view.winners
          .filter(
            (w) =>
              (w.local.status === "none" || w.local.status === "candidate") &&
              !w.local.isMarketMaker,
          )
          .map((w) => ({
            wallet: w.wallet,
            status: w.local.status as "none" | "candidate",
            kind: w.kind,
            conditionId: w.conditionId,
            title: w.title,
            pnlUsd: w.pnlUsd,
            resolvedAt: w.resolvedAt,
          })),
        category,
        nowSec,
      );
      if (leadsLogged.size >= LEADS_LOGGED_MAX) leadsLogged.clear();
      leadsLogged.add(snapKey);
    } catch (e) {
      console.warn("[winners] lead logging failed (retried next view):", e);
    }
  }
  let leads: LeadsSummary | null = null;
  try {
    leads = readLeadsSummary(db, nowSec);
  } catch (e) {
    console.warn("[winners] leads summary unavailable:", e);
  }
  return { ...view, leads };
}
