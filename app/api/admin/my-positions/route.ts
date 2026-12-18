import { z } from "zod";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  readPositionExitStatus,
  setMyPositionExit,
} from "../../../../lib/myPositions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推 → 信号健康度」里的「聪明钱减仓提醒」卡（Y16，T15，ADMIN_TOKEN 后，非公开 API）：
// 开着提醒的用户和钱包数、排队数、上一轮的结果。零上游。
//   POST {open: boolean}：站点开关（config my_position_exit，默认关；改动记进 switch_log）。

const LIMITS = { perIp: 30, global: 60 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok)
    return Response.json({ error: access.error }, { status: access.status });
  const limited = guardExpensive(req, "admin-my-positions", LIMITS, {});
  if (limited) return limited;
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    return Response.json(
      readPositionExitStatus(db, Math.floor(Date.now() / 1000)),
    );
  } finally {
    db.close();
  }
}

const Body = z.object({ open: z.boolean() });

export async function POST(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok)
    return Response.json({ error: access.error }, { status: access.status });
  const limited = guardExpensive(req, "admin-my-positions", LIMITS, {});
  if (limited) return limited;
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch {
    return Response.json({ error: "invalid body" }, { status: 400 });
  }
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    setMyPositionExit(db, body.open);
    return Response.json(
      readPositionExitStatus(db, Math.floor(Date.now() / 1000)),
    );
  } finally {
    db.close();
  }
}
