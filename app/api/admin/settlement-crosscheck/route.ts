import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import { loadCrosscheckReport } from "../../../../lib/settlementCrosscheck";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推」页的结算口径核对报告(ADMIN_TOKEN 后,非公开 API):
//   GET               报告(零上游:读 settlement_crosscheck 与本站的信号、告警成绩,现算)
//   GET ?download=1   同一份报告,Content-Disposition 附件
//
// 上游答复由引擎每 10 分钟一轮补齐(lib/settlementCrosscheck.ts),这里只读不写。
// 换不换结算源,是人看了这份报告再定的事,报告本身不改任何结算和已发布的数字。

const LIMITS = { perIp: 60, global: 120 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(
    req,
    "admin-settlement-crosscheck",
    LIMITS,
    {},
  );
  if (limited) return limited;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const nowSec = Math.floor(Date.now() / 1000);
    const report = loadCrosscheckReport(db, nowSec);
    if (new URL(req.url).searchParams.get("download") != null) {
      const day = new Date(nowSec * 1000).toISOString().slice(0, 10);
      return new Response(JSON.stringify(report, null, 2), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="settlement-crosscheck-${day}.json"`,
        },
      });
    }
    return Response.json({ report });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/settlement-crosscheck] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
