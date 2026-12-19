import { readSessionCookie } from "../../../../lib/actor";
import { openDb } from "../../../../lib/db";
import { readRuleRecord, type RuleRecord } from "../../../../lib/ruleRecord";
import { verifySession } from "../../../../lib/sessions";

// 个人页「监控规则」里的「我的提醒战绩（近 30 天）」（Z9，lib/ruleRecord.ts）。登录后才能读，零上游。
// 按用户缓存 60 秒；规则改了（条数、最后一次保存的时刻变了）立刻重算。

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };
const CACHE_SEC = 60;
const CACHE_MAX = 500;
// 键带上库的路径：测试里每个用例一个库，用户编号都从 1 开始。
const cache = new Map<
  string,
  { at: number; stamp: string; body: RuleRecord }
>();

export async function GET(req: Request) {
  const db = openDb(process.env.DASH_DB || "data.sqlite");
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const user = verifySession(db, readSessionCookie(req), nowSec);
    if (!user)
      return Response.json(
        { error: "未登录" },
        { status: 401, headers: NO_STORE },
      );
    const r = db
      .prepare(
        "SELECT COUNT(*) AS n, MAX(starts_at) AS s, SUM(id) AS ids FROM watch_rules WHERE owner_user_id=?",
      )
      .get(user.id) as { n: number; s: number | null; ids: number | null };
    const stamp = `${r.n}:${r.s ?? 0}:${r.ids ?? 0}`;
    const key = `${process.env.DASH_DB || "data.sqlite"}:${user.id}`;
    const hit = cache.get(key);
    if (hit && hit.stamp === stamp && nowSec - hit.at < CACHE_SEC)
      return Response.json(hit.body, { headers: NO_STORE });
    const body = readRuleRecord(db, user.id, nowSec);
    cache.delete(key);
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(key, { at: nowSec, stamp, body });
    return Response.json(body, { headers: NO_STORE });
  } finally {
    db.close();
  }
}
