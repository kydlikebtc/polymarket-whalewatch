import {
  WINNERS_CATEGORIES,
  WINNERS_PERIODS,
  type WinnersCategory,
  type WinnersPeriod,
} from "../../../lib/bigWinners";
import { gateContract } from "../../../lib/contractAccess";
import { toBigWinners, VIEW_NOTICE } from "../../../lib/contractViews";
import { openDb } from "../../../lib/db";
import {
  composeWinners,
  getWinnersSnapshot,
  WINNERS_LIMITS,
} from "../../../lib/winnersService";
import type { BigWinnersResponse } from "../../../lib/contractResponses";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 对外的大赢家(2026-11-03,docs/api-access.md §18)。站内 /api/discovery/winners
// 的对外面。上游部分(/v2/biggest-winners + 同时段的盈利榜)走全站共用的那份
// 10 分钟缓存(lib/winnersService):键空间只有 2 个时段 × 3 个分类,订阅方再多,
// 对 Polymarket 的开销也不涨。本站读数每次现读本地。
//
// 带 key、realtime 专属、不需要范围(与持仓榜同一套理由);限流与站内共用全站
// 上限(路由名 discovery-winners),主体按 key。上游没答上来回 502 —— 与 500
// 分开,订阅方据此知道「稍后重试」而不是「报给运营者」。

export async function GET(req: Request) {
  const url = new URL(req.url);
  const periodRaw = url.searchParams.get("period") ?? "";
  const period: WinnersPeriod = (WINNERS_PERIODS as readonly string[]).includes(
    periodRaw,
  )
    ? (periodRaw as WinnersPeriod)
    : "day";
  const categoryRaw = url.searchParams.get("category") ?? "";
  const category: WinnersCategory = (
    WINNERS_CATEGORIES as readonly string[]
  ).includes(categoryRaw)
    ? (categoryRaw as WinnersCategory)
    : "overall";

  // 等上游时不拿着库连接:鉴权一趟、组装一趟,各开各关。
  try {
    const authDb = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      const gate = gateContract(req, authDb, {
        what: "big winners",
        rateLimit: { route: "discovery-winners", limits: WINNERS_LIMITS },
      });
      if (!gate.ok) return gate.response;
    } finally {
      authDb.close();
    }

    let snap;
    try {
      snap = await getWinnersSnapshot(period, category);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.warn("[/api/big-winners] upstream failed:", message);
      return Response.json(
        { error: `upstream fetch failed — retry shortly (${message})` },
        { status: 502 },
      );
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      return Response.json({
        updatedAt: nowSec,
        ...toBigWinners(composeWinners(db, snap, period, category, nowSec)),
        notice: VIEW_NOTICE,
      } satisfies BigWinnersResponse);
    } finally {
      db.close();
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/big-winners] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
