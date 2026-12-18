import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import { parseHours, readNewMarkets } from "../../../lib/newMarketsBoard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /new 新盘雷达（Y13 / T36）的页面接口：?hours=6|24（默认 24）&big=1（只看有首批大单的）→ 这段时间上线的新盘，
// 各自的首批大单、进场的新钱包、第一小时的价格路径，以及那条 WebSocket 连接的状态（lib/newMarketsBoard.ts）。
// 零上游。页面接口：不进契约文档、OpenAPI 和 MCP。
export async function GET(req: Request) {
  const limited = guardExpensive(
    req,
    "new-markets",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  const q = new URL(req.url).searchParams;
  const nowSec = Math.floor(Date.now() / 1000);
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    return Response.json(
      readNewMarkets(db, nowSec, {
        hours: parseHours(q.get("hours")),
        bigOnly: q.get("big") === "1",
      }),
      { headers: { "Cache-Control": "public, max-age=60" } },
    );
  } catch (error) {
    console.error("[/api/new-markets] failed:", error);
    return Response.json({ error: "读取失败" }, { status: 500 });
  } finally {
    db.close();
  }
}
