import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { createBoundedCache } from "../../../../lib/boundedCache";
import { openDb } from "../../../../lib/db";
import { liveEdgeReport, type LiveEdgeReport } from "../../../../lib/liveEdge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推 → 信号健康度」里的「赛中快手」回看卡（Y14 / T39，ADMIN_TOKEN 后，非公开 API）：最近 30 天录到
// 比分的比赛里，比分变化后 30 秒内的大单不少于 10 笔的钱包，押中率和超额，区间按市场聚簇。零上游：读 sports_scores、
// alerts、alert_outcomes。只回看，不做实时点名：不发提醒、不进推送和任何公开页面。

const LIMITS = { perIp: 30, global: 60 };

// 扫 30 天的告警台账：记 10 分钟，?fresh=1 强制重算。
const cache = createBoundedCache<LiveEdgeReport>(10 * 60_000, 1);

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-live-edge", LIMITS, {});
  if (limited) return limited;
  const force = new URL(req.url).searchParams.get("fresh") === "1";
  const hit = force ? undefined : cache.get("report");
  if (hit) return Response.json({ report: hit, cached: true });
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const report = liveEdgeReport(db, Math.floor(Date.now() / 1000));
    cache.set("report", report);
    return Response.json({ report, cached: false });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/live-edge] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
