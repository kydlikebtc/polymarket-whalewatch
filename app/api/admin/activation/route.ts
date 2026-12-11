import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import { loadActivation } from "../../../../lib/onboarding";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「订阅者 → 激活率」(下一轮脑暴 W17,ADMIN_TOKEN 后,非公开 API):
//   GET   按注册时间分的三批账户各走到哪一步,和看到过首页三步引导的账户各走到哪一步
// 零上游:读 users、watch_rules、user_identities、push_subscriptions、user_onboarding。
// 只数登录过的账户;没登录的访客什么都没记。

const LIMITS = { perIp: 60, global: 120 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-activation", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    return Response.json({
      report: loadActivation(db, Math.floor(Date.now() / 1000)),
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/activation] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
