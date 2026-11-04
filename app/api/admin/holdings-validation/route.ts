import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import { loadHoldingsValidationReport } from "../../../../lib/holdingsValidation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推」页的持仓信号验证报告(ADMIN_TOKEN 后,非公开 API):
//   GET               报告(零上游:读 holdings_signal_events 与按天存档,现算)
//   GET ?download=1   同一份报告,Content-Disposition 附件
//
// 数据由引擎每小时一轮补齐(lib/holdingsValidation.ts),这里只读不写。要不要
// 让持仓榜发信号,是人看了这份报告再定的事,报告本身不改任何已发布的数字。

const LIMITS = { perIp: 60, global: 120 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-holdings-validation", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const nowSec = Math.floor(Date.now() / 1000);
    const report = loadHoldingsValidationReport(db, nowSec);
    if (new URL(req.url).searchParams.get("download") != null) {
      const day = new Date(nowSec * 1000).toISOString().slice(0, 10);
      return new Response(JSON.stringify(report, null, 2), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="holdings-validation-${day}.json"`,
        },
      });
    }
    return Response.json({ report });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/holdings-validation] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
