import { guardExpensive } from "../../../../../lib/apiGuard";
import { subjectFor } from "../../../../../lib/actorGuard";
import { openDb } from "../../../../../lib/db";
import {
  getResolutions,
  RESOLUTION_LIMITS as LIMITS,
} from "../../../../../lib/resolutions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 市场卡的「结算进度」(2026-11-03)。与 01 复盘、03 持仓透视同一条纪律:只在
// 用户点「查结算进度」时才打上游,一次查看 = 1 个 /v2/resolutions 请求;进程内
// 缓存与 /record 的结算雷达、对外的 /api/market-card/[cid]/resolution 共用
// (lib/resolutions)。只展示,不改本站的结算判定。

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
    let limited: Response | null;
    try {
      limited = guardExpensive(
        req,
        "market-resolution",
        LIMITS,
        {},
        undefined,
        subjectFor(req, db, LIMITS),
      );
    } finally {
      db.close();
    }
    if (limited) return limited;
    const { states, failed } = await getResolutions([conditionId], {
      concurrency: 1,
    });
    if (failed.length > 0) {
      return Response.json(
        { error: "upstream resolution lookup failed" },
        { status: 502 },
      );
    }
    return Response.json(
      {
        conditionId,
        state: states.get(conditionId) ?? null,
        fetchedAt: Math.floor(Date.now() / 1000),
      },
      { headers: { "Cache-Control": "public, max-age=30" } },
    );
  } catch (error) {
    console.error("[/api/market/resolution] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
