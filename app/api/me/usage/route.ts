import { requireUserId } from "../../../../lib/actor";
import { readMyUsage } from "../../../../lib/apiUsageView";
import { openDb } from "../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 「我的 API 用量」(Y30,T22):本人没吊销的 key 各一行(套餐、限速、到期、最后使用、30 天
// 调用数)和最近 30 天每天按五组的调用数。主人只来自 session,不接受参数。

export async function GET(req: Request) {
  const db = openDb(process.env.DASH_DB || "data.sqlite");
  try {
    const userId = requireUserId(req, db);
    if (userId == null)
      return Response.json({ error: "未登录" }, { status: 401 });
    return Response.json(
      readMyUsage(db, userId, Math.floor(Date.now() / 1000)),
    );
  } finally {
    db.close();
  }
}
