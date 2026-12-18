import { guardExpensive } from "../../../../lib/apiGuard";
import { apiKeyOwnerPlan } from "../../../../lib/apiKeys";
import {
  chargePlanBucket,
  planForbidden,
  planRateLimited,
} from "../../../../lib/apiPlanGate";
import { getApiPlans } from "../../../../lib/apiPlanStore";
import { legacyPlanFor, lowestPlanWith } from "../../../../lib/apiPlans";
import { countApiCall } from "../../../../lib/apiUsage";
import {
  CONTRACT_RETRY_AFTER_SEC,
  gateContract,
} from "../../../../lib/contractAccess";
import type { WalletIntelResponse } from "../../../../lib/contractResponses";
import { VIEW_NOTICE } from "../../../../lib/contractViews";
import { openDb } from "../../../../lib/db";
import {
  parseWalletIntelBody,
  readWalletIntel,
  WALLET_INTEL_LIMITS,
} from "../../../../lib/walletIntel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 批量钱包情报(Y31,T24;docs/api-access.md §27)。POST { addresses: [...] },一次最多 100 个
// (去重后计),只读本地库,不调上游。
//
// 权限:要 wallet 范围、realtime tier;有套餐的 key 看套餐的 walletIntel(Pro 及以上);老 key
// 按主人的会员档折算(dev 当 Pro 可用,paid 当 Hobby 不可用,403 写明要 Pro)。没有主人或主人没有
// 会员档的 key 在鉴权那一步就过不来(401 / 延迟档 403),这里的 legacy == null 只是兜底。env 令牌和
// 本地开发放行。
//
// 计量和限速按地址数:鉴权那一步已经记了一次、扣了一次,这里补上其余 n − 1 次。老 key 没有套餐总桶,
// 走一个按 key 的地址预算(WALLET_INTEL_LIMITS,cost = 地址数)。

export async function POST(req: Request) {
  const nowSec = Math.floor(Date.now() / 1000);
  try {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      const gate = gateContract(req, db, {
        what: "wallet intel",
        scope: "wallet",
        capability: "walletIntel",
      });
      if (!gate.ok) return gate.response;
      const access = gate.access;
      if (access.keyId != null && !access.apiPlan) {
        const member = apiKeyOwnerPlan(db, access.keyId, nowSec);
        const legacy = legacyPlanFor(member);
        const plans = getApiPlans(db);
        if (legacy == null) {
          const need = lowestPlanWith(plans, (p) => p.walletIntel);
          return Response.json(
            {
              error: `wallet intel needs an API plan${need ? ` (${need} or above)` : ""}; this key has no plan and no member plan to count as one`,
              requiredPlan: need,
            },
            { status: 403 },
          );
        }
        if (!plans[legacy].walletIntel) {
          return planForbidden(db, { id: legacy }, "walletIntel");
        }
      }

      let raw: unknown;
      try {
        raw = await req.json();
      } catch {
        return Response.json(
          { error: 'body must be JSON like { "addresses": ["0x…"] }' },
          { status: 400 },
        );
      }
      const parsed = parseWalletIntelBody(raw);
      if (!parsed.ok) {
        return Response.json({ error: parsed.error }, { status: 400 });
      }
      const n = parsed.addresses.length;

      if (n > 1 && access.keyId != null) {
        // 鉴权时已经按 1 次记过、扣过。
        countApiCall(
          access.keyId,
          new URL(req.url).pathname,
          () => openDb(db.name),
          nowSec,
          n - 1,
        );
      }
      if (access.apiPlan) {
        if (n > 1) {
          const charged = chargePlanBucket(
            access.keyId!,
            access.apiPlan,
            n - 1,
          );
          if (!charged.ok) {
            return planRateLimited(access.apiPlan, charged.retryAfterSec);
          }
        }
      } else {
        const subject = {
          key: access.keyId != null ? `apikey:${access.keyId}` : "feed-token",
          limit: WALLET_INTEL_LIMITS.perIp,
        };
        const limited = guardExpensive(
          req,
          "wallet-intel",
          { ...WALLET_INTEL_LIMITS, cost: n },
          {},
          process.env,
          subject,
        );
        if (limited) {
          return Response.json(
            {
              error: `rate limited — wallet intel allows ${WALLET_INTEL_LIMITS.perIp} addresses a minute per key; retry after the Retry-After seconds`,
            },
            {
              status: 429,
              headers: { "retry-after": String(CONTRACT_RETRY_AFTER_SEC) },
            },
          );
        }
      }

      const wallets = readWalletIntel(db, parsed.addresses, nowSec);
      return Response.json({
        updatedAt: nowSec,
        count: n,
        wallets,
        notice: VIEW_NOTICE,
      } satisfies WalletIntelResponse);
    } finally {
      db.close();
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/wallets/intel] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
