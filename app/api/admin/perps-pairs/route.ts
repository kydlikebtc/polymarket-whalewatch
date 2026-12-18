import { z } from "zod";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  computePairs,
  editPairsOverride,
  readPairsOverride,
  readPairsResearch,
} from "../../../../lib/perps/pairs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推 → 信号健康度」里的「预测盘和永续配对」卡（Y11，T33，ADMIN_TOKEN 后，非公开 API）：
// 全部配对（关键词规则 + 手工）、手工覆盖、地址重合调研。零上游。
//   POST {op: "add" | "remove" | "reset", eventSlug, perpSlug}：手工加一对、删一对、清掉这一对的手工记录
//   （config perps_pairs_override，改动记进 config_history）。

const LIMITS = { perIp: 30, global: 60 };

function view(db: ReturnType<typeof openDb>) {
  return {
    pairs: computePairs(db),
    override: readPairsOverride(db),
    research: readPairsResearch(db),
  };
}

export type PerpsPairsAdminView = ReturnType<typeof view>;

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok)
    return Response.json({ error: access.error }, { status: access.status });
  const limited = guardExpensive(req, "admin-perps-pairs", LIMITS, {});
  if (limited) return limited;
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    return Response.json(view(db));
  } finally {
    db.close();
  }
}

const Body = z.object({
  op: z.enum(["add", "remove", "reset"]),
  eventSlug: z.string().min(1).max(200),
  perpSlug: z.string().min(1).max(200),
});

export async function POST(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok)
    return Response.json({ error: access.error }, { status: access.status });
  const limited = guardExpensive(req, "admin-perps-pairs", LIMITS, {});
  if (limited) return limited;
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch {
    return Response.json({ error: "invalid body" }, { status: 400 });
  }
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    editPairsOverride(
      db,
      body.op,
      { eventSlug: body.eventSlug, perpSlug: body.perpSlug },
      Math.floor(Date.now() / 1000),
    );
    return Response.json(view(db));
  } finally {
    db.close();
  }
}
