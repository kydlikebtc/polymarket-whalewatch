import { guardExpensive } from "../../../../lib/apiGuard";
import {
  WINNERS_CATEGORIES,
  WINNERS_PERIODS,
  type WinnersCategory,
  type WinnersPeriod,
} from "../../../../lib/bigWinners";
import { openDb } from "../../../../lib/db";
import {
  composeWinners,
  getWinnersSnapshot,
  WINNERS_LIMITS,
} from "../../../../lib/winnersService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 发现页「大赢家」视图(2026-11-03)。一份视图 = /v2/biggest-winners 1 次 +
// 同时段同分类的盈利榜 1 次。键空间只有 2 个时段 × 3 个分类,每个键全站共用
// 10 分钟缓存,所以上游开销不随访问量涨。本站读数(池子、候选、做市)每次现读本地。
// 上游缓存在 lib/winnersService,与对外的 /api/big-winners 共用同一份。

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
    WINNERS_LIMITS,
    { winners: [], board: null },
  );
  if (limited) return limited;
  try {
    const snap = await getWinnersSnapshot(period, category);
    const nowSec = Math.floor(Date.now() / 1000);
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      return Response.json(
        composeWinners(db, snap, period, category, nowSec),
        { headers: { "Cache-Control": "public, max-age=60" } },
      );
    } finally {
      db.close();
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/discovery/winners] failed:", message);
    return Response.json(
      { winners: [], board: null, error: message },
      { status: 500 },
    );
  }
}
