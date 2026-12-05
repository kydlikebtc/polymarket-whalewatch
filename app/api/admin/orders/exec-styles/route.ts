import { checkWriteAccess, guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import { loadExecStyleCard } from "../../../../../lib/orders/execStyle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推」页「合单校准」的「执行方式分布」卡片(拆单聚合 S31,P29;ADMIN_TOKEN 后,
// 非公开 API):GET 近 7 天全部合单里一口吃完、均匀拆单、挂单为主、混合各几张,和现在的阈值。
// 零上游:读 orders、order_fills、order_rereads,现算,只读不写。

const LIMITS = { perIp: 30, global: 60 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-order-exec-styles", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const nowSec = Math.floor(Date.now() / 1000);
    return Response.json({ report: loadExecStyleCard(db, nowSec) });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/orders/exec-styles] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
