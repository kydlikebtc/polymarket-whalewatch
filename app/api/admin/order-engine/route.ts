import { z } from "zod";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  DEFAULT_ORDER_ENGINE,
  getOrderEngineConfig,
  ORDER_ENGINE_LIMITS,
  setOrderEngineConfig,
} from "../../../../lib/orders/config";
import { loadOrderEngineStatus } from "../../../../lib/orders/shadow";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「管线」页签的合单引擎（拆单聚合 S10；ADMIN_TOKEN 后，非公开 API）：
//   GET   当前配置、默认值、可改范围，和状态卡的读数（零上游：读合单的几张表和 alerts）
//   POST  改开关、合单推送（push）、间隔、最长时长、抓取下限；其余配置项原样保留。引擎每轮热读，
//         下一轮生效
//
// 合单推送（S11）只能在这里翻动，页面上还没有按钮（S12 加上，带二次确认），默认仍是影子。推送开着
// 的时段记在 order_push_periods 里，状态卡的 pushSince 是现在这一段的起点。

const L = ORDER_ENGINE_LIMITS;
const Body = z
  .object({
    enabled: z.boolean(),
    push: z.enum(["off", "on"]),
    gapSec: z.number().int().min(L.gapSec[0]).max(L.gapSec[1]),
    maxSpanSec: z.number().int().min(L.maxSpanSec[0]).max(L.maxSpanSec[1]),
    floorUsd: z.number().int().min(L.floorUsd[0]).max(L.floorUsd[1]),
  })
  .partial()
  .strict();

const LIMITS = { perIp: 60, global: 120 };

function openDash() {
  return openDb(process.env.DASH_DB ?? "data.sqlite");
}

function payload(db: ReturnType<typeof openDash>, nowSec: number) {
  const config = getOrderEngineConfig(db);
  return {
    config,
    defaults: DEFAULT_ORDER_ENGINE,
    limits: ORDER_ENGINE_LIMITS,
    status: loadOrderEngineStatus(db, nowSec, config),
  };
}

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-order-engine", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDash> | null = null;
  try {
    db = openDash();
    return Response.json(payload(db, Math.floor(Date.now() / 1000)));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/order-engine] GET failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}

export async function POST(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-order-engine", LIMITS, {});
  if (limited) return limited;
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch {
    return Response.json(
      {
        error: `参数不对：推送只能是 off 或 on，间隔 ${L.gapSec[0]}–${L.gapSec[1]} 秒，最长时长 ${L.maxSpanSec[0]}–${L.maxSpanSec[1]} 秒，抓取下限 ${L.floorUsd[0]}–${L.floorUsd[1]} 美元，都是整数`,
      },
      { status: 400 },
    );
  }
  let db: ReturnType<typeof openDash> | null = null;
  try {
    db = openDash();
    const next = { ...getOrderEngineConfig(db), ...body };
    if (next.maxSpanSec < next.gapSec) {
      return Response.json({ error: "最长时长不能短于间隔" }, { status: 400 });
    }
    const nowSec = Math.floor(Date.now() / 1000);
    setOrderEngineConfig(db, next, nowSec);
    return Response.json(payload(db, nowSec));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/order-engine] POST failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
