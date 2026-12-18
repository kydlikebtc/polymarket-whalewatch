import { z } from "zod";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  readHolderCommentAlertStatus,
  setHolderCommentAlerts,
} from "../../../../lib/holderCommentAlerts";
import {
  HC_STALE_AFTER_SEC,
  readHolderCommentsRun,
} from "../../../../lib/holderComments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推 → 信号健康度」里的「持仓者发言」卡（Y15，T37，ADMIN_TOKEN 后，非公开 API）：
// 评论循环上一轮的结果（引擎每 10 分钟写一次）、库里存了多少条、开着「持仓者发言」提醒的规则和用户数。零上游。
//   POST {open: boolean}：站点开关（config holder_comment_alerts，默认关；改动记进 switch_log）。

const LIMITS = { perIp: 30, global: 60 };

function view(db: ReturnType<typeof openDb>) {
  const nowSec = Math.floor(Date.now() / 1000);
  const run = readHolderCommentsRun(db);
  const { total, day } = db
    .prepare(
      "SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN read_at >= ? THEN 1 ELSE 0 END), 0) AS day FROM holder_comments",
    )
    .get(nowSec - 86_400) as { total: number; day: number };
  return {
    ...readHolderCommentAlertStatus(db, nowSec),
    run,
    stale: !run?.lastOkAt || nowSec - run.lastOkAt > HC_STALE_AFTER_SEC,
    stored: { total, day },
    nowSec,
  };
}

export type HolderCommentAdminView = ReturnType<typeof view>;

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok)
    return Response.json({ error: access.error }, { status: access.status });
  const limited = guardExpensive(req, "admin-holder-comments", LIMITS, {});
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
  const limited = guardExpensive(req, "admin-holder-comments", LIMITS, {});
  if (limited) return limited;
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch {
    return Response.json({ error: "invalid body" }, { status: 400 });
  }
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    setHolderCommentAlerts(db, body.open);
    return Response.json(view(db));
  } finally {
    db.close();
  }
}
