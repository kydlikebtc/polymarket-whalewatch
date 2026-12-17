import { z } from "zod";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { createBoundedCache } from "../../../../lib/boundedCache";
import { openDb } from "../../../../lib/db";
import {
  getSettleRiskPublic,
  readSettleRiskBacktest,
  setSettleRiskPublic,
  settleRiskPublicGate,
  SETTLE_RISK_RULES,
  type SettleRiskBacktest,
} from "../../../../lib/settleRisk";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推 → 信号健康度」里的「结算风险分回看」卡（Y24，T12，ADMIN_TOKEN 后，非公开 API）：
// 打过分、现在已经结算的市场，最后一次打分时在哪一档、后来有没有出事；三档各自的出事比例和全体基准，
// 加上现在这一轮三档各几个市场和上一轮的状态。零上游：只读 settle_risk / settle_risk_day、两张结算表和 config。
//   POST {public: boolean}：公开开关（config settle_risk_public，默认关；改动记进 switch_log）。

const LIMITS = { perIp: 30, global: 60 };

const cache = createBoundedCache<SettleRiskBacktest>(60_000, 1);

function payload(
  db: ReturnType<typeof openDb>,
  b: SettleRiskBacktest,
  cached: boolean,
) {
  return {
    backtest: b,
    gate: settleRiskPublicGate(b),
    public: getSettleRiskPublic(db),
    rules: SETTLE_RISK_RULES,
    cached,
  };
}

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-settle-risk", LIMITS, {});
  if (limited) return limited;
  const force = new URL(req.url).searchParams.get("fresh") === "1";
  const hit = force ? undefined : cache.get("backtest");
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    if (hit) return Response.json(payload(db, hit, true));
    const b = readSettleRiskBacktest(db);
    cache.set("backtest", b);
    return Response.json(payload(db, b, false));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/settle-risk] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}

const Body = z.object({ public: z.boolean() });

export async function POST(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-settle-risk", LIMITS, {});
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
    setSettleRiskPublic(db, body.public);
    return Response.json({ public: getSettleRiskPublic(db) });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/settle-risk] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
