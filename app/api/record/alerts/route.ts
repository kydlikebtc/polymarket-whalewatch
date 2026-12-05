import { guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import { createPromiseCache } from "../../../../lib/promiseCache";
import {
  loadAlertRecordLayers,
  type AlertRecordLayers,
} from "../../../../lib/orders/recordLayers";
import { mainBasisField } from "../../../../lib/orders/mainBasis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /record 的「大额提醒战绩 · 三层并排」(拆单聚合 S23,P21)。站内专用,不进契约:/api/record 不动,
// 面板自己单独来取,失败只影响那一块。大额、聪明钱两组,每组逐笔(typeSignalRecord,和现有读数
// 同一个数)、合单、市场三层(lib/orders/recordLayers.ts)。零上游,只读本地台账,整份缓存 60 秒,
// 限流和 /api/record 一样。主口径切到合单时
// 多一个 mainBasis: "order"（lib/orders/mainBasis.ts），逐笔时没有这个字段。

const CACHE_TTL_MS = 60_000;
const cache = createPromiseCache<AlertRecordLayers & { mainBasis?: "order" }>(
  CACHE_TTL_MS,
);

export async function GET(req: Request) {
  const limited = guardExpensive(
    req,
    "record-alerts",
    { perIp: 60, global: 300 },
    {},
  );
  if (limited) return limited;
  try {
    const body = await cache("record-alerts", async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        return {
          ...loadAlertRecordLayers(db, Math.floor(Date.now() / 1000)),
          ...mainBasisField(db),
        };
      } finally {
        db.close();
      }
    });
    return Response.json(body, {
      headers: { "Cache-Control": "public, max-age=60" },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/record/alerts] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
