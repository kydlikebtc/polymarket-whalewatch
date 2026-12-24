import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import { readPageVisits } from "../../../../lib/pageVisits";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「对外产出 → 页面访问」(下一轮优化 R14,ADMIN_TOKEN 后,非公开 API):近两周每一页被打开
// 几次。零上游,只读 page_visits。

const LIMITS = { perIp: 60, global: 120 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-page-visits", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    return Response.json({
      report: readPageVisits(db, Math.floor(Date.now() / 1000)),
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/page-visits] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
