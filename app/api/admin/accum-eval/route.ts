import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import { loadAccumEvalReport } from "../../../../lib/orders/accumEval";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推」页「合单校准」的拆单累计评估（ADMIN_TOKEN 后，非公开 API）：
//   GET               报告（零上游：读 accum_alerts 的全部行和回填好的结算结果，现算）
//   GET ?download=1   同一份报告，Content-Disposition 附件
//
// 只读不写。结算结果由引擎的结果回填循环补（lib/accumOutcomes.ts）；报告回答拆单累计的提醒
// 相对提醒时的市场价格有没有超额，结论决定阶段 4 的建仓层怎么并，不改拆单累计的规则和推送。

const LIMITS = { perIp: 30, global: 60 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-accum-eval", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const nowSec = Math.floor(Date.now() / 1000);
    const report = loadAccumEvalReport(db, nowSec);
    // 建仓层并进来的另算一份（开关 buildAccum 打开后才有行）；没有行时不带这个字段。
    const build = loadAccumEvalReport(db, nowSec, "build");
    const extra = build.ledger.rows > 0 ? { build } : {};
    if (new URL(req.url).searchParams.get("download") != null) {
      const day = new Date(nowSec * 1000).toISOString().slice(0, 10);
      return new Response(JSON.stringify({ ...report, ...extra }, null, 2), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="accum-eval-${day}.json"`,
        },
      });
    }
    return Response.json({ report, ...extra });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/accum-eval] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
