import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import { loadSmallOnlyRecord } from "../../../../lib/orders/smallOnlyRecord";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推」页「合单校准」的全小单战绩（拆单聚合 S17；ADMIN_TOKEN 后，非公开 API）：
//   GET               报告（零上游：读 order_outcomes 和 orders，现算）
//   GET ?download=1   同一份报告，Content-Disposition 附件
//
// 只读不写。全小单合单收单时记进 order_outcomes，结算结果由引擎的结果回填循环补
// （lib/orders/outcomes.ts）；战绩单列，不进逐笔和合单两种口径，不改任何已发布的数字。

const LIMITS = { perIp: 30, global: 60 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-small-only-record", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const nowSec = Math.floor(Date.now() / 1000);
    const report = loadSmallOnlyRecord(db, nowSec);
    if (new URL(req.url).searchParams.get("download") != null) {
      const day = new Date(nowSec * 1000).toISOString().slice(0, 10);
      return new Response(JSON.stringify(report, null, 2), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="small-only-record-${day}.json"`,
        },
      });
    }
    return Response.json({ report });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/small-only-record] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
