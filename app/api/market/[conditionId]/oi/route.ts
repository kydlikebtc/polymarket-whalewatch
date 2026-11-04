import { guardExpensive } from "../../../../../lib/apiGuard";
import { subjectFor } from "../../../../../lib/actorGuard";
import { openDb } from "../../../../../lib/db";
import {
  buildOiHistory,
  OI_HISTORY_LIMITS,
} from "../../../../../lib/oiHistory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 市场卡第 04 段「未平仓量走势」(第二轮 U5,2026-11-04)。**零上游**:读引擎每天
// UTC 0 点后拍的 market_oi 快照(留 35 天)和市场日聚合,与 01 复盘、03 持仓透视
// 不同,不用点一下才拉 —— 打开市场卡就读。数据一天一变,浏览器缓存 5 分钟。
// 对外的同一份数据在 /api/oi-history/[cid](带 key,命名投影)。

const CID_RE = /^0x[0-9a-fA-F]{64}$/;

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
        "market-oi",
        OI_HISTORY_LIMITS,
        {},
        undefined,
        subjectFor(req, db, OI_HISTORY_LIMITS),
      );
      if (limited) return limited;
      return Response.json(buildOiHistory(db, conditionId), {
        headers: { "Cache-Control": "public, max-age=300" },
      });
    } finally {
      db.close();
    }
  } catch (error) {
    console.error("[/api/market/oi] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
