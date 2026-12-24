import { getApiKeyAccessById } from "./apiKeys";
import { getApiPlans, resolveKeyPlan } from "./apiPlanStore";
import { getDiscordIdentity, getUserEmail } from "./userIdentities";
import { legacyPlanFor, type ApiPlanId } from "./apiPlans";
import { readUsageDays, readUsageTotals, type UsageDay } from "./apiUsage";
import type { DB } from "./db";
import { effectiveTierFor } from "./planEntitlements";
import { getUser } from "./users";

// 用量面板(Y30,T22):/me 的 API key 一栏下面(本人的 key),管理页「会员账单」里的 API 客户表
// (全部没吊销的 key)。只读 api_usage_day 和 api_keys,不碰 last_used_at。
//
// 计数是进程里攒一分钟才写库的(lib/apiUsage.ts),所以面板上最多少一分钟、进程重启时最多
// 丢一分钟 —— 页面上照实写。

export const USAGE_PANEL_DAYS = 30;

/** 一把 key 的套餐来自哪:管理页指定 / 主人买的 / 老 key 按会员折算(只给新能力用)。 */
export type UsagePlanSource = "key" | "grant" | "member";

export interface UsageKeyPlan {
  id: ApiPlanId;
  source: UsagePlanSource;
  /** 买来的套餐到哪天;指定的和会员折算的是 null(会员折算跟着会员到期)。 */
  until: number | null;
  /** 总桶每分钟几次;会员折算的老 key 没有总桶,是 null。 */
  ratePerMin: number | null;
  commercial: boolean;
}

export interface UsageKeyRow {
  id: number;
  label: string;
  /** null = 老 key,主人也不是付费会员(没有任何套餐可言)。 */
  plan: UsageKeyPlan | null;
  lastUsedAt: number | null;
  calls30d: number;
}

export interface MyUsage {
  nowSec: number;
  days: UsageDay[];
  keys: UsageKeyRow[];
}

interface KeyRowRaw {
  id: number;
  label: string;
  api_plan: string | null;
  owner_user_id: number | null;
  last_used_at: number | null;
}

function keyPlanFor(
  db: DB,
  r: KeyRowRaw,
  nowSec: number,
  plans = getApiPlans(db),
): UsageKeyPlan | null {
  const kp = resolveKeyPlan(
    db,
    { apiPlan: r.api_plan, ownerUserId: r.owner_user_id },
    nowSec,
    plans,
  );
  if (kp) {
    return {
      id: kp.id,
      source: kp.source,
      until: kp.until,
      ratePerMin: kp.plan.ratePerMin,
      commercial: kp.plan.commercial,
    };
  }
  if (r.owner_user_id == null) return null;
  const owner = getUser(db, r.owner_user_id);
  if (!owner) return null;
  const legacy = legacyPlanFor(effectiveTierFor(owner, nowSec));
  if (!legacy) return null;
  return {
    id: legacy,
    source: "member",
    until: null,
    ratePerMin: null,
    commercial: plans[legacy].commercial,
  };
}

/** 本人的用量:没吊销的 key 各一行 + 这些 key 合起来最近 30 天每天按五组的调用数。 */
export function readMyUsage(db: DB, userId: number, nowSec: number): MyUsage {
  const rows = db
    .prepare(
      "SELECT id, label, api_plan, owner_user_id, last_used_at FROM api_keys WHERE owner_user_id = ? AND revoked_at IS NULL ORDER BY id",
    )
    .all(userId) as KeyRowRaw[];
  const totals = readUsageTotals(db, USAGE_PANEL_DAYS, nowSec);
  const plans = getApiPlans(db);
  return {
    nowSec,
    days: readUsageDays(
      db,
      rows.map((r) => r.id),
      USAGE_PANEL_DAYS,
      nowSec,
    ),
    keys: rows.map((r) => ({
      id: r.id,
      label: r.label,
      plan: keyPlanFor(db, r, nowSec, plans),
      lastUsedAt: r.last_used_at,
      calls30d: totals.get(r.id) ?? 0,
    })),
  };
}

export interface ApiCustomerRow extends UsageKeyRow {
  ownerUserId: number | null;
  /** 主人的显示名:label、Telegram 用户名、Discord 用户名、邮箱里第一个有的;都没有是 null。 */
  ownerName: string | null;
  /** 登记了几个启用的 Webhook 端点。 */
  webhooks: number;
  /** 有 Webhook 端点,但这把 key 的套餐不含 Webhook:投递时跳过(登记没删)。 */
  webhookBlockedByPlan: boolean;
}

/** 管理页的 API 客户表:每把没吊销的 key 一行,30 天调用多的在前。 */
export function readApiCustomers(db: DB, nowSec: number): ApiCustomerRow[] {
  const rows = db
    .prepare(
      "SELECT id, label, api_plan, owner_user_id, last_used_at FROM api_keys WHERE revoked_at IS NULL ORDER BY id",
    )
    .all() as KeyRowRaw[];
  const totals = readUsageTotals(db, USAGE_PANEL_DAYS, nowSec);
  const hooks = new Map(
    (
      db
        .prepare(
          "SELECT api_key_id AS k, COUNT(*) AS n FROM webhook_endpoints WHERE active = 1 GROUP BY api_key_id",
        )
        .all() as { k: number; n: number }[]
    ).map((r) => [r.k, r.n]),
  );
  const plans = getApiPlans(db);
  const out = rows.map((r): ApiCustomerRow => {
    const plan = keyPlanFor(db, r, nowSec, plans);
    const owner = r.owner_user_id == null ? null : getUser(db, r.owner_user_id);
    const webhooks = hooks.get(r.id) ?? 0;
    let blocked = false;
    if (webhooks > 0 && plan && plan.source !== "member") {
      const access = getApiKeyAccessById(db, r.id, nowSec);
      blocked = access?.apiPlan != null && !access.apiPlan.plan.webhook;
    }
    return {
      id: r.id,
      label: r.label,
      plan,
      lastUsedAt: r.last_used_at,
      calls30d: totals.get(r.id) ?? 0,
      ownerUserId: r.owner_user_id,
      ownerName: owner
        ? owner.label ||
          owner.tgUsername ||
          getDiscordIdentity(db, owner.id)?.username ||
          getUserEmail(db, owner.id)
        : null,
      webhooks,
      webhookBlockedByPlan: blocked,
    };
  });
  out.sort((a, b) => b.calls30d - a.calls30d || a.id - b.id);
  return out;
}
