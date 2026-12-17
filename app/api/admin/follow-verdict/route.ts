import { z } from "zod";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { createBoundedCache } from "../../../../lib/boundedCache";
import { openDb } from "../../../../lib/db";
import {
  getVerdictPush,
  readVerdictRecord,
  setVerdictPush,
  type VerdictRecord,
} from "../../../../lib/followVerdict";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推 → 信号健康度」里的「结论战绩」卡（跟单结论 Y21，T9，ADMIN_TOKEN 后，非公开 API）：
// v1 的两个追价门槛和推导依据，四种结论各自的样本数、胜率、在记录的卖一价买入拿到结算的平均回报
// （按市场聚簇的区间）。零上游：只读 follow_verdicts 和 config。
//   POST {push: boolean}：推送里带不带「🧭 跟单参考」一行（T10，config verdict_push，默认关；改动记进 switch_log）。

const LIMITS = { perIp: 30, global: 60 };

const cache = createBoundedCache<VerdictRecord>(60_000, 1);

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-follow-verdict", LIMITS, {});
  if (limited) return limited;
  const force = new URL(req.url).searchParams.get("fresh") === "1";
  const hit = force ? undefined : cache.get("record");
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const push = getVerdictPush(db);
    if (hit) return Response.json({ record: hit, push, cached: true });
    const record = readVerdictRecord(db, Math.floor(Date.now() / 1000));
    cache.set("record", record);
    return Response.json({ record, push, cached: false });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/follow-verdict] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}

const Body = z.object({ push: z.boolean() });

export async function POST(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-follow-verdict", LIMITS, {});
  if (limited) return limited;
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch {
    return Response.json({ error: "invalid body" }, { status: 400 });
  }
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    setVerdictPush(db, body.push);
    return Response.json({ push: getVerdictPush(db) });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/follow-verdict] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
