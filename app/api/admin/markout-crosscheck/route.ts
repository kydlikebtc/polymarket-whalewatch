import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import { loadMarkoutReport } from "../../../../lib/markoutCrosscheck";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推」页的 markout 价格源核对报告(ADMIN_TOKEN 后,非公开 API):
//   GET               报告(零上游:读 markout_crosscheck 与本站的告警成绩、跟单仓,现算)
//   GET ?download=1   同一份报告,Content-Disposition 附件
//
// v2 的读数由引擎每 10 分钟一轮补齐(lib/markoutCrosscheck.ts),这里只读不写。换不换
// 价格源,是人看了这份报告再定的事,报告本身不改任何已发布的数字。

const LIMITS = { perIp: 60, global: 120 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-markout-crosscheck", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const nowSec = Math.floor(Date.now() / 1000);
    const report = loadMarkoutReport(db, nowSec);
    if (new URL(req.url).searchParams.get("download") != null) {
      const day = new Date(nowSec * 1000).toISOString().slice(0, 10);
      return new Response(JSON.stringify(report, null, 2), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="markout-crosscheck-${day}.json"`,
        },
      });
    }
    return Response.json({ report });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/markout-crosscheck] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
