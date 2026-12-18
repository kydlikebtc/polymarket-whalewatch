import { subjectFor } from "../../../../../lib/actorGuard";
import { guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import {
  readMarketComments,
  type HolderComment,
} from "../../../../../lib/holderComments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 市场卡的「持仓者发言」（Y15 / T37）。**零上游**：读引擎每小时存下的 holder_comments（lib/holderComments.ts），
// 这个市场最近 30 天的，最多 5 条。不在未平仓量前 50、没读过、没有够格的发言就是空列表。站内专用，不在对外契约里。

const CID_RE = /^0x[0-9a-fA-F]{64}$/;
/** 与做市商库存同一档：纯本地读，打开市场卡就读。 */
const LIMITS = { perIp: 60, global: 600, cost: 1 };

export interface MarketVoicesResponse {
  conditionId: string;
  comments: HolderComment[];
  total: number;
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
        "market-voices",
        LIMITS,
        {},
        undefined,
        subjectFor(req, db, LIMITS),
      );
      if (limited) return limited;
      const r = readMarketComments(
        db,
        conditionId,
        Math.floor(Date.now() / 1000),
      );
      const body: MarketVoicesResponse = { conditionId, ...r };
      return Response.json(body, {
        headers: { "Cache-Control": "public, max-age=300" },
      });
    } finally {
      db.close();
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/market/voices] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
