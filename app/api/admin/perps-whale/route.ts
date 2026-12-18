import { z } from "zod";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import { readFalseCheckStatus } from "../../../../lib/perps/falseCheck";
import { portfolioBudget } from "../../../../lib/perps/portfolioBudget";
import {
  readPerpsWhaleStatus,
  setPerpsWhaleAlerts,
} from "../../../../lib/perps/whaleAlerts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推 → 信号健康度」里的「永续大户动作推送」卡（Y8，T30，ADMIN_TOKEN 后，非公开 API）：
// 开关、开着提醒的用户、上一轮的结果，以及关口 P2 的误报核对（近 7 天样本、误报率、最近 20 个）。零上游。
//   POST {open: boolean}：站点开关（config perps_whale_alerts，默认关；改动记进 switch_log）。

const LIMITS = { perIp: 30, global: 60 };

function view(db: ReturnType<typeof openDb>) {
  const nowSec = Math.floor(Date.now() / 1000);
  return {
    ...readPerpsWhaleStatus(db, nowSec),
    p2: readFalseCheckStatus(db, nowSec),
    portfolioUsedThisMinute: portfolioBudget.usedThisMinute(),
  };
}

export type PerpsWhaleAdminView = ReturnType<typeof view>;

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok)
    return Response.json({ error: access.error }, { status: access.status });
  const limited = guardExpensive(req, "admin-perps-whale", LIMITS, {});
  if (limited) return limited;
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    return Response.json(view(db));
  } finally {
    db.close();
  }
}

const Body = z.object({ open: z.boolean() });

export async function POST(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok)
    return Response.json({ error: access.error }, { status: access.status });
  const limited = guardExpensive(req, "admin-perps-whale", LIMITS, {});
  if (limited) return limited;
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch {
    return Response.json({ error: "invalid body" }, { status: 400 });
  }
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    setPerpsWhaleAlerts(db, body.open, Math.floor(Date.now() / 1000));
    return Response.json(view(db));
  } finally {
    db.close();
  }
}
