import { checkWriteAccess, guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import { loadProbeCard } from "../../../../../lib/orders/probes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推」页「合单校准」的「试单雷达」卡片(拆单聚合 S33,P31;ADMIN_TOKEN 后,非公开 API):
// GET 近 30 天首发合单之前 5 分钟以内的小额吃单(试单)条数、提前时间的分位和有试单的合单占比。零上游:
// 读 probe_fills 和 orders,只读不写。

const LIMITS = { perIp: 30, global: 60 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-order-probes", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const nowSec = Math.floor(Date.now() / 1000);
    return Response.json({ report: loadProbeCard(db, nowSec) });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/orders/probes] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
