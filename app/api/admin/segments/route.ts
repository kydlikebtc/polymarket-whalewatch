import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import { loadSegmentReport } from "../../../../lib/segmentPass";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推 → 信号健康度」的「分段重推」卡（R8，ADMIN_TOKEN 后，非公开 API）：上一次重推的结果和
// 在用的规则。零上游：只读 segment_rules、上次结果和本地的告警结算。

const LIMITS = { perIp: 30, global: 60 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-segments", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const nowSec = Math.floor(Date.now() / 1000);
    return Response.json({ report: loadSegmentReport(db, nowSec) });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/segments] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
