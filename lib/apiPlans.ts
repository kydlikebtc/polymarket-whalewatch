import type { DataPlan } from "./dataApiRules";

// API 套餐(Y30,T21;docs/plans/2026-12-17-y-series-specs.md 阶段 3 + 同日 phase3 细化)。
//
// 把 API 从个人会员里拆出来:每把 key 可以属于一个套餐,套餐决定限速、历史深度、能用哪些
// 能力、能否商用。纯数据和纯函数,不读库 —— 介绍页、定价表、/me 用量面板和服务端读同一份。
//
// 套餐为空的 key 是「老 key」:走今天的每一条路径,一个字节都不变(细化稿的贯穿规则)。
// 只有阶段 3 的新能力(钱包情报、合作方链接)才把老 key 按主人的会员档折算成套餐来判:
// paid 当 Hobby,dev 当 Pro(legacyPlanFor)。
//
// 默认值照开发文档那张表。运营者在管理页改的只是字段值(config api_plans,只存改过的
// 字段),读的时候和默认值合并,坏值回落默认 —— 与 lib/planEntitlements.ts 同一个写法。

export const API_PLAN_IDS = [
  "free",
  "hobby",
  "pro",
  "business",
  "enterprise",
] as const;
export type ApiPlanId = (typeof API_PLAN_IDS)[number];

export function isApiPlanId(v: unknown): v is ApiPlanId {
  return (
    typeof v === "string" && (API_PLAN_IDS as readonly string[]).includes(v)
  );
}

export interface ApiPlan {
  /** 所有带 key 的接口共用的每分钟次数。 */
  ratePerMin: number;
  /** 数据接口的历史深度,复用 lib/dataApiRules 的三档深度。 */
  dataDepth: DataPlan;
  /** 信号实时还是按延迟档给(now − 30 分钟)。 */
  realtimeSignals: boolean;
  /** 实时流(§24)。 */
  stream: boolean;
  /** 实时流每把 key 同时几条连接。 */
  streamConnections: number;
  /** Webhook 推送(§10)。 */
  webhook: boolean;
  /** 钱包情报接口(T24)。 */
  walletIntel: boolean;
  /** 允许商用。 */
  commercial: boolean;
  /** 要求署名。 */
  attribution: boolean;
  /** 显示用的月费(美元);null = 面议。真正的售价是账单里的商品。 */
  listPriceUsd: number | null;
  /** 价位后面要不要写「起」(Business 是「$299 起」)。 */
  priceFrom: boolean;
}

export type ApiPlans = Record<ApiPlanId, ApiPlan>;

export const DEFAULT_API_PLANS: ApiPlans = {
  free: {
    ratePerMin: 30,
    dataDepth: "free",
    realtimeSignals: false,
    stream: false,
    streamConnections: 0,
    webhook: false,
    walletIntel: false,
    commercial: false,
    attribution: true,
    listPriceUsd: 0,
    priceFrom: false,
  },
  hobby: {
    ratePerMin: 120,
    dataDepth: "paid",
    realtimeSignals: true,
    stream: false,
    streamConnections: 0,
    webhook: false,
    walletIntel: false,
    commercial: false,
    attribution: true,
    listPriceUsd: 29,
    priceFrom: false,
  },
  pro: {
    ratePerMin: 300,
    dataDepth: "dev",
    realtimeSignals: true,
    stream: true,
    streamConnections: 2,
    webhook: true,
    walletIntel: true,
    commercial: false,
    attribution: true,
    listPriceUsd: 99,
    priceFrom: false,
  },
  business: {
    ratePerMin: 1200,
    dataDepth: "dev",
    realtimeSignals: true,
    stream: true,
    streamConnections: 5,
    webhook: true,
    walletIntel: true,
    commercial: true,
    attribution: false,
    listPriceUsd: 299,
    priceFrom: true,
  },
  enterprise: {
    ratePerMin: 6000,
    dataDepth: "dev",
    realtimeSignals: true,
    stream: true,
    streamConnections: 10,
    webhook: true,
    walletIntel: true,
    commercial: true,
    attribution: false,
    listPriceUsd: null,
    priceFrom: false,
  },
};

/** 夹取区间:手抖不该让一个套餐拿到无限次数,也不该把限速归零锁死整把 key。 */
const BOUNDS = {
  ratePerMin: [1, 100_000],
  streamConnections: [0, 50],
  listPriceUsd: [0, 1_000_000],
} as const;

const DEPTHS: readonly DataPlan[] = ["free", "paid", "dev"];

function clampInt(v: unknown, [lo, hi]: readonly [number, number]) {
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  return Math.min(hi, Math.max(lo, Math.round(v)));
}

function normalizeOne(base: ApiPlan, raw: unknown): ApiPlan {
  if (typeof raw !== "object" || raw === null) return { ...base };
  const r = raw as Record<string, unknown>;
  const bool = (k: keyof ApiPlan) =>
    typeof r[k] === "boolean" ? (r[k] as boolean) : (base[k] as boolean);
  const price =
    r.listPriceUsd === null
      ? null
      : (clampInt(r.listPriceUsd, BOUNDS.listPriceUsd) ?? base.listPriceUsd);
  return {
    ratePerMin: clampInt(r.ratePerMin, BOUNDS.ratePerMin) ?? base.ratePerMin,
    dataDepth: DEPTHS.includes(r.dataDepth as DataPlan)
      ? (r.dataDepth as DataPlan)
      : base.dataDepth,
    realtimeSignals: bool("realtimeSignals"),
    stream: bool("stream"),
    streamConnections:
      clampInt(r.streamConnections, BOUNDS.streamConnections) ??
      base.streamConnections,
    webhook: bool("webhook"),
    walletIntel: bool("walletIntel"),
    commercial: bool("commercial"),
    attribution: bool("attribution"),
    listPriceUsd: price,
    priceFrom: bool("priceFrom"),
  };
}

/** 配置里存的(只含改过的字段)→ 完整的五个套餐。坏值、未知套餐一律忽略。 */
export function normalizeApiPlans(raw: unknown): ApiPlans {
  const r =
    typeof raw === "object" && raw !== null
      ? (raw as Record<string, unknown>)
      : {};
  const out = {} as ApiPlans;
  for (const id of API_PLAN_IDS)
    out[id] = normalizeOne(DEFAULT_API_PLANS[id], r[id]);
  return out;
}

/** 老 key 按主人的会员档折算成套餐 —— 只给阶段 3 的新能力用,旧接口不看它。 */
export function legacyPlanFor(memberPlan: string | null): ApiPlanId | null {
  if (memberPlan === "dev") return "pro";
  if (memberPlan === "paid") return "hobby";
  return null;
}

/** 套餐的显示名(中文是字典键,英文在 lib/i18n/dict 里)。 */
export const API_PLAN_LABEL: Record<ApiPlanId, string> = {
  free: "Free",
  hobby: "Hobby",
  pro: "Pro",
  business: "Business",
  enterprise: "Enterprise",
};

/** 要某个能力时,最低要哪个套餐(403 正文里写)。 */
export function lowestPlanWith(
  plans: ApiPlans,
  has: (p: ApiPlan) => boolean,
): ApiPlanId | null {
  return API_PLAN_IDS.find((id) => has(plans[id])) ?? null;
}
