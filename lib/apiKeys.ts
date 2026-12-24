// Bare specifier on purpose (next.config.mjs 约定):webpack dev fallback 解析
// 不了 "node:" scheme,裸内置名在 webpack 与 turbopack 都工作。
import { createHash, randomBytes } from "crypto";
import type { DB } from "./db";
import { scopeForEvent } from "./keyScopes";
import { ensureDevUser, getUser, type Plan } from "./users";
import { effectiveTierFor, entitlementFor } from "./planEntitlements";
import { resolveKeyPlan, type KeyPlan } from "./apiPlanStore";
import type { ApiPlanId } from "./apiPlans";

// 对外信号批次 2:多租户只读密钥。
// 与 SIGNAL_FEED_TOKEN(env 单 token)的关系:env token 保留为 mm-mobile
// 兼容路径(等价 realtime),api_keys 承载可增删的订户 —— 单 key 吊销不牵连
// 他人,这是放弃 env 管全部订户的原因。
// 存储纪律:库里只有 sha256 hex,明文只在签发返回值里出现一次;泄库不泄 key。

export type ApiKeyTier = "realtime" | "delayed";

const hashKey = (k: string): string =>
  createHash("sha256").update(k).digest("hex");

export interface IssuedKey {
  id: number;
  /** 明文,只在这里出现一次 —— 调用方展示后即弃。 */
  key: string;
}

export function issueApiKey(
  db: DB,
  opts: {
    label: string;
    tier: ApiKeyTier;
    /**
     * 订阅范围:该 key 能拿到哪些信号类型(bus 类型 + "strategy")。
     * 省略/空数组 = 全部 —— 既有 key 与不关心分类的订阅方语义不变。
     */
    busTypes?: string[] | null;
    /**
     * key 的主人。**必填** —— 迁移后每个 key 都有主(存量 key 在
     * migrateKeysToDevUsers 里被收编到 dev 用户名下)。
     *
     * 设成必填而不是可选,是为了不留重新引入 NULL 的口子:一旦允许省略,
     * 查询就得重新写成 `owner_user_id IS NULL OR = ?`,而漏写任何一处
     * 都是越权或漏查。
     */
    ownerUserId: number;
    /** 管理页签发时直接指定的套餐(Y30 / T21);不传 = 不指定。 */
    apiPlan?: ApiPlanId | null;
  },
  nowSec: number = Math.floor(Date.now() / 1000),
): IssuedKey {
  // 24 字节随机 → base64url ≈ 32 字符;"wlk_" 前缀让日志/工单里一眼可辨
  // 这是什么 token(也便于将来按前缀扫泄漏)。
  const key = `wlk_${randomBytes(24).toString("base64url")}`;
  const res = db
    .prepare(
      "INSERT INTO api_keys (key_hash, label, tier, created_at, bus_types, owner_user_id, api_plan) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      hashKey(key),
      opts.label,
      opts.tier,
      nowSec,
      // 空数组与 undefined 都存 NULL:「没勾任何类型」在业务上只能理解为
      // 「不限」,存成空数组会变成「什么都收不到」这种没人想要的配置。
      opts.busTypes && opts.busTypes.length > 0
        ? JSON.stringify(opts.busTypes)
        : null,
      opts.ownerUserId,
      opts.apiPlan ?? null,
    );
  return { id: Number(res.lastInsertRowid), key };
}

export interface ApiKeyInfo {
  id: number;
  label: string;
  tier: ApiKeyTier;
  /** null = 不限(全部类型);数组 = 只订阅这些。 */
  busTypes: string[] | null;
  /**
   * API 套餐(Y30 / T21):key 上直接指定的,或主人买到的。老 key 没有这个字段 ——
   * 不是 null,是整个不出现,老 key 走的每一条路径都看不见它。
   */
  apiPlan?: KeyPlan;
}

/** Read current authorization without mutating audit timestamps. No implicit legacy migration. */
export function getApiKeyAccessById(
  db: DB,
  id: number,
  nowSec: number = Math.floor(Date.now() / 1000),
): ApiKeyInfo | null {
  const row = db.prepare(
    "SELECT id, label, tier, bus_types, owner_user_id, api_plan FROM api_keys WHERE id = ? AND revoked_at IS NULL",
  ).get(id) as { id: number; label: string; tier: string; bus_types: string | null; owner_user_id: number | null; api_plan: string | null } | undefined;
  if (!row || row.owner_user_id == null) return null;
  const owner = getUser(db, row.owner_user_id);
  if (!owner || owner.status !== "active") return null;
  // 有套餐的 key:有效性只看主人正常 + 套餐有效(只买 API、没买会员的客户也能有 key);
  // 信号实时与否看套餐。没有套餐 = 老 key,往下照旧。
  const apiPlan = resolveKeyPlan(db, { apiPlan: row.api_plan, ownerUserId: row.owner_user_id }, nowSec);
  if (apiPlan) {
    return {
      id: row.id,
      label: row.label,
      // 自己领的 Free key 存的是 delayed;主人买了实时的套餐,这把 key 就跟着实时。
      tier: (row.tier === "realtime" || row.api_plan === "free") && apiPlan.plan.realtimeSignals ? "realtime" : "delayed",
      busTypes: parseBusTypes(row.bus_types),
      apiPlan,
    };
  }
  const tier = effectiveTierFor(owner, nowSec);
  if (entitlementFor(db, tier).keyLimit <= 0) return null;
  return {
    id: row.id,
    label: row.label,
    tier: row.tier === "realtime" && tier !== "free" ? "realtime" : "delayed",
    busTypes: parseBusTypes(row.bus_types),
  };
}

