import { subjectFor } from "../../../../../lib/actorGuard";
import { guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import { BOOK_LIMITS, buildMarketBook } from "../../../../../lib/marketBook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 市场卡的盘口深度(图表化 V11)。页面专用,不进对外合约:只在用户点「读一次盘口」时打一次
// CLOB /book(?outcome= 第几个结果,缺省 0),15 秒按 token 缓存。读数和规矩在 lib/marketBook。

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
  const o = new URL(req.url).searchParams.get("outcome") ?? "0";
  if (!/^[0-9]$/.test(o)) {
    return Response.json({ error: "bad outcome" }, { status: 400 });
  }
  try {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      const limited = guardExpensive(
        req,
        "market-book",
        BOOK_LIMITS,
        {},
        undefined,
        subjectFor(req, db, BOOK_LIMITS),
      );
      if (limited) return limited;
      const out = await buildMarketBook(db, conditionId, Number(o));
      if ("error" in out) {
        return Response.json({ error: out.error }, { status: out.status });
      }
      return Response.json(out, {
        headers: { "Cache-Control": "public, max-age=15" },
      });
    } finally {
      db.close();
    }
  } catch (error) {
    console.error("[/api/market/book] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
