import { randomUUID } from "node:crypto";
import {
  API_PLAN_IDS,
  isApiPlanId,
  normalizeApiPlans,
  type ApiPlan,
  type ApiPlanId,
  type ApiPlans,
} from "./apiPlans";
import type { DB } from "./db";

// API 套餐的读写(Y30,T21)。套餐定义在 lib/apiPlans.ts(纯数据),这里读库:
//   - 配置 api_plans:运营者改过的字段;
//   - api_keys.api_plan:管理页给 key 直接指定的套餐;
//   - billing_api_grants:主人买到的套餐(lib/billing.ts 付款成功时写,退款撤销)。
//
// 一把 key 的套餐按顺序取第一个(docs/plans/2026-12-17-y-series-phase3.md):
//   1. key 上直接指定的;
//   2. 主人有效期内的 API 授予(同时有几条取最高的那档);
//   3. 都没有 = 老 key(null),照今天的会员规则走,一个字节都不变。

const CONFIG_KEY = "api_plans";

export function getApiPlans(db: DB): ApiPlans {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(CONFIG_KEY) as { value: string | null } | undefined;
  if (!row?.value) return normalizeApiPlans({});
  try {
    return normalizeApiPlans(JSON.parse(row.value));
  } catch {
    console.warn(`[apiPlans] corrupt JSON for '${CONFIG_KEY}', using defaults`);
    return normalizeApiPlans({});
  }
}

/**
 * 写配置:合并到现值上再归一(管理页可能只交一个套餐的几个字段)。值变了才记
 * config_history —— 记了就进存证的参数指纹(lib/paramsDigest.ts),和会员权益表一样。
 */
export function setApiPlans(
  db: DB,
  patch: unknown,
  nowSec: number = Math.floor(Date.now() / 1000),
): ApiPlans {
  const cur = getApiPlans(db);
  const p =
    typeof patch === "object" && patch !== null
      ? (patch as Record<string, unknown>)
      : {};
  const merged: Record<string, unknown> = {};
  for (const id of API_PLAN_IDS) {
    const one = p[id];
    merged[id] =
      typeof one === "object" && one !== null
        ? { ...cur[id], ...(one as Record<string, unknown>) }
        : cur[id];
  }
  const next = normalizeApiPlans(merged);
  const value = JSON.stringify(next);
  const prev = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(CONFIG_KEY) as { value: string | null } | undefined;
  if (prev?.value === value) return next;
  db.transaction(() => {
    db.prepare(
      "INSERT INTO config_history (key, value, changed_at) VALUES (?, ?, ?)",
    ).run(CONFIG_KEY, value, nowSec);
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      CONFIG_KEY,
      value,
    );
  })();
  return next;
}

// ---------------------------------------------------------------- 授予

export interface ApiGrant {
  id: string;
  ownerUserId: number;
  apiPlan: ApiPlanId;
  sourceType: string;
  startsAt: number;
  endsAt: number;
  revokedAt: number | null;
}

interface GrantRow {
  id: string;
  owner_user_id: number;
  api_plan: string;
  source_type: string;
  starts_at: number;
  ends_at: number;
  revoked_at: number | null;
}

const grantFromRow = (r: GrantRow): ApiGrant => ({
  id: r.id,
  ownerUserId: r.owner_user_id,
  apiPlan: r.api_plan as ApiPlanId,
  sourceType: r.source_type,
  startsAt: r.starts_at,
  endsAt: r.ends_at,
  revokedAt: r.revoked_at,
});

/**
 * 写一条 API 授予。来源键唯一(同一笔付款重放不会写两条)。
 * 订阅制按账单周期(startsAt..endsAt);预付制给 durationSec,从「此刻」和「同一套餐
 * 现有授予的最晚结束」里较晚的那个开始接着算 —— 提前续费不吃掉剩下的天数。
 */
