import { PUSHABLE_TYPES } from "./keyScopes";

// 自助领取的 API key 能拿到哪些范围(2026-09-15)。
//
// **`market` 与 `wallet` 刻意不在自助范围内。** 它们是 KEY_SCOPES 里会按需打
// 上游的两项能力(市场深度卡及其子段、钱包盈亏拆解,都是调用方点名一个对象、
// 我们现查 Polymarket)—— 其余范围拉的都是本地已算好的信号,零上游。自助发放
// 它们等于把全站共用的那份上游调用预算敞开:一个付费用户领 5 把 key 各自狂查,
// 烧的是全站的配额。要给就由 admin 在 /manage 显式发一把带它们的 key。
// 自助全集取的是 PUSHABLE_TYPES,新加的非事件能力天然不在里面。
//
// 这条与 lib/freePlanKinds.clampKindsForPlan 是同一个模式:**唯一裁剪入口**,
// 所有自助签发路径都必须过它。分散校验只要漏一处,整道闸就等于没有。

/** 自助可授予的范围全集 = 可推送的事件类型（不含 market / wallet）。 */
export const SELF_SERVE_SCOPES: readonly string[] = PUSHABLE_TYPES;

/**
 * 把用户请求的范围裁剪到自助允许集。
 *
 * - `null` / 空数组 → 全部自助范围（与 api_keys.bus_types 的「NULL = 全部」
 *   语义一致，但这里的「全部」已经是**受限后**的全集，不含 market）。
 * - 越界项静默丢弃：页面上根本不提供 market 选项，能提交上来的只有伪造请求。
 * - 裁剪后为空 → 返回 null，交由调用方拒绝（一把什么都收不到的 key 没有意义）。
 */
export function clampSelfServeScopes(
  requested: string[] | null | undefined,
): string[] | null {
  if (!requested || requested.length === 0) return [...SELF_SERVE_SCOPES];
  const kept = requested.filter((s) => SELF_SERVE_SCOPES.includes(s));
  return kept.length > 0 ? kept : null;
}
