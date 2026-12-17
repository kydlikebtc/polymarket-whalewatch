import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  GATES,
  readGateDaily,
  readGateHistory,
  verdictWord,
} from "../../../../lib/gateDaily";
import { readLastChanges } from "../../../../lib/switchLog";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 开关与闸门的每日读数（Y1，ADMIN_TOKEN 后，非公开 API）：
//   GET   最新一天（或 ?day=YYYY-MM-DD 那一天）的每个编号：结论、开关状态、一句话读数、原始读数，
//         加上清单（打开后改变什么、判断依据、去哪翻）、最近 14 天每个编号的结论，和每个开关最近一次
//         改动（switch_log，管理页「开关总表」用）。
//
// 只读不写，零上游：读引擎每天算好存进 gate_daily 的行（lib/gateDaily.ts），不在请求里现算。

const LIMITS = { perIp: 30, global: 60 };
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-gate-daily", LIMITS, {});
  if (limited) return limited;
  const dayParam = new URL(req.url).searchParams.get("day");
  if (dayParam != null && !DAY_RE.test(dayParam)) {
    return Response.json({ error: "day 要写成 YYYY-MM-DD" }, { status: 400 });
  }
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const stored = readGateDaily(db, dayParam ?? undefined);
    const spec = new Map(GATES.map((g) => [g.id, g]));
    return Response.json({
      day: stored?.day ?? null,
      computedAt: stored?.computedAt ?? null,
      rows: (stored?.rows ?? []).map((r) => ({
        ...r,
        word: verdictWord(r, spec.get(r.id)),
      })),
      gates: GATES.map(({ read: _read, ...g }) => g),
      history: readGateHistory(db),
      lastChanges: readLastChanges(db),
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/gate-daily] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
