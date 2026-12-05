import { checkWriteAccess, guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import { loadAccumEvalReport } from "../../../../../lib/orders/accumEval";
import { loadBuildCompare } from "../../../../../lib/orders/builds";
import { accumConclusion } from "../../../../manage/accumEvalView";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推」页「合单校准」的「建仓层和拆单累计」卡片(拆单聚合 S27,P25;ADMIN_TOKEN 后,
// 非公开 API):
//   GET               报告(零上游:读 accum_alerts、alerts、orders、order_fills,现算)
//   GET ?download=1   同一份报告,Content-Disposition 附件
//
// 近 30 天每条拆单累计提醒落在哪一次建仓里(大小混合、全是小单、对不上),再数建仓层多看到、拆单
// 累计没提醒的建仓。accumConclusion 是拆单累计评估卡片的结论,原样引用,这里不重新判。只读不写,
// 不改拆单累计的规则和推送。

const LIMITS = { perIp: 30, global: 60 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-order-build-compare", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const nowSec = Math.floor(Date.now() / 1000);
    const report = {
      ...loadBuildCompare(db, nowSec),
      accumConclusion: accumConclusion(loadAccumEvalReport(db, nowSec)),
    };
    if (new URL(req.url).searchParams.get("download") != null) {
      const day = new Date(nowSec * 1000).toISOString().slice(0, 10);
      return new Response(JSON.stringify(report, null, 2), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="order-build-compare-${day}.json"`,
        },
      });
    }
    return Response.json({ report });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/orders/build-compare] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
