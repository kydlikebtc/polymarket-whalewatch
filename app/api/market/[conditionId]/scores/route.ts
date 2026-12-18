import { subjectFor } from "../../../../../lib/actorGuard";
import { guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import {
  readMarketScores,
  type MarketScores,
} from "../../../../../lib/liveEdge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 市场卡复盘区的「比分时间轴」（Y14 / T39）。**零上游**：读引擎录下的 sports_scores（lib/sportsScores.ts）和本站
// 记下的大额、聪明钱告警，比分变化后 30 秒内的大单标「比分变化后」（lib/liveEdge.ts）。不是体育盘、没录到比分就是
// scores: null。比分官方说明仅供参考、可能延迟：只展示，不进任何信号。站内专用，不在对外契约里。

const CID_RE = /^0x[0-9a-fA-F]{64}$/;
/** 与持仓者发言同一档：纯本地读，打开市场卡就读。 */
const LIMITS = { perIp: 60, global: 600, cost: 1 };

export interface MarketScoresResponse {
  conditionId: string;
  scores: MarketScores | null;
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ conditionId: string }> },
) {
  const { conditionId: raw } = await params;
  const conditionId = String(raw ?? "").toLowerCase();
  if (!CID_RE.test(conditionId)) {
    return Response.json({ error: "bad conditionId" }, { status: 400 });
  }
  try {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      const limited = guardExpensive(
        req,
        "market-scores",
        LIMITS,
        {},
        undefined,
        subjectFor(req, db, LIMITS),
      );
      if (limited) return limited;
      const body: MarketScoresResponse = {
        conditionId,
        scores: readMarketScores(db, conditionId),
      };
      // 比赛进行中比分一分钟内就会变：缓存短一点。
      return Response.json(body, {
        headers: { "Cache-Control": "public, max-age=30" },
      });
    } finally {
      db.close();
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/market/scores] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
