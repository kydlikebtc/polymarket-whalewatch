import { subjectFor } from "../../../../../lib/actorGuard";
import { guardExpensive } from "../../../../../lib/apiGuard";
import {
  readMarketClarifications,
  type StoredClarification,
} from "../../../../../lib/clarifications";
import { openDb } from "../../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 市场卡的「结算说明」(下一轮脑暴 W3,2026-12-11)。**零上游**:读引擎每 10 分钟从 gamma
// /market-clarifications 存下的说明(lib/clarifications.ts),打开市场卡就读。站内专用。
// 一个市场最多回 20 条,新的在前;一条都没有回空数组,页面什么都不画。

const CID_RE = /^0x[0-9a-fA-F]{64}$/;
/** 与成交额历史同一档:纯本地读,打开市场卡就读。 */
const LIMITS = { perIp: 60, global: 600, cost: 1 };

export interface MarketClarificationsResponse {
  conditionId: string;
  items: Pick<
    StoredClarification,
    "id" | "content" | "postedAt" | "visibleAt"
  >[];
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
        "market-clarifications",
        LIMITS,
        {},
        undefined,
        subjectFor(req, db, LIMITS),
      );
      if (limited) return limited;
      const body: MarketClarificationsResponse = {
        conditionId,
        items: readMarketClarifications(db, conditionId).map((c) => ({
          id: c.id,
          content: c.content,
          postedAt: c.postedAt,
          visibleAt: c.visibleAt,
        })),
      };
      return Response.json(body, {
        headers: { "Cache-Control": "public, max-age=300" },
      });
    } finally {
      db.close();
    }
  } catch (error) {
    console.error("[/api/market/clarifications] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
