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
//    Free 套餐另有一个所有免费 key 合用的桶(FREE_POOL_PER_MIN):领 key 不要钱,一个人能注册很多
//    账户,单看每把 key 拦不住。付费套餐不进这个桶,免费的挤满了也不影响他们。
// 2. 正文:429 是 { error, plan, limitPerMin, retryAfterSec } + Retry-After;
//    403 是 { error, plan, requiredPlan }。requiredPlan 是此刻套餐表里第一个有这项能力的
//    套餐,一个都没有时是 null(运营者把所有套餐的这项都关了)。

/** 总桶在限流表里的名字前缀;一把 key 一个桶。 */
export const PLAN_BUCKET_PREFIX = "api-plan:apikey:";

/** 所有免费 key 合起来每分钟的次数:二十把同时跑满才会碰到。 */
export const FREE_POOL_PER_MIN = 600;
export const FREE_POOL_BUCKET = "api-plan:free:__all__";

export type PlanCharge =
  | { ok: true }
  /** pool = 不是这把 key 用多了,是所有免费 key 合起来到顶了。 */
  | { ok: false; retryAfterSec: number; pool?: true };

/** 从总桶里扣 cost 次(钱包情报按地址数扣)。只在公开部署调(checkFeedAccess 已经分过)。 */
export function chargePlanBucket(
  keyId: number,
  kp: KeyPlan,
  cost = 1,
  nowMs: number = Date.now(),
): PlanCharge {
  const key = `${PLAN_BUCKET_PREFIX}${keyId}`;
  const spend = Math.max(1, cost);
  if (!rateLimit(key, kp.plan.ratePerMin, 60_000, nowMs, spend)) {
    return { ok: false, retryAfterSec: rateLimitResetInSec(key, nowMs) || 60 };
  }
  // 自己那份已经用完的不再扣合用的桶,一把失控的 key 拖不垮别人。
  if (
    kp.id === "free" &&
    !rateLimit(FREE_POOL_BUCKET, FREE_POOL_PER_MIN, 60_000, nowMs, spend)
  ) {
    return {
      ok: false,
      retryAfterSec: rateLimitResetInSec(FREE_POOL_BUCKET, nowMs) || 60,
      pool: true,
    };
  }
  return { ok: true };
}

export interface PlanLimitedBody {
  error: string;
  plan: ApiPlanId;
  limitPerMin: number;
  retryAfterSec: number;
}

export function planRateLimited(
  kp: KeyPlan,
  { retryAfterSec, pool }: { retryAfterSec: number; pool?: boolean },
): Response {
  const body: PlanLimitedBody = {
    error: pool
      ? `rate limited — all Free keys together share ${FREE_POOL_PER_MIN} requests a minute and they are used up; retry after the Retry-After seconds`
      : `rate limited — the ${API_PLAN_LABEL[kp.id]} plan allows ${kp.plan.ratePerMin} requests a minute across all endpoints; retry after the Retry-After seconds`,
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

/**
 * 套餐不含某能力的 403。caps 给几项就要同时都有(Free 撞钱包情报:既要实时又要钱包情报,
 * requiredPlan 是两样都有的最低套餐 Pro,不是只管实时的 Hobby —— 阶段 3 验收时发现)。
 * 正文里说的能力是最后一项(或 what)。
 */
export function planForbidden(
  db: DB,
  kp: Pick<KeyPlan, "id">,
  caps: PlanCapability | PlanCapability[],
  what?: string,
): Response {
  const list = Array.isArray(caps) ? caps : [caps];
  const requiredPlan = lowestPlanWith(getApiPlans(db), (p) =>
    list.every((c) => planHas(p, c)),
  );
  const thing = what ?? CAPABILITY_TEXT[list[list.length - 1]];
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
