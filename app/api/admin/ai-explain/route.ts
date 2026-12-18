import { z } from "zod";
import {
  aiExplainAvailable,
  readAiExplainAdmin,
  setAiExplain,
  setDailyUsdCap,
} from "../../../../lib/aiExplain";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推 → 信号健康度」里的「AI 解读」预览卡（Y18，T41，ADMIN_TOKEN 后，非公开 API）。
// 没有 ANTHROPIC_API_KEY 时答 404：整个功能不出现。GET 读开关、当天次数和花费、最近 30 条（含核对没过的）。
//   POST {open: boolean}：生成开关（config ai_explain，默认关，改动记进 switch_log）。
//   POST {dailyUsd: number}：每日花费上限（config ai_explain_daily_usd，默认 $5）。

const LIMITS = { perIp: 30, global: 60 };

const Body = z.union([
  z.object({ open: z.boolean() }),
  z.object({ dailyUsd: z.number().finite().min(0).max(1000) }),
]);

function gate(req: Request): Response | null {
  const access = checkWriteAccess(req);
  if (!access.ok)
    return Response.json({ error: access.error }, { status: access.status });
  if (!aiExplainAvailable())
    return Response.json({ error: "not available" }, { status: 404 });
  return guardExpensive(req, "admin-ai-explain", LIMITS, {});
}

export async function GET(req: Request) {
  const denied = gate(req);
  if (denied) return denied;
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    return Response.json(readAiExplainAdmin(db, Math.floor(Date.now() / 1000)));
  } finally {
    db.close();
  }
}

export async function POST(req: Request) {
  const denied = gate(req);
  if (denied) return denied;
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch {
    return Response.json({ error: "invalid body" }, { status: 400 });
  }
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    if ("open" in body) setAiExplain(db, body.open);
    else setDailyUsdCap(db, body.dailyUsd);
    return Response.json(readAiExplainAdmin(db, Math.floor(Date.now() / 1000)));
  } finally {
    db.close();
  }
}
