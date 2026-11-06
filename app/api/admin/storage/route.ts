import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import { loadStorageReport } from "../../../../lib/storageLedger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「健康度」页的存储台账(ADMIN_TOKEN 后,非公开 API):
//   GET  最近一次测量的逐表行数和体积、和 7 天前比的增速、登记了保留期的表最老一行
//
// 测量由引擎每天做一次(lib/storageLedger.ts),这里只读台账,不量库:一次全库扫描不该
// 由谁打开页面来触发。零上游。

const LIMITS = { perIp: 60, global: 120 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-storage", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const report = loadStorageReport(db, Math.floor(Date.now() / 1000));
    return Response.json({ report });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/storage] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
