import type { Variant } from "./types";

/**
 * 冻结码格式:stopNN_(keep|cancel),NN = 止损价 × 100;自带执行延迟的对照组再加 _dMS
 * (毫秒,Y3:stop10_keep_d100)。
 */
export const VARIANT_CODE_RE = /^stop(\d{2})_(keep|cancel)(?:_d(\d{1,4}))?$/;

/**
 * 变体注册表。第一阶段只跑用户原策略;第二阶段按设计 §3 扩到 8 个
 * (stop05/10/15/20 × keep/cancel),加行即可,引擎与表结构不用动。
 */
export const VARIANTS: readonly Variant[] = Object.freeze([
  { code: "stop10_keep", stopPrice: 0.1, policy: "keep", primary: true },
  // 2026-12-18 起上游加密盘吃单延迟从 250 降到 100 毫秒(Y3):同一策略按 100 毫秒执行,并排看差多少。
  // 对照组不进公开读数(primary: false),主组和设置里的 250 毫秒都不动。
  {
    code: "stop10_keep_d100",
    stopPrice: 0.1,
    policy: "keep",
    primary: false,
    execDelayMs: 100,
  },
]);

/** 这个变体实际用的执行延迟:自带的优先,否则用设置里的。 */
export const variantExecDelayMs = (v: Variant, settingsMs: number): number =>
  v.execDelayMs ?? settingsMs;

export function variantByCode(code: string): Variant | null {
  return VARIANTS.find((v) => v.code === code) ?? null;
}

/** 引擎永远跑全部变体;这个开关只给展示层用。 */
export function enabledVariants(includeControl: boolean): Variant[] {
  return VARIANTS.filter((v) => includeControl || v.primary);
}
