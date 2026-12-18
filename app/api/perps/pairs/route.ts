import { guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import { perpsForEvent } from "../../../../lib/perps/pairs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 预测盘事件页上的「相关永续」链接条（Y11 / T33）的页面接口：?event=<事件短名> → 配上的永续品种和现价、资金费率
// （lib/perps/pairs.ts，关键词规则 + 管理页的手工覆盖）。零上游；没有配对给空数组，页面就不出链接条。
// 永续数据这一期只在页面上：这条接口不进契约文档、OpenAPI 和 MCP。
export async function GET(req: Request) {
  const limited = guardExpensive(
    req,
    "perps-pairs",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  const event = (new URL(req.url).searchParams.get("event") ?? "")
    .trim()
    .toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{0,199}$/.test(event))
    return Response.json({ perps: [] });
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    return Response.json(
      { perps: perpsForEvent(db, event) },
      { headers: { "Cache-Control": "public, max-age=60" } },
    );
  } catch (error) {
    console.error("[/api/perps/pairs] failed:", error);
    return Response.json({ perps: [] });
  } finally {
    db.close();
  }
}
