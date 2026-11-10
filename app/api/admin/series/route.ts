import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import { readSeriesStatus } from "../../../../lib/seriesStatus";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「健康度」页的行情快照卡(ADMIN_TOKEN 后,非公开 API):
//   GET  最近一轮快照、近 24 小时和近 3 天完整的轮次、总表里有多少市场、小时线卷到哪了、
//        最近一行全站读数、第一道关卡过了没有
//
// 快照由引擎每 5 分钟做一轮(lib/marketSnapshot.ts),这里只读本地记录(lib/seriesStatus.ts):
// 点查和 series_sweep 上三天的小范围扫描,不数大表的行数。零上游。

const LIMITS = { perIp: 60, global: 120 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-series", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const status = readSeriesStatus(db, Math.floor(Date.now() / 1000));
    return Response.json({ status });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/series] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
