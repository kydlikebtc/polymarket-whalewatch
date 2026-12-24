import { z } from "zod";
import {
  getAbilityLive,
  loadAbilityReport,
  setAbilityLive,
} from "../../../../lib/abilityList";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推 → 信号健康度」的「能力名单」卡（R6，ADMIN_TOKEN 后，非公开 API）：按「成绩明显好于
// 运气」选出来的聪明钱名单，和它跟现在的池子的并排成绩。零上游：只读 ability_wallets、ability_bets。
//   POST {live: boolean}：聪明钱提醒按这份名单认（config ability_list_live，默认关；改动记进 switch_log）。

const LIMITS = { perIp: 30, global: 60 };

const failed = (e: unknown) => {
  const message = e instanceof Error ? e.message : String(e);
  console.error("[/api/admin/ability-list] failed:", message);
  return Response.json({ error: message }, { status: 500 });
};

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-ability-list", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const nowSec = Math.floor(Date.now() / 1000);
    return Response.json({ report: loadAbilityReport(db, nowSec) });
  } catch (e) {
    return failed(e);
  } finally {
    db?.close();
  }
}

const Body = z.object({ live: z.boolean() });

export async function POST(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-ability-list", LIMITS, {});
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
    setAbilityLive(db, body.live);
    return Response.json({ live: getAbilityLive(db) });
  } catch (e) {
    return failed(e);
  } finally {
    db?.close();
  }
}
