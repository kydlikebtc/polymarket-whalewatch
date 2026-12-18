import { z } from "zod";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  readNewMarketAlertStatus,
  setNewMarketAlerts,
} from "../../../../lib/newMarketAlerts";
import { readNewMarketsStatus } from "../../../../lib/newMarkets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推 → 信号健康度」里的「新盘雷达」卡（Y13，T36，ADMIN_TOKEN 后，非公开 API）：
// 新盘 WebSocket 连接的状态（引擎每分钟写一次）、开着「新盘首批大单」提醒的规则和用户数、上一轮的结果。零上游。
//   POST {open: boolean}：站点开关（config new_market_alerts，默认关；改动记进 switch_log）。

const LIMITS = { perIp: 30, global: 60 };

function view(db: ReturnType<typeof openDb>) {
  const nowSec = Math.floor(Date.now() / 1000);
  return {
    ...readNewMarketAlertStatus(db, nowSec),
    feed: readNewMarketsStatus(db),
    nowSec,
  };
}

export type NewMarketAdminView = ReturnType<typeof view>;

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok)
    return Response.json({ error: access.error }, { status: access.status });
  const limited = guardExpensive(req, "admin-new-market-alerts", LIMITS, {});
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
  const limited = guardExpensive(req, "admin-new-market-alerts", LIMITS, {});
  if (limited) return limited;
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch {
    return Response.json({ error: "invalid body" }, { status: 400 });
  }
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    setNewMarketAlerts(db, body.open);
    return Response.json(view(db));
  } finally {
    db.close();
  }
}