/**
 * 这把 key 的主人此刻算哪一档(到期感知,effectiveTierFor)。数据接口(docs/api-access.md
 * §23)按它给历史深度。key 已吊销、没有主人、主人被停用是 null。只读:不碰 last_used_at
 * (那是 verifyApiKey 的事,调这个之前它已经核过一次 key 了)。
 */
export function apiKeyOwnerPlan(
  db: DB,
  id: number,
  nowSec: number = Math.floor(Date.now() / 1000),
): Plan | null {
  const row = db
    .prepare(
      "SELECT owner_user_id FROM api_keys WHERE id = ? AND revoked_at IS NULL",
    )
    .get(id) as { owner_user_id: number | null } | undefined;
  if (!row || row.owner_user_id == null) return null;
  const owner = getUser(db, row.owner_user_id);
  if (!owner || owner.status !== "active") return null;
  const tier = effectiveTierFor(owner, nowSec);
  return tier === "anon" ? "free" : tier;
}

/** Verify revocation, current owner status and current entitlement at every read. */
export function verifyApiKey(
  db: DB,
  token: string,
  nowSec: number = Math.floor(Date.now() / 1000),
): ApiKeyInfo | null {
  if (!token) return null;
  const row = db.prepare("SELECT id FROM api_keys WHERE key_hash = ?").get(hashKey(token)) as { id: number } | undefined;
  const access = row ? getApiKeyAccessById(db, row.id, nowSec) : null;
  if (!access) return null;
  db.prepare("UPDATE api_keys SET last_used_at = ? WHERE id = ?").run(nowSec, access.id);
  return access;
}

/**
 * 订阅范围解析。坏 JSON / 非数组 / 空数组一律回落 null(=不限)——
 * 宁可多给也不能让一个存坏了的字段静默切断订阅方的数据流:后者的表现是
 * 「接口通、返回 200、就是没数据」,最难排查。
 */
export function parseBusTypes(raw: string | null): string[] | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return null;
    const list = v.filter((x): x is string => typeof x === "string");
    return list.length > 0 ? list : null;
  } catch {
    return null;
  }
}

// --- 两个权限域 ------------------------------------------------------------
//
// 「这把 **key** 能访问什么」与「这个 **webhook 端点** 推什么事件」实现恰好相同
// (列表包含判断),于是长期共用一个 `busTypeAllowed`。但域早就分叉了:
//
//   · key 范围含 `market`(市场深度卡)—— 那是一种**能力**,不是事件类型;
//   · 端点推送域不含它 —— 深度卡是拉取的,**没有事件可推**。
//
// 当初把 market 塞进来时的别扭、以及 /manage 里可授予范围被迫拆成两份清单,
// 根源都在这一处合并。名字也一直在撒谎:`bus_types` 里从来就装着 `strategy`,
// 而策略信号住在 strategy_signals,根本不是 bus 类型。
//
// 拆成两个函数不是为了好看:合成一个时,「把 market 当可推送类型去检查」是一句
// 写得出来的话,拆开后它在调用点上就显得不对了。库表列名 `bus_types` 保持不动
// (改列要迁移,而列名只有维护者看得见;撒谎的是概念,不是存储)。

// 域的定义在 lib/keyScopes(零依赖,/manage 的客户端组件也从那里取)——
// 这里只再导出,免得调用方为了一个常量去认第二个模块。
export { KEY_SCOPES, PUSHABLE_TYPES } from "./keyScopes";

/** 两个域共用的判断:null / 空 = 不限,一律放行。 */
const listAllows = (list: string[] | null | undefined, v: string): boolean =>
  !list || list.length === 0 || list.includes(v);

/** 这把 key 的范围是否放行某项能力(域见 KEY_SCOPES)。 */
export function keyAllows(
  scopes: string[] | null | undefined,
  scope: string,
): boolean {
  return listAllows(scopes, scope);
}

