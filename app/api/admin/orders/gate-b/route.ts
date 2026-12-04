import { checkWriteAccess, guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import { loadGateB } from "../../../../../lib/orders/recordLayers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推」页「合单校准」的闸门 B 卡片(拆单聚合 S23,P21;ADMIN_TOKEN 后,非公开 API):
//   GET               报告(零上游:读 alerts、alert_outcomes、order_fills、orders,现算)
//   GET ?download=1   同一份报告,Content-Disposition 附件
//
// 三条标准:并排满 30 天(从 order_record_since 起)、合单口径下已结算的市场不少于 100 个、两层
// 超额差得最多的 20 个钱包全部解释得了。只读不写;三条都过只说明合单口径可以当主口径用,切不切
// 由运营者定,默认不切,切换的配置不在这里。

const LIMITS = { perIp: 30, global: 60 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-order-gate-b", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const nowSec = Math.floor(Date.now() / 1000);
    const report = loadGateB(db, nowSec);
    if (new URL(req.url).searchParams.get("download") != null) {
      const day = new Date(nowSec * 1000).toISOString().slice(0, 10);
      return new Response(JSON.stringify(report, null, 2), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="order-gate-b-${day}.json"`,
        },
      });
    }
    return Response.json({ report });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/orders/gate-b] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
