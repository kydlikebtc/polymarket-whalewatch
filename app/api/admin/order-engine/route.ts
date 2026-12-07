import { z } from "zod";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  DEFAULT_ORDER_ENGINE,
  getOrderEngineConfig,
  ORDER_ENGINE_LIMITS,
  setOrderEngineConfig,
} from "../../../../lib/orders/config";
import {
  buildGapStatsReport,
  gateOneReading,
  gateThreeReading,
  readGapStatsRows,
} from "../../../../lib/orders/gapStats";
import { loadOrderEngineStatus } from "../../../../lib/orders/shadow";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「管线」页签的合单引擎（拆单聚合 S10；ADMIN_TOKEN 后，非公开 API）：
//   GET   当前配置、默认值、可改范围，状态卡的读数（零上游：读合单的几张表、alerts 和
//         discord_jobs），和闸门 A 第 1、3 条的读数（gate1、gate3，两个推送开关的确认框用）
//   POST  改开关、合单推送（push）、全小单推送（smallOnlyPush，S17）、同事件合并（eventMerge，S30）、主口径（mainBasis，闸门 B 之后）、建仓层并进拆单累计（buildAccum）、间隔、最长时长、抓取下限、
//         点名补读（rereadOnFire，S15）；其余配置项原样保留。引擎每轮热读，下一轮生效。给了
//         rereadOnFire 就记下是明确设过的（rereadSet），之后不再跟着代码里的默认值走
//         （lib/orders/config.ts）
//
// 合单推送（S11）默认关着（影子）。页面上的按钮（S12）翻动前要二次确认，确认框里写明闸门 A
// 第 1、2 条当前的读数；接口本身不拦。推送开着的时段记在 order_push_periods 里，状态卡的
// pushSince 是现在这一段的起点。全小单推送（S17）也默认关着，按钮翻动前同样二次确认，确认框里
// 写明闸门 A 第 3 条的读数。

const L = ORDER_ENGINE_LIMITS;
const Body = z
  .object({
    enabled: z.boolean(),
    push: z.enum(["off", "on"]),
    gapSec: z.number().int().min(L.gapSec[0]).max(L.gapSec[1]),
    maxSpanSec: z.number().int().min(L.maxSpanSec[0]).max(L.maxSpanSec[1]),
    floorUsd: z.number().int().min(L.floorUsd[0]).max(L.floorUsd[1]),
    smallOnlyPush: z.boolean(),
    eventMerge: z.boolean(),
    mainBasis: z.enum(["fill", "order"]),
    buildAccum: z.boolean(),
    rereadOnFire: z.boolean(),
  })
  .partial()
  .strict();

const LIMITS = { perIp: 60, global: 120 };

function openDash() {
  return openDb(process.env.DASH_DB ?? "data.sqlite");
}

function payload(db: ReturnType<typeof openDash>, nowSec: number) {
  const config = getOrderEngineConfig(db);
  const status = loadOrderEngineStatus(db, nowSec, config);
  // 第 2 条就是状态卡上的 gate，不再重放一遍。
  const gap = buildGapStatsReport({
    rows: readGapStatsRows(db, nowSec),
    nowSec,
    shadow: status.gate,
  });
  return {
    config,
    defaults: DEFAULT_ORDER_ENGINE,
    limits: ORDER_ENGINE_LIMITS,
    status,
    gate1: gateOneReading(gap),
    gate3: gateThreeReading(gap),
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
        error: `参数不对：推送只能是 off 或 on，全小单推送、同事件合并、建仓层并进拆单累计和点名补读只能是 true 或 false，主口径只能是 fill 或 order，间隔 ${L.gapSec[0]}–${L.gapSec[1]} 秒，最长时长 ${L.maxSpanSec[0]}–${L.maxSpanSec[1]} 秒，抓取下限 ${L.floorUsd[0]}–${L.floorUsd[1]} 美元，都是整数`,
      },
      { status: 400 },
    );
  }
  let db: ReturnType<typeof openDash> | null = null;
  try {
    db = openDash();
    const next = {
      ...getOrderEngineConfig(db),
      ...body,
      ...(body.rereadOnFire === undefined ? {} : { rereadSet: true }),
    };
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
