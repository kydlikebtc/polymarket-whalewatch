import { guardExpensive } from "../../../../lib/apiGuard";
import {
  composeWinnersView,
  fetchBiggestWinners,
  lookupWallets,
  BOARD_TOP,
  WINNERS_CATEGORIES,
  WINNERS_PERIODS,
  type BigWin,
  type WinnersCategory,
  type WinnersPeriod,
} from "../../../../lib/bigWinners";
import { openDb } from "../../../../lib/db";
import {
  fetchLeaderboard,
  type LeaderboardRow,
} from "../../../../lib/leaderboard";
import { createPromiseCache } from "../../../../lib/promiseCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 发现页「大赢家」视图(2026-11-03)。一份视图 = /v2/biggest-winners 1 次 +
// 同时段同分类的盈利榜 1 次。键空间只有 2 个时段 × 3 个分类,每个键全站共用
// 10 分钟缓存,所以上游开销不随访问量涨。本站读数(池子、候选、做市)每次现读本地。
const CACHE_TTL_MS = 10 * 60_000;
const upstream = createPromiseCache<{
  wins: BigWin[];
  board: LeaderboardRow[] | null;
  fetchedAt: number;
}>(CACHE_TTL_MS);

const BOARD_PERIOD = { day: "DAY", week: "WEEK" } as const;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const period = (url.searchParams.get("period") ?? "day") as WinnersPeriod;
  const category = (url.searchParams.get("category") ??
    "overall") as WinnersCategory;
  if (
    !WINNERS_PERIODS.includes(period) ||
    !WINNERS_CATEGORIES.includes(category)
  ) {
    return Response.json({ error: "bad period or category" }, { status: 400 });
  }
  const limited = guardExpensive(
    req,
    "discovery-winners",
    { perIp: 30, global: 120 },
    { winners: [], board: null },
  );
  if (limited) return limited;
  try {
    const snap = await upstream(`${period}:${category}`, async () => {
      const [wins, board] = await Promise.all([
        fetchBiggestWinners(period, category),
        // 榜单只是第二张表:拿不到就降级成 null,不连累大赢家。
        fetchLeaderboard({
          period: BOARD_PERIOD[period],
          maxEntries: BOARD_TOP,
          category: category === "overall" ? undefined : category,
          cacheBust: true,
        }).catch((e) => {
          console.warn("[/api/discovery/winners] board failed:", e);
          return null;
        }),
      ]);
      return { wins, board, fetchedAt: Math.floor(Date.now() / 1000) };
    });
    const nowSec = Math.floor(Date.now() / 1000);
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    let locals;
    try {
      locals = lookupWallets(
        db,
        [
          ...snap.wins.map((w) => w.wallet),
          ...(snap.board ?? []).map((r) => r.proxyWallet),
        ],
        nowSec,
      );
    } finally {
      db.close();
    }
    return Response.json(
      composeWinnersView({
        period,
        category,
        fetchedAt: snap.fetchedAt,
        wins: snap.wins,
        board: snap.board,
        locals,
        nowSec,
      }),
      { headers: { "Cache-Control": "public, max-age=60" } },
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/discovery/winners] failed:", message);
    return Response.json(
      { winners: [], board: null, error: message },
      { status: 500 },
    );
  }
}
