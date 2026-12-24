import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import { recordVisit } from "../../../lib/pageVisits";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 页面打开一次,给这一种页面今天的次数加一(下一轮优化 R14)。app/VisitCounter.tsx 发来的只有页面的
// 样子(/wallet/[address] 这种),没有真实地址;这里也不读、不存访客的任何东西,限流用的 IP 只在内存里
// 待一分钟。计数坏了不能影响看页面:一律回 204,错误只写日志。

const LIMITS = { perIp: 60, global: 3_000 };
/** 最长的页面样子也不到 60 个字。 */
const MAX_BODY = 200;

export async function POST(req: Request) {
  const done = new Response(null, { status: 204 });
  if (guardExpensive(req, "visit", LIMITS, {})) return done;
  try {
    const text = await req.text();
    if (text.length > MAX_BODY) return done;
    const { route } = JSON.parse(text) as { route?: unknown };
    if (typeof route !== "string") return done;
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      recordVisit(db, route, Math.floor(Date.now() / 1000));
    } finally {
      db.close();
    }
  } catch (e) {
    console.error(
      "[/api/visit] failed:",
      e instanceof Error ? e.message : String(e),
    );
  }
  return done;
}
