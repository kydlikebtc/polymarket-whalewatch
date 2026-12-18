import {
  getApiBusinessOpen,
  getApiFreeKeysOpen,
  getApiPlans,
} from "./apiPlanStore";
import {
  API_PLAN_IDS,
  type ApiPlan,
  type ApiPlanId,
  type ApiPlans,
} from "./apiPlans";
import { getBillingProviderStatus, listBillingProducts } from "./billing";
import type { DB } from "./db";

// /developers/pricing 的读数(Y30,T23):五个套餐此刻的值,和每个套餐的按钮该是什么。
//
// 按钮规则(docs/plans/2026-12-17-y-series-phase3.md「T23 API 介绍页」):
//   - Enterprise 永远是「联系我们」;
//   - Free 是「领免费 key」,跟着开关 api_free_keys_open,关着时不给按钮;
//   - 其他:套餐有价格、对应的 API 商品存在且上架、有能用的付款方式,并且(不是 Business,或者
//     api_business_open 开着)才给购买按钮。Business 关着时是「联系我们」(条款闸);别的缺商品时
//     写「暂未开售」。
// 服务端在下单时还会再拦一次 Business(lib/billing.ts createBillingOrder),页面藏按钮只是体验。

export type PricingAction =
  | {
      kind: "buy";
      productId: string;
      amountMinor: number;
      currency: string;
      currencyDecimals: number;
      durationDays: number;
      providers: ("manual" | "stripe")[];
    }
  | { kind: "free" }
  | { kind: "contact" }
  | { kind: "none" };

export interface PricingRow {
  id: ApiPlanId;
  plan: ApiPlan;
  action: PricingAction;
}

export interface DeveloperPricing {
  plans: ApiPlans;
  rows: PricingRow[];
  businessOpen: boolean;
  freeKeysOpen: boolean;
}

export function readDeveloperPricing(
  db: DB,
  env: NodeJS.ProcessEnv = process.env,
): DeveloperPricing {
  const plans = getApiPlans(db);
  const businessOpen = getApiBusinessOpen(db);
  const freeKeysOpen = getApiFreeKeysOpen(db);
  const status = getBillingProviderStatus(env);
  const products = listBillingProducts(db).filter(
    (p) => p.active && p.kind === "api" && p.apiPlan != null,
  );
  const rows = API_PLAN_IDS.map((id): PricingRow => {
    const plan = plans[id];
    if (id === "enterprise") return { id, plan, action: { kind: "contact" } };
    if (id === "free") {
      return {
        id,
        plan,
        action: freeKeysOpen ? { kind: "free" } : { kind: "none" },
      };
    }
    if (id === "business" && !businessOpen) {
      return { id, plan, action: { kind: "contact" } };
    }
    // 同一个套餐上架了几个商品(月付、年付)时取最便宜的那个月数最短的:页面上只放一个按钮。
    const p = products
      .filter((x) => x.apiPlan === id)
      .sort(
        (a, b) =>
          a.durationDays - b.durationDays || a.amountMinor - b.amountMinor,
      )[0];
    const providers: ("manual" | "stripe")[] = [];
    if (p?.manualEnabled && status.manual.enabled) providers.push("manual");
    if (p?.stripePriceId && status.stripe.enabled) providers.push("stripe");
    if (!p || plan.listPriceUsd == null || providers.length === 0) {
      return { id, plan, action: { kind: "none" } };
    }
    return {
      id,
      plan,
      action: {
        kind: "buy",
        productId: p.id,
        amountMinor: p.amountMinor,
        currency: p.currency,
        currencyDecimals: p.currencyDecimals,
        durationDays: p.durationDays,
        providers,
      },
    };
  });
  return { plans, rows, businessOpen, freeKeysOpen };
}
