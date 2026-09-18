import type { Actor } from "./apiGuard";
import type { DB } from "./db";
import type { Plan } from "./users";

// 档位权益配置表(2026-09-17,docs/plans/2026-09-17-monetization-design.md §5.4)。
//
// 三档 plan 枚举不动,档位之间的**全部差异**收在这张表里:key 数、端点数、
// 策略中心的仓位历史深度、昂贵路由的预算倍率。走 config 表而不是常量,
// 理由与 cardSettings 相同 —— 调一次配额要重新部署的旋钮等于没有旋钮。
//
// 出厂值与 2026-09-15 落地的常量**逐项相等**(free 不发 key、paid 5 把、
// 端点 5),所以本表上线当天没有任何用户会看到变化。
//
// 与 cardSettings 同一姿态:逐字段校验、夹取区间、坏值回默认、写入记
// config_history。默认值是**最小权限**:anon 与 free 拿不到任何付费权益,
// 配置写坏时倒向「少给」而不是「多给」。

export type ViewerTier = "anon" | Plan;
export const VIEWER_TIERS: readonly ViewerTier[] = [
  "anon",
  "free",
  "paid",
  "dev",
];

export interface Entitlement {
  /** 可同时持有的有效 key 数。0 = 本档不发 key。 */
  keyLimit: number;
  /** webhook 端点数。 */
  webhookLimit: number;
  /** 策略中心仓位历史深度(天)。null = 全量;0 = 数组为空(匿名)。 */
  historyDays: number | null;
  /** 昂贵路由的按身份预算倍率,乘在 perIp 上;global 层不受它影响。 */
  budgetMultiplier: number;
}

export type PlanEntitlements = Record<ViewerTier, Entitlement>;

export const DEFAULT_ENTITLEMENTS: PlanEntitlements = {
  anon: { keyLimit: 0, webhookLimit: 0, historyDays: 0, budgetMultiplier: 0.5 },
  free: { keyLimit: 0, webhookLimit: 0, historyDays: 30, budgetMultiplier: 1 },
  paid: {
    keyLimit: 5,
    webhookLimit: 5,
    historyDays: null,
    budgetMultiplier: 2,
  },
  dev: {
    keyLimit: 5,
    webhookLimit: 5,
    historyDays: null,
    budgetMultiplier: 2,
  },
};

const CONFIG_KEY = "plan_entitlements";

// 夹取区间。运营手抖不该让一个档位拿到无限 key,也不该让预算倍率归零把
// 整条路由锁死。
const BOUNDS = {
  keyLimit: [0, 50],
  webhookLimit: [0, 50],
  historyDays: [0, 3650],
  budgetMultiplier: [0.1, 10],
} as const;

const clampInt = (v: number, [lo, hi]: readonly [number, number]) =>
  Math.max(lo, Math.min(hi, Math.floor(v)));
const clampNum = (v: number, [lo, hi]: readonly [number, number]) =>
  Math.max(lo, Math.min(hi, v));
const isNum = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

function normalizeOne(base: Entitlement, raw: unknown): Entitlement {
  const out = { ...base };
  if (typeof raw !== "object" || raw === null) return out;
  const r = raw as Record<string, unknown>;
  if (isNum(r.keyLimit)) out.keyLimit = clampInt(r.keyLimit, BOUNDS.keyLimit);
  if (isNum(r.webhookLimit)) {
    out.webhookLimit = clampInt(r.webhookLimit, BOUNDS.webhookLimit);
  }
  if (r.historyDays === null) out.historyDays = null;
  else if (isNum(r.historyDays)) {
    out.historyDays = clampInt(r.historyDays, BOUNDS.historyDays);
  }
  if (isNum(r.budgetMultiplier)) {
    out.budgetMultiplier = clampNum(
      r.budgetMultiplier,
      BOUNDS.budgetMultiplier,
    );
  }
  return out;
}

/** 任意输入 → 四档齐全、每个字段都在区间内的一份配置。 */
export function normalizeEntitlements(raw: unknown): PlanEntitlements {
  const r =
    typeof raw === "object" && raw !== null
      ? (raw as Record<string, unknown>)
      : {};
  const out = {} as PlanEntitlements;
  for (const tier of VIEWER_TIERS) {
    out[tier] = normalizeOne(DEFAULT_ENTITLEMENTS[tier], r[tier]);
  }
  return out;
}

export function getEntitlements(db: DB): PlanEntitlements {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(CONFIG_KEY) as { value: string | null } | undefined;
  if (!row?.value) return normalizeEntitlements({});
  try {
    return normalizeEntitlements(JSON.parse(row.value));
  } catch {
    console.warn(
      `[planEntitlements] corrupt JSON for '${CONFIG_KEY}', using defaults`,
    );
    return normalizeEntitlements({});
  }
}

