import { isPublicDeployment, tokenMatches, type EnvLike } from "./apiGuard";
import { verifyApiKey, type ApiKeyTier } from "./apiKeys";
import { chargePlanBucket, planRateLimited } from "./apiPlanGate";
import type { KeyPlan } from "./apiPlanStore";
import { countApiCall } from "./apiUsage";
import { openDb, type DB } from "./db";

// 对外信号批次 2:/api/signals 鉴权(从 route 抽出以便测试)。
// 两条并联的合法路径:
//   1. env SIGNAL_FEED_TOKEN(v1 兼容,mm-mobile 的既有配置)→ 恒 realtime;
//   2. api_keys 表(多租户)→ key 范围与所属用户当前有效权益的交集。
// fail-closed 语义保持 v1:公开部署下两边都没配置 = feed 关闭(403);
// 配置了但 token 不对 = 401。本地开发照旧全开(realtime)。

export type FeedAccess =
  | {
      ok: true;
      tier: ApiKeyTier;
      keyId?: number;
      /** 订阅范围;null/缺省 = 不限(env token 与本地开发都是不限)。 */
      busTypes?: string[] | null;
      /** 有套餐的 key 才有(Y30);老 key、env 令牌、本地开发都没有这个字段。 */
      apiPlan?: KeyPlan;
    }
  | {
      ok: false;
      status: 401 | 403 | 429;
      error: string;
      /**
       * 套餐的门给的完整响应(429 的 { error, plan, limitPerMin, retryAfterSec } +
       * Retry-After)。有它就原样回它,没有就是今天的 { error }(feedDenied)。
       */
      response?: Response;
    };

/** 鉴权没过时回什么:套餐的门给了完整响应就用它,否则是今天的 { error }。 */
export function feedDenied(
  access: Extract<FeedAccess, { ok: false }>,
): Response {
  return (
    access.response ??
    Response.json({ error: access.error }, { status: access.status })
  );
}

export function checkFeedAccess(
  req: Request,
  db: DB,
  env: EnvLike = process.env,
  nowSec: number = Math.floor(Date.now() / 1000),
): FeedAccess {
  if (!isPublicDeployment(env)) return { ok: true, tier: "realtime" };
  const provided =
    req.headers.get("x-feed-token") ??
    (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const envToken = (env.SIGNAL_FEED_TOKEN ?? "").trim();
  if (envToken && provided && tokenMatches(provided, envToken)) {
    return { ok: true, tier: "realtime" };
  }
  const viaKey = provided ? verifyApiKey(db, provided, nowSec) : null;
  // 计量(Y30 / T21):认出 key 就记一次,只进内存,60 秒合并落库;不影响响应。
  if (viaKey) countUsage(req, db, viaKey.id, nowSec);
  if (viaKey?.apiPlan) {
    // 套餐总桶(T22):所有带 key 的接口共用。老 key 不进这里。
    const charged = chargePlanBucket(viaKey.id, viaKey.apiPlan);
    if (!charged.ok) {
      return {
        ok: false,
        status: 429,
        error: "rate limited",
        response: planRateLimited(viaKey.apiPlan, charged.retryAfterSec),
      };
    }
    return {
      ok: true,
      tier: viaKey.tier,
      keyId: viaKey.id,
      busTypes: viaKey.busTypes,
      apiPlan: viaKey.apiPlan,
    };
  }
  if (viaKey)
    return {
      ok: true,
      tier: viaKey.tier,
      keyId: viaKey.id,
      busTypes: viaKey.busTypes,
    };
  const activeKeys = (
    db
      .prepare("SELECT COUNT(*) AS n FROM api_keys WHERE revoked_at IS NULL")
      .get() as { n: number }
  ).n;
  if (!envToken && activeKeys === 0) {
    return {
      ok: false,
      status: 403,
      error:
        "信号 feed 未开放：公开部署未配置 SIGNAL_FEED_TOKEN 也未签发任何 api key（scripts/issue-key.ts 或 /api/admin/keys 签发后即可对接）",
    };
  }
  return {
    ok: false,
    status: 401,
    error: "需要有效的 feed 令牌（x-feed-token 或 Bearer）",
  };
}

function countUsage(req: Request, db: DB, keyId: number, nowSec: number) {
  let pathname: string;
  try {
    pathname = new URL(req.url).pathname;
  } catch {
    return;
  }
  // 落库要自己开连接:调用方手里的这条连接请求一结束就关了。
  const file = db.name;
  countApiCall(keyId, pathname, () => openDb(file), nowSec);
}
