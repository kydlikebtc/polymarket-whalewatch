import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import { readStyleCompareReport } from "../../../../lib/walletFingerprint";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推」页「合单校准」的风格标签对照卡片(拆单聚合 S25,P23;ADMIN_TOKEN 后,非公开 API):
//   GET               报告(零上游:读池内钱包近 90 天的大额、聪明钱提醒,按战绩页合单层的规则折成合单)
//   GET ?download=1   同一份报告,Content-Disposition 附件
//
// 只读不写。风格标签、buildPoolStyles 和 /api/wallet 都不变,这里只是并排摆出来。

const LIMITS = { perIp: 30, global: 60 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-style-compare", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const nowSec = Math.floor(Date.now() / 1000);
    const report = readStyleCompareReport(db, nowSec);
    if (new URL(req.url).searchParams.get("download") != null) {
      const day = new Date(nowSec * 1000).toISOString().slice(0, 10);
      return new Response(JSON.stringify(report, null, 2), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="style-compare-${day}.json"`,
        },
      });
    }
    return Response.json({ report });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/style-compare] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