/** 写配置。值未变不记审计(运营页整体提交,不去重会刷出一串假变更)。 */
export function setEntitlements(
  db: DB,
  next: unknown,
  nowSec: number = Math.floor(Date.now() / 1000),
): PlanEntitlements {
  // 合并到现值上再归一:运营页可能只提交改动的那一档。
  const cur = getEntitlements(db);
  const merged = normalizeEntitlements(
    typeof next === "object" && next !== null
      ? mergeTiers(cur, next as Record<string, unknown>)
      : cur,
  );
  const value = JSON.stringify(merged);
  const prev = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(CONFIG_KEY) as { value: string | null } | undefined;
  if (prev?.value !== value) {
    db.prepare(
      "INSERT INTO config_history (key, value, changed_at) VALUES (?, ?, ?)",
    ).run(CONFIG_KEY, value, nowSec);
    console.log(`[planEntitlements] updated: ${value}`);
  }
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    CONFIG_KEY,
    value,
  );
  return merged;
}

/** 逐档浅合并:提交的档只覆盖它带的字段,其余字段保留现值。 */
function mergeTiers(
  cur: PlanEntitlements,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const tier of VIEWER_TIERS) {
    const p = patch[tier];
    out[tier] =
      typeof p === "object" && p !== null
        ? { ...cur[tier], ...(p as Record<string, unknown>) }
        : cur[tier];
  }
  return out;
}

/**
 * **唯一读取入口**。所有按档位分级的地方(自助配额、限流主体、策略中心
 * 投影)都必须过它 —— 与 clampKindsForPlan 同一纪律:分散读取只要漏一处,
 * 整道闸就等于没有。
 */
export function entitlementFor(db: DB, tier: ViewerTier): Entitlement {
  return getEntitlements(db)[tier];
}

/**
 * 把身份解析结果映射成 viewer 档。admin 不是档位,单独返回。
 *
 * ⚠️ 不看到期:`actor.kind === "user"` 时这里直接返回 `actor.plan`,不核对
 * `planUntil`——它是 Actor → tier 的第二条路径,与 effectiveTierFor 各自
 * 独立、互不调用。今天全仓唯一的生产调用点(app/api/follow/route.ts)只在
 * actor 不是 "user" 的分支(匿名或 admin)用它,所以现在没有实际问题;但
 * 一旦有代码在 `actor.kind === "user"` 时也拿这个函数的返回值当"这个用户
 * 现在算哪一档",就会原样复活 2026-09-17 最终评审 F1 刚刚堵上的那个洞——
 * 到期扫描一旦没跑起来,会把已到期的 paid/dev 继续当真的 paid/dev。
 * **判断一个用户的有效档位,请用 effectiveTierFor(user, nowSec),不是
 * 这个函数。**
 */
export function viewerTier(actor: Actor | null): ViewerTier | "admin" {
  if (!actor) return "anon";
  return actor.kind === "admin" ? "admin" : actor.plan;
}

/**
 * 到期感知的有效档位(2026-09-17 最终评审 F1)。
 *
 * **本文件之外任何地方要判断"这个用户现在算哪一档",都必须过这个函数**,
 * 不再各自拼 `plan !== 'free' && planUntil > now` 这类判断 —— 全仓审计发现
 * 这条规则此前有六种写法,其中五处（/api/me/keys、/api/me/webhooks、
 * actorGuard.subjectFor、/api/follow、/me 页头）直接把 `plan` 列的原始值
 * 喂给 entitlementFor,完全不看 planUntil。
 *
 * 到期扫描(expirePlans)本该把过期行写回 free,但它挂在引擎清理槽里、异常
 * 被 `console.error` 吞掉;若扫描连续失败,或某个部署只跑 web 不跑引擎,
 * `plan` 列本身会撒谎(仍显示 paid/dev)。这个函数是所有读取点共同的第二道
 * 防线 —— fail closed:已到期的非 free 档一律按 free 处理,而不是照着库里
 * 过期的旧值放行。边界与 expirePlans 的 SQL(`plan_until <= ?`)、
 * isDeliverable 的判据保持一致:`planUntil` 恰等于 nowSec 也算已过期。
 *
 * 入参类型限定 plan: Plan(不含 "anon")—— 本函数只回答"一个已登录用户
 * 现在算不算数",匿名访客的 "anon" 档不经过这里,它在 viewerTier 里直接
 * 由 actor === null 决定。返回类型是 ViewerTier(Plan 的超集)只是为了能
 * 直接喂给 entitlementFor(db, tier: ViewerTier),不代表本函数会产出 "anon"。
 */
export function effectiveTierFor(
  user: { plan: Plan; planUntil: number | null },
  nowSec: number,
): ViewerTier {
  if (
    user.plan !== "free" &&
    user.planUntil != null &&
    user.planUntil <= nowSec
  ) {
    return "free";
  }
  return user.plan;
}

export type QuotaVerdict =
  { ok: true } | { ok: false; status: 403 | 409; error: string };

/**
 * 自助配额判定:limit=0 是「本档不提供」(403),达到上限是「先删不用的」(409)。
 * 两个 self 路由共用,文案由调用方给 —— key 论把、端点论个,不在这里硬编码。
 */
export function quotaVerdict(
  limit: number,
  current: number,
  copy: { none: string; full: (limit: number) => string },
): QuotaVerdict {
  if (limit <= 0) return { ok: false, status: 403, error: copy.none };
  if (current >= limit) {
    return { ok: false, status: 409, error: copy.full(limit) };
  }
  return { ok: true };
}
