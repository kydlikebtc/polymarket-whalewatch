import type { Variant } from "./types";

/** 冻结码格式:stopNN_(keep|cancel),NN = 止损价 × 100。 */
export const VARIANT_CODE_RE = /^stop(\d{2})_(keep|cancel)$/;

/**
 * 变体注册表。第一阶段只跑用户原策略;第二阶段按设计 §3 扩到 8 个
 * (stop05/10/15/20 × keep/cancel),加行即可,引擎与表结构不用动。
 */
export const VARIANTS: readonly Variant[] = Object.freeze([
  { code: "stop10_keep", stopPrice: 0.1, policy: "keep", primary: true },
]);

export function variantByCode(code: string): Variant | null {
  return VARIANTS.find((v) => v.code === code) ?? null;
}

/** 引擎永远跑全部变体;这个开关只给展示层用。 */
export function enabledVariants(includeControl: boolean): Variant[] {
  return VARIANTS.filter((v) => includeControl || v.primary);
}
