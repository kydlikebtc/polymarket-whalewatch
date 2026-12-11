import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import { mmLeadReport, readMmInventoryRun } from "../../../../lib/mmInventory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推 → 持仓信号验证」里的「做市商库存回看」卡片(下一轮脑暴 W19,ADMIN_TOKEN 后,
// 非公开 API):最近 30 天做市商偏向一边以后 24 小时,价格往它多的那边走(领先)、往反方向走
// (被动接盘被吃)还是没动,按市场聚簇的区间;加上那条循环的最近一轮。零上游:读 mm_inventory。

const LIMITS = { perIp: 30, global: 60 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-mm-lead", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const nowSec = Math.floor(Date.now() / 1000);
    return Response.json({
      report: mmLeadReport(db, nowSec),
      run: readMmInventoryRun(db),
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/mm-lead] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
