import { z } from "zod";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  PerpsLiqError,
  readPerpsLiqStatus,
  setLiqThresholds,
  setPerpsLiqAlerts,
} from "../../../../lib/perps/liqAlerts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推 → 信号健康度」里的「永续爆仓提醒」卡（Z7，ADMIN_TOKEN 后，非公开 API）：开关、两个门槛、
// 开着提醒的用户、上一轮的结果、频道最近记下的提醒，以及按现在的门槛试算近 7 天会发几条。零上游。
//   POST {open?: boolean, burstUsd?: number, windowUsd?: number}：开关（config perps_liq_alerts，默认关）和门槛；
//   改动都记进 switch_log。

const LIMITS = { perIp: 30, global: 60 };

function view(db: ReturnType<typeof openDb>) {
  return readPerpsLiqStatus(db, Math.floor(Date.now() / 1000));
}

export type PerpsLiqAdminView = ReturnType<typeof view>;

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok)
    return Response.json({ error: access.error }, { status: access.status });
  const limited = guardExpensive(req, "admin-perps-liq", LIMITS, {});
  if (limited) return limited;
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    return Response.json(view(db));
  } finally {
    db.close();
  }
}

const Body = z
  .object({
    open: z.boolean().optional(),
    burstUsd: z.number().finite().optional(),
    windowUsd: z.number().finite().optional(),
  })
  .refine(
    (b) => b.open != null || b.burstUsd != null || b.windowUsd != null,
    "empty",
  );

export async function POST(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok)
    return Response.json({ error: access.error }, { status: access.status });
  const limited = guardExpensive(req, "admin-perps-liq", LIMITS, {});
  if (limited) return limited;
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch {
    return Response.json({ error: "invalid body" }, { status: 400 });
  }
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    if (body.burstUsd != null || body.windowUsd != null)
      setLiqThresholds(db, {
        ...(body.burstUsd != null ? { burstUsd: body.burstUsd } : {}),
        ...(body.windowUsd != null ? { windowUsd: body.windowUsd } : {}),
      });
    if (body.open != null)
      setPerpsLiqAlerts(db, body.open, Math.floor(Date.now() / 1000));
    return Response.json(view(db));
  } catch (e) {
    if (e instanceof PerpsLiqError)
      return Response.json({ error: e.message }, { status: 400 });
    throw e;
  } finally {
    db.close();
  }
}
