import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import { parseVoicesQuery, readVoices } from "../../../lib/holderComments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /voices 持仓者发言（Y15 / T37）的页面接口：?days=1|7|30（默认 7）&smart=1（只看聪明钱）&min=0|10000|100000
// （作者持仓下限）→ 本站存下的 Polymarket 评论区里持有人的发言，新的在前，最多 200 条（lib/holderComments.ts）。
// 零上游。正文是第三方内容，页面只按纯文本显示。页面接口：不进契约文档、OpenAPI 和 MCP。
export async function GET(req: Request) {
  const limited = guardExpensive(req, "voices", { perIp: 60, global: 600 }, {});
  if (limited) return limited;
  const nowSec = Math.floor(Date.now() / 1000);
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    return Response.json(
      readVoices(db, nowSec, parseVoicesQuery(new URL(req.url).searchParams)),
      { headers: { "Cache-Control": "public, max-age=60" } },
    );
  } catch (error) {
    console.error("[/api/voices] failed:", error);
    return Response.json({ error: "读取失败" }, { status: 500 });
  } finally {
    db.close();
  }
}
