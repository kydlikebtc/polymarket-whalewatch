import { rateLimit, rateLimitResetInSec } from "./apiGuard";
import { getApiPlans, type KeyPlan } from "./apiPlanStore";
import {
  API_PLAN_LABEL,
  lowestPlanWith,
  type ApiPlan,
  type ApiPlanId,
} from "./apiPlans";
import type { DB } from "./db";

// 套餐的门(Y30,T22;docs/plans/2026-12-17-y-series-phase3.md「T22 分档和用量面板」)。
//
// 只管有套餐的 key。老 key(没指定套餐、主人也没买)不进这里的任何一条:没有总桶,撞到的
// 403 / 429 还是今天的正文。
//
// 1. 总桶:一把有套餐的 key,所有带 key 的接口共用一个每分钟的桶(套餐的 ratePerMin)。
//    原有的按路由限流(打上游的接口、数据接口的全站上限)照旧叠在上面 —— 那些护的是上游
//    配额,和套餐无关。窗口与 lib/apiGuard 的 rateLimit 同一个(固定 60 秒)。
// 2. 正文:429 是 { error, plan, limitPerMin, retryAfterSec } + Retry-After;
//    403 是 { error, plan, requiredPlan }。requiredPlan 是此刻套餐表里第一个有这项能力的
//    套餐,一个都没有时是 null(运营者把所有套餐的这项都关了)。

/** 总桶在限流表里的名字前缀;一把 key 一个桶。 */
export const PLAN_BUCKET_PREFIX = "api-plan:apikey:";

export type PlanCharge = { ok: true } | { ok: false; retryAfterSec: number };

/** 从总桶里扣 cost 次(钱包情报按地址数扣)。只在公开部署调(checkFeedAccess 已经分过)。 */
export function chargePlanBucket(
  keyId: number,
  kp: KeyPlan,
  cost = 1,
  nowMs: number = Date.now(),
): PlanCharge {
  const key = `${PLAN_BUCKET_PREFIX}${keyId}`;
  if (rateLimit(key, kp.plan.ratePerMin, 60_000, nowMs, Math.max(1, cost))) {
    return { ok: true };
  }
  return { ok: false, retryAfterSec: rateLimitResetInSec(key, nowMs) || 60 };
}

export interface PlanLimitedBody {
  error: string;
  plan: ApiPlanId;
  limitPerMin: number;
  retryAfterSec: number;
}

export function planRateLimited(kp: KeyPlan, retryAfterSec: number): Response {
  const body: PlanLimitedBody = {
    error: `rate limited — the ${API_PLAN_LABEL[kp.id]} plan allows ${kp.plan.ratePerMin} requests a minute across all endpoints; retry after the Retry-After seconds`,
    plan: kp.id,
    limitPerMin: kp.plan.ratePerMin,
    retryAfterSec,
  };
  return Response.json(body, {
    status: 429,
    headers: { "retry-after": String(retryAfterSec) },
  });
}

export interface PlanForbiddenBody {
  error: string;
  plan: ApiPlanId;
  requiredPlan: ApiPlanId | null;
}

/** 能力名 → 套餐里的开关。 */
export type PlanCapability =
  | "realtimeSignals"
  | "stream"
  | "webhook"
  | "walletIntel";

const CAPABILITY_TEXT: Record<PlanCapability, string> = {
  realtimeSignals: "realtime data",
  stream: "the live stream",
  webhook: "webhooks",
  walletIntel: "wallet intel",
};

export function planHas(plan: ApiPlan, cap: PlanCapability): boolean {
  return plan[cap];
}

export function planForbidden(
  db: DB,
  kp: Pick<KeyPlan, "id">,
  cap: PlanCapability,
  what?: string,
): Response {
  const requiredPlan = lowestPlanWith(getApiPlans(db), (p) => planHas(p, cap));
  const thing = what ?? CAPABILITY_TEXT[cap];
  const body: PlanForbiddenBody = {
    error:
      requiredPlan == null
        ? `${thing} is not included in any plan right now`
        : `${thing} is not included in the ${API_PLAN_LABEL[kp.id]} plan — it needs ${API_PLAN_LABEL[requiredPlan]} or above`,
    plan: kp.id,
    requiredPlan,
  };
  return Response.json(body, { status: 403 });
}