export function addApiGrant(
  db: DB,
  g: {
    userId: number;
    apiPlan: ApiPlanId;
    sourceType: string;
    sourceKey: string;
    startsAt: number | null;
    endsAt: number | null;
    durationSec: number | null;
    at: number;
  },
): void {
  let starts = g.startsAt;
  let ends = g.endsAt;
  if (starts == null || ends == null) {
    const last = db
      .prepare(
        `SELECT MAX(ends_at) AS e FROM billing_api_grants
          WHERE owner_user_id = ? AND api_plan = ? AND revoked_at IS NULL AND ends_at > ?`,
      )
      .get(g.userId, g.apiPlan, g.at) as { e: number | null };
    starts = Math.max(g.at, last.e ?? 0);
    ends = starts + (g.durationSec ?? 0);
  }
  if (ends <= starts) throw new Error("API grant needs a positive period");
  db.prepare(
    `INSERT INTO billing_api_grants
      (id, owner_user_id, api_plan, source_type, source_key, starts_at, ends_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(source_key) DO NOTHING`,
  ).run(
    randomUUID(),
    g.userId,
    g.apiPlan,
    g.sourceType,
    g.sourceKey,
    starts,
    ends,
    g.at,
  );
}

export function listApiGrants(db: DB, userId: number): ApiGrant[] {
  return (
    db
      .prepare(
        "SELECT * FROM billing_api_grants WHERE owner_user_id = ? ORDER BY starts_at, id",
      )
      .all(userId) as GrantRow[]
  ).map(grantFromRow);
}

/** 主人此刻有效的 API 授予里最高的那档;没有是 null。 */
export function activeApiGrant(
  db: DB,
  userId: number,
  nowSec: number,
): ApiGrant | null {
  const rows = (
    db
      .prepare(
        `SELECT * FROM billing_api_grants
          WHERE owner_user_id = ? AND revoked_at IS NULL AND starts_at <= ? AND ends_at > ?`,
      )
      .all(userId, nowSec, nowSec) as GrantRow[]
  )
    .filter((r) => isApiPlanId(r.api_plan))
    .map(grantFromRow);
  if (rows.length === 0) return null;
  const rank = (id: ApiPlanId) => API_PLAN_IDS.indexOf(id);
  rows.sort((a, b) => rank(b.apiPlan) - rank(a.apiPlan) || b.endsAt - a.endsAt);
  return rows[0];
}

// ---------------------------------------------------------------- key 的套餐

export type KeyPlanSource = "key" | "grant";

export interface KeyPlan {
  id: ApiPlanId;
  source: KeyPlanSource;
  /** 购买来的套餐到哪天;key 上直接指定的没有到期。 */
  until: number | null;
  plan: ApiPlan;
}

/**
 * 一把 key 此刻的套餐。null = 老 key(没指定、主人也没买)。只读。
 * `apiPlanCol` 是 api_keys.api_plan 的原值,调用方已经读了那一行就直接传,省一次查询。
 */
export function resolveKeyPlan(
  db: DB,
  key: { apiPlan: string | null; ownerUserId: number | null },
  nowSec: number,
  plans: ApiPlans = getApiPlans(db),
): KeyPlan | null {
  if (isApiPlanId(key.apiPlan)) {
    return {
      id: key.apiPlan,
      source: "key",
      until: null,
      plan: plans[key.apiPlan],
    };
  }
  if (key.ownerUserId == null) return null;
  const g = activeApiGrant(db, key.ownerUserId, nowSec);
  if (!g) return null;
  return {
    id: g.apiPlan,
    source: "grant",
    until: g.endsAt,
    plan: plans[g.apiPlan],
  };
}

/** 管理页:给一把 key 指定套餐,或者清掉(null = 回到购买 / 老规则)。 */
export function setKeyApiPlan(
  db: DB,
  keyId: number,
  apiPlan: ApiPlanId | null,
): boolean {
  return (
    db
      .prepare(
        "UPDATE api_keys SET api_plan = ? WHERE id = ? AND revoked_at IS NULL",
      )
      .run(apiPlan, keyId).changes === 1
  );
}
