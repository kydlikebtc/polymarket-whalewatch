import { subjectFor } from "../../../../../lib/actorGuard";
import { guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import {
  readMarketRewardCard,
  type MarketRewardCard,
} from "../../../../../lib/rewardsBoard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 市场卡的「流动性奖励」（Z4，2026-12-18）。**零上游**：读奖励循环每 30 分钟存下的 rewards_latest 和盘口估算
// 的门槛（lib/rewardsBoard.ts），打开市场卡就读。站内专用。这个市场没有奖励（不在每天 ≥ $1 的列表里）回
// { reward: null }，页面什么都不画。

const CID_RE = /^0x[0-9a-fA-F]{64}$/;
/** 与结算说明同一档：纯本地读，打开市场卡就读。 */
const LIMITS = { perIp: 60, global: 600, cost: 1 };

export interface MarketRewardsResponse {
  conditionId: string;
  reward: MarketRewardCard | null;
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
        "market-rewards",
        LIMITS,
        {},
        undefined,
        subjectFor(req, db, LIMITS),
      );
      if (limited) return limited;
      const body: MarketRewardsResponse = {
        conditionId,
        reward: readMarketRewardCard(
          db,
          conditionId,
          Math.floor(Date.now() / 1000),
        ),
      };
      return Response.json(body, {
        headers: { "Cache-Control": "public, max-age=300" },
      });
    } finally {
      db.close();
    }
  } catch (error) {
    console.error("[/api/market/rewards] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