/**
 * 这把 key 的范围是否放行某个**事件类型**(域见 WEBHOOK_TYPES)。不单开范围的类型按放行
 * 它的那个范围判:合单事件 order 按 large(lib/keyScopes.ts 的 EVENT_SCOPE)。bus[]、
 * webhook、信号名录和端点登记的范围核对都走这里,一处口径。
 */
export function keyAllowsEvent(
  scopes: string[] | null | undefined,
  type: string,
): boolean {
  return listAllows(scopes, scopeForEvent(type));
}

/** 这个 webhook 端点是否推送某个事件类型(域见 WEBHOOK_TYPES)。 */
export function endpointPushes(
  types: string[] | null | undefined,
  type: string,
): boolean {
  return listAllows(types, scopeForEvent(type));
}

/** 吊销(软删,revoked_at 时间戳即审计)。已吊销/未知 id 返回 false。 */
export function revokeApiKey(
  db: DB,
  id: number,
  nowSec: number = Math.floor(Date.now() / 1000),
): boolean {
  const res = db
    .prepare(
      "UPDATE api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL",
    )
    .run(nowSec, id);
  return res.changes === 1;
}

export interface ApiKeyRow {
  id: number;
  label: string;
  tier: string;
  createdAt: number;
  revokedAt: number | null;
  lastUsedAt: number | null;
  ownerUserId: number | null;
  /** 管理页直接指定的套餐(Y30 / T21);没指定时整个字段不出现,老返回逐字节不变。 */
  apiPlan?: string;
}

/**
 * 管理列表:无明文无 hash(hash 也是秘密的影子,列表用不着它)。
 *
 * 传 ownerUserId 则只列这个人的 —— /api/me/keys 走这条,且那个 id **只能
 * 来自 session**,永不接受请求体传入(越权红线)。
 */
export function listApiKeys(db: DB, ownerUserId?: number): ApiKeyRow[] {
  const where = ownerUserId == null ? "" : " WHERE owner_user_id = ?";
  const args = ownerUserId == null ? [] : [ownerUserId];
  return (
    db
      .prepare(
        `SELECT id, label, tier, created_at, revoked_at, last_used_at, bus_types, owner_user_id, api_plan FROM api_keys${where} ORDER BY id`,
      )
      .all(...args) as {
      id: number;
      label: string;
      tier: string;
      created_at: number;
      revoked_at: number | null;
      last_used_at: number | null;
      bus_types: string | null;
      owner_user_id: number | null;
      api_plan: string | null;
    }[]
  ).map((r) => ({
    id: r.id,
    label: r.label,
    tier: r.tier,
    createdAt: r.created_at,
    revokedAt: r.revoked_at,
    lastUsedAt: r.last_used_at,
    busTypes: parseBusTypes(r.bus_types),
    ownerUserId: r.owner_user_id,
    ...(r.api_plan ? { apiPlan: r.api_plan } : {}),
  }));
}

/**
 * 把存量 api_keys 收编到 dev 用户名下(2026-09-15 批次 3,一次性、幂等)。
 *
 * 为什么不让 owner_user_id 保持 NULL 表示「运营者手工发的 key」—— 那是**隐式
 * 语义**:NULL 同时意味着「没有主人」和「主人是运营者」,于是每处查询都得写
 * `WHERE owner_user_id IS NULL OR owner_user_id = ?`,漏写任何一处就是越权或
 * 漏查。收编之后所有查询统一成 `WHERE owner_user_id = ?`,那个口子从根上消失。
 *
 * **一个 key 一个 dev 用户**(而非全部塞进一个「运营者」账号):保留按消费者
 * 粒度封禁/降级/看用量的能力。合并成单账号会让「封一个」变成「封一片」。
 *
 * 幂等:只处理 owner_user_id IS NULL 的行;同 label 的 dev 用户已存在时复用
 * (上一次跑到一半中断的情形),不重复建。
 */
export function migrateKeysToDevUsers(db: DB, nowSec: number): number {
  const orphans = db
    .prepare(
      "SELECT id, label FROM api_keys WHERE owner_user_id IS NULL ORDER BY id",
    )
    .all() as { id: number; label: string }[];
  if (orphans.length === 0) return 0;

  const setOwner = db.prepare(
    "UPDATE api_keys SET owner_user_id = ? WHERE id = ?",
  );

  let n = 0;
  for (const k of orphans) {
    setOwner.run(ensureDevUser(db, k.label, nowSec).id, k.id);
    n++;
  }
  return n;
}

/**
 * 迁移是否跑干净了。**断言留在运行时而不只在测试里** —— 迁移没跑完的后果
 * (owner 为空的 key 在 self 路由里谁都查不到、在 admin 列表里没有归属)
 * 是静默的,必须当场可见。
 */
export function countOwnerlessKeys(db: DB): number {
  return (
    db
      .prepare("SELECT COUNT(*) AS n FROM api_keys WHERE owner_user_id IS NULL")
      .get() as { n: number }
  ).n;
}
