import { z } from "zod";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import { readIndexStatus, setIndexFreshPublic } from "../../../../lib/indices";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推 → 信号健康度」里的「指数」卡（Y27，T16，ADMIN_TOKEN 后，非公开 API）：
// 四个指数各自定稿到哪天、最近 14 天的全站值（没有行的天给 null）、已定稿的行数。零上游。
//   POST {open: boolean}：「新钱包押冷门数」公开开关（config index_fresh_public，默认关；改动记进 switch_log）。

const LIMITS = { perIp: 30, global: 60 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok)
    return Response.json({ error: access.error }, { status: access.status });
  const limited = guardExpensive(req, "admin-indices", LIMITS, {});
  if (limited) return limited;
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    return Response.json(readIndexStatus(db, Math.floor(Date.now() / 1000)));
  } finally {
    db.close();
  }
}

const Body = z.object({ open: z.boolean() });

export async function POST(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok)
    return Response.json({ error: access.error }, { status: access.status });
  const limited = guardExpensive(req, "admin-indices", LIMITS, {});
  if (limited) return limited;
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch {
    return Response.json({ error: "invalid body" }, { status: 400 });
  }
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    setIndexFreshPublic(db, body.open);
    return Response.json(readIndexStatus(db, Math.floor(Date.now() / 1000)));
  } finally {
    db.close();
  }
}
