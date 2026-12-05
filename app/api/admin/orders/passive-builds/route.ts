import { checkWriteAccess, guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import { loadPassiveBuildCard } from "../../../../../lib/passiveBuilds";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推」页「合单校准」的「被动建仓」卡片(拆单聚合 S32,P30;ADMIN_TOKEN 后,非公开 API):
// GET 近 7 天持仓快照之间成本涨过 $1 万的次数、其中被动(看得到的吃单不到一半)的几次。零上游:读
// position_builds,只读不写。

const LIMITS = { perIp: 30, global: 60 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-order-passive-builds", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const nowSec = Math.floor(Date.now() / 1000);
    return Response.json({ report: loadPassiveBuildCard(db, nowSec) });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/orders/passive-builds] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
