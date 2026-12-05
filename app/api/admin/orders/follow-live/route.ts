import { checkWriteAccess, guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import { loadFollowLiveReport } from "../../../../../lib/orders/followLive";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推」页「合单校准」的看到消息时跟单（拆单聚合 S26，P24；ADMIN_TOKEN 后，非公开 API）：
//   GET               完整报告（零上游：读 order_quotes 的 post 行、orders、order_fills、alerts、
//                     alert_outcomes 和 order_outcomes，现算），带逐条明细和口径说明
//   GET ?download=1   同一份报告，Content-Disposition 附件（可跟性卡片旁边的下载按钮）
//
// 只读不写。/record 的「看到消息时跟单」面板读的是公开的 /api/record/follow，只有汇总；逐条明细只在这里。

const LIMITS = { perIp: 30, global: 60 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-order-follow-live", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const nowSec = Math.floor(Date.now() / 1000);
    const report = loadFollowLiveReport(db, nowSec);
    if (new URL(req.url).searchParams.get("download") != null) {
      const day = new Date(nowSec * 1000).toISOString().slice(0, 10);
      return new Response(JSON.stringify(report, null, 2), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="order-follow-live-${day}.json"`,
        },
      });
    }
    return Response.json({ report });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/orders/follow-live] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
