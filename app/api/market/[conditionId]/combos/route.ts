import { guardExpensive } from "../../../../../lib/apiGuard";
import { subjectFor } from "../../../../../lib/actorGuard";
import { openDb } from "../../../../../lib/db";
import {
  loadMarketCombos,
  MARKET_COMBOS_LIMITS,
  MARKET_SLUG_RE,
} from "../../../../../lib/marketCombos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 市场卡第 08 段「出现在哪些组合单里」(第二轮 U10,2026-11-06)。**零上游**:读组合单
// 雷达自己收的成交和腿(lib/marketCombos)。与 04 未平仓量走势一样打开市场卡就读。
// ?slug= 是这个市场的短名:只有持仓接口给的腿没有真市场 id,靠它认。站内专用。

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
  const slugRaw = new URL(req.url).searchParams.get("slug");
  const slug = slugRaw == null ? null : slugRaw.trim().toLowerCase();
  if (slug != null && slug !== "" && !MARKET_SLUG_RE.test(slug)) {
    return Response.json({ error: "bad slug" }, { status: 400 });
  }
  try {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      const limited = guardExpensive(
        req,
        "market-combos",
        MARKET_COMBOS_LIMITS,
        {},
        undefined,
        subjectFor(req, db, MARKET_COMBOS_LIMITS),
      );
      if (limited) return limited;
      return Response.json(
        loadMarketCombos(db, conditionId, { slug: slug || null }),
        { headers: { "Cache-Control": "public, max-age=60" } },
      );
    } finally {
      db.close();
    }
  } catch (error) {
    console.error("[/api/market/combos] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
