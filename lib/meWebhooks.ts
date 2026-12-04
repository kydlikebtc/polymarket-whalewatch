import type { DB } from "./db";
import { parseBusTypes, keyAllowsEvent } from "./apiKeys";

// 「我的 webhook 端点」的归属层(2026-09-15)。
//
// 投递侧本来就是多租户的(lib/webhookDelivery.listActiveWebhooks 已经
// `JOIN api_keys`),缺的只是让用户**自己管**端点 —— 此前必须找 admin 代配。
//
// **越权红线**:端点不直接挂用户,而是挂在 api_key 上(webhook_endpoints
// .api_key_id)。所以每一次操作都要顺着 `端点 → key → owner_user_id` 查回去,
// 确认那把 key 确实是这个人的。本模块把这条链收在一处,路由层只调它 ——
// 分散判断是漏判的来源。

export interface MyWebhookRow {
  id: number;
  apiKeyId: number;
  keyLabel: string;
  url: string;
  active: boolean;
  consecutiveFailures: number;
  lastError: string | null;
  createdAt: number;
  /** 端点勾选的推送类型;null = 仅策略信号(registerWebhook 的历史默认)。 */
  busTypes: string[] | null;
}

/**
 * 我的端点。
 *
 * **刻意不返回 `secret`** —— 沿用 TgTargetRow 不回显 bot_token 的既有纪律。
 * 签名密钥在注册那一次交给用户,此后列表只证明"它存在",丢了就删掉重建。
 */
export function listMyWebhooks(db: DB, userId: number): MyWebhookRow[] {
  return (
    db
      .prepare(
        `SELECT w.id, w.api_key_id, w.url, w.active, w.consecutive_failures,
                w.last_error, w.created_at, w.bus_types, k.label AS key_label
           FROM webhook_endpoints w
           JOIN api_keys k ON k.id = w.api_key_id
          WHERE k.owner_user_id = ?
          ORDER BY w.id`,
      )
      .all(userId) as {
      id: number;
      api_key_id: number;
      url: string;
      active: number;
      consecutive_failures: number;
      last_error: string | null;
      created_at: number;
      bus_types: string | null;
      key_label: string;
    }[]
  ).map((r) => ({
    id: r.id,
    apiKeyId: r.api_key_id,
    keyLabel: r.key_label,
    url: r.url,
    active: r.active === 1,
    consecutiveFailures: r.consecutive_failures,
    lastError: r.last_error,
    createdAt: r.created_at,
    busTypes: parseBusTypes(r.bus_types),
  }));
}

/** 这个端点是不是这个人的（顺 端点 → key → owner 查回去）。 */
export function ownsWebhook(
  db: DB,
  userId: number,
  webhookId: number,
): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS hit FROM webhook_endpoints w
         JOIN api_keys k ON k.id = w.api_key_id
        WHERE w.id = ? AND k.owner_user_id = ?`,
    )
    .get(webhookId, userId) as { hit: number } | undefined;
  return !!row;
}

export type KeyCheck =
  { ok: true; scopes: string[] | null } | { ok: false; error: string };

/**
 * 能不能拿这把 key 挂端点。
 *
 * 三道闸与 /api/admin/webhooks 一致(归属是 self 版多出来的第一道):
 *   归属 → 未吊销 → realtime tier。
 * 不属于自己时报「不存在」而非「无权」—— 不泄露"这个 id 存在"。
 */
export function checkKeyForWebhook(
  db: DB,
  userId: number,
  apiKeyId: number,
): KeyCheck {
  const key = db
    .prepare(
      "SELECT tier, bus_types, revoked_at FROM api_keys WHERE id = ? AND owner_user_id = ?",
    )
    .get(apiKeyId, userId) as
    | { tier: string; bus_types: string | null; revoked_at: number | null }
    | undefined;

  if (!key) return { ok: false, error: "key 不存在" };
  if (key.revoked_at != null) return { ok: false, error: "该 key 已吊销" };
  if (key.tier !== "realtime") {
    return {
      ok: false,
      error: "webhook 只服务 realtime tier 的 key（延迟数据请用拉取 API）",
    };
  }
  return { ok: true, scopes: parseBusTypes(key.bus_types) };
}

/**
 * 端点勾选的类型必须落在 key 的授权范围内。
 *
 * 越界项**当场拒绝**而不是静默丢弃 —— 与订阅裁剪的处置刻意相反:那边越界项
 * 是伪造请求(页面根本不提供该选项),这边则是用户拿一把窄范围的 key 去挂宽
 * 范围的端点,是个会让人困惑的真实误操作。「登记成功、永远不投」是最难排查
 * 的配置错误(同 /api/admin/webhooks 的判断)。
 */
export function scopeConflict(
  keyScopes: string[] | null,
  requested: string[] | null | undefined,
): string[] {
  // 合单事件(order)不单开范围:key 有 large 范围就能勾(lib/keyScopes.ts 的 EVENT_SCOPE)。
  return (requested ?? []).filter((t) => !keyAllowsEvent(keyScopes, t));
}
