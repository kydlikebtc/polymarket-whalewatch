import { z } from "zod";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { API_PLAN_IDS, DEFAULT_API_PLANS } from "../../../../lib/apiPlans";
import {
  getApiBusinessOpen,
  getApiFreeKeysOpen,
  getApiPlans,
  setApiBusinessOpen,
  setApiFreeKeysOpen,
  setApiPlans,
  setKeyApiPlan,
} from "../../../../lib/apiPlanStore";
import { readApiSaleReadiness } from "../../../../lib/apiSale";
import { readApiCustomers } from "../../../../lib/apiUsageView";
import { openDb } from "../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「会员账单」里的「API 套餐」(Y30,T21;ADMIN_TOKEN 后,非公开 API)。
//   GET:五个套餐此刻的值和出厂默认值,加 API 客户表(T22:每把没吊销的 key 一行)和 $29 档的开卖条件
//   (R19,lib/apiSale.ts)。
//   POST {action:"savePlans", plans}:改套餐字段(只交改的那几个也行;坏值回落,记 config_history)。
//   POST {action:"setKeyPlan", keyId, apiPlan|null}:给一把 key 直接指定套餐,null = 清掉
//   (回到「看主人买的套餐,没有就是老 key」)。
//   POST {action:"setSwitch", key:"api_business_open"|"api_free_keys_open", open}:两个开关(T23;Business
//   默认关,免费 key 默认开;改动记进开关记录)。

const LIMITS = { perIp: 30, global: 60 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok)
    return Response.json({ error: access.error }, { status: access.status });
  const limited = guardExpensive(req, "admin-api-plans", LIMITS, {});
  if (limited) return limited;
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    return Response.json({
      plans: getApiPlans(db),
      defaults: DEFAULT_API_PLANS,
      customers: readApiCustomers(db, nowSec),
      sale: readApiSaleReadiness(db, nowSec),
      switches: switchesOf(db),
    });
  } finally {
    db.close();
  }
}

function switchesOf(db: ReturnType<typeof openDb>) {
  return {
    api_business_open: getApiBusinessOpen(db),
    api_free_keys_open: getApiFreeKeysOpen(db),
  };
}

const Body = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("setSwitch"),
      key: z.enum(["api_business_open", "api_free_keys_open"]),
      open: z.boolean(),
    })
    .strict(),
  z
    .object({
      action: z.literal("savePlans"),
      plans: z.record(z.string(), z.unknown()),
    })
    .strict(),
  z
    .object({
      action: z.literal("setKeyPlan"),
      keyId: z.number().int().positive(),
      apiPlan: z.enum(API_PLAN_IDS).nullable(),
    })
    .strict(),
]);

export async function POST(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok)
    return Response.json({ error: access.error }, { status: access.status });
  const limited = guardExpensive(req, "admin-api-plans", LIMITS, {});
  if (limited) return limited;
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch (e) {
    return Response.json(
      { error: `请求体不合法:${e instanceof Error ? e.message : String(e)}` },
      { status: 400 },
    );
  }
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    if (body.action === "savePlans") {
      return Response.json({ plans: setApiPlans(db, body.plans) });
    }
    if (body.action === "setSwitch") {
      if (body.key === "api_business_open") setApiBusinessOpen(db, body.open);
      else setApiFreeKeysOpen(db, body.open);
      return Response.json({ switches: switchesOf(db) });
    }
    const ok = setKeyApiPlan(db, body.keyId, body.apiPlan);
    if (!ok)
      return Response.json({ error: "key 不存在或已吊销" }, { status: 404 });
    return Response.json({ keyId: body.keyId, apiPlan: body.apiPlan });
  } finally {
    db.close();
  }
}
