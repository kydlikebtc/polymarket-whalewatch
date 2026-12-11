import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { createBoundedCache } from "../../../../lib/boundedCache";
import { openDb } from "../../../../lib/db";
import {
  freshLongshotReport,
  type FreshLongshotReport,
} from "../../../../lib/freshLongshots";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推 → 信号健康度」里的「事件前异常押注回看」卡片(下一轮脑暴 W21,ADMIN_TOKEN 后,
// 非公开 API):最近 90 天大额、聪明钱买入里押 20¢ 以下的,按新钱包或短历史 / 老钱包 / 不知道分组,
// 之后跳价、押中的有多常见、多准。零上游:读 alerts、alert_outcomes、wallet_age、wallet_stats。
// 只回看,不做实时点名:不发提醒、不进推送和任何公开页面。

const LIMITS = { perIp: 30, global: 60 };

// 扫 90 天的告警台账,点一次卡片重算一次不值:记 10 分钟,?fresh=1 强制重算。
const cache = createBoundedCache<FreshLongshotReport>(10 * 60_000, 1);

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-fresh-longshots", LIMITS, {});
  if (limited) return limited;
  const force = new URL(req.url).searchParams.get("fresh") === "1";
  const hit = force ? undefined : cache.get("report");
  if (hit) return Response.json({ report: hit, cached: true });
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const report = freshLongshotReport(db, Math.floor(Date.now() / 1000));
    cache.set("report", report);
    return Response.json({ report, cached: false });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/fresh-longshots] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
