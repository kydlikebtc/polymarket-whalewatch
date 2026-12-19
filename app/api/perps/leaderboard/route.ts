import { guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  parseLeaderSort,
  parseLeaderWindow,
  readPerpsLeaderboard,
  readPerpsWins,
} from "../../../../lib/perps/leaderboard";
import { perpsGatedFetcher, readPerpsRun } from "../../../../lib/perps/loop";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 永续排行榜页（/perps/leaderboard，Y10 / T32）的页面接口。?window=day|week|month|all&sort=pnl|roi|volume|value，
// 认不出的值用周 × 盈亏。上游官方排行榜各取前 100，进程里缓存 10 分钟（lib/perps/leaderboard.ts），读失败给上一次
// 的并标明。永续数据这一期只在页面上：这条接口不进契约文档、OpenAPI 和 MCP。
// Z2：sort=wins 给单笔盈利榜（上游 leaderboard/wins，最多 100 行，缓存 5 分钟），回的是 PerpsWinsView。
export async function GET(req: Request) {
  const limited = guardExpensive(
    req,
    "perps-leaderboard",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  const q = new URL(req.url).searchParams;
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    const deps = {
      fetcher: perpsGatedFetcher(),
      engineNextAllowedAt: readPerpsRun(db)?.nextAllowedAt ?? null,
    };
    if (q.get("sort") === "wins") {
      const wins = await readPerpsWins(
        db,
        parseLeaderWindow(q.get("window")),
        deps,
      );
      return Response.json(wins, {
        headers: { "Cache-Control": "public, max-age=60" },
      });
    }
    const view = await readPerpsLeaderboard(
      db,
      parseLeaderWindow(q.get("window")),
      parseLeaderSort(q.get("sort")),
      deps,
    );
    return Response.json(view, {
      headers: { "Cache-Control": "public, max-age=60" },
    });
  } catch (error) {
    console.error("[/api/perps/leaderboard] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  } finally {
    db.close();
  }
}
