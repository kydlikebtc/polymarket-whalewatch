// 影子档（拆单聚合 P23）：参数里有 `shadow: true` 的策略档只做纸面记录。照常开纸面仓、结算、
// 算纸面战绩，但不推送、不进 /record、不进 /follow 的公开读数、不进周报和参数指纹。
//
// 判据只有一条：params_json 解析出来 `shadow === true`。坏 JSON、缺这个键、写成 1 或 "true"
// 都不算影子档，和 parseStrategy 对 reverse 的严格判法同一个纪律：只有明确写成 true 才生效。
//
// 推送的闸有两道：管理接口拒绝给影子档打开推送（答 400）；每个推送和公开信号的出口在发之前
// 再判一次（SQL 用 pushableSql，按 id 查的用 isShadowParams）。第二道是为了手工把
// push_enabled 改成 1 的库：开关是 1，影子档也一条不发。

/** params_json 是不是影子档。 */
export function isShadowParams(paramsJson: string | null | undefined): boolean {
  if (!paramsJson) return false;
  try {
    const p: unknown = JSON.parse(paramsJson);
    return (
      p != null &&
      typeof p === "object" &&
      (p as Record<string, unknown>).shadow === true
    );
  } catch {
    return false;
  }
}

/**
 * SQL 片段：`alias` 这一行 follow_strategies 是影子档时为 1，否则为 0（不会是 NULL）。
 * 先 json_valid 再 json_type：坏 JSON 交给 json_type 会报错；CASE 保证先判 json_valid。
 * json_type 对 JSON 的 true 给 'true'，对 1 给 'integer'，和 isShadowParams 一致。
 */
export function shadowSql(alias: string): string {
  return `(CASE WHEN json_valid(${alias}.params_json) THEN (CASE json_type(${alias}.params_json, '$.shadow') WHEN 'true' THEN 1 ELSE 0 END) ELSE 0 END)`;
}

/** SQL 片段：`alias` 这一档能对外推送（push_enabled 是 1，而且不是影子档）。 */
export function pushableSql(alias: string): string {
  return `(${alias}.push_enabled = 1 AND ${shadowSql(alias)} = 0)`;
}

/**
 * SQL 片段：`alias` 这一档的结算消息还能发。推送中的，加上自动退役的（R7，lib/strategyRetire.ts）：
 * 退役之前发出去的信号要认账。运营者手工关掉的不算，和以前一样连结算也不发。
 */
export function settleableSql(alias: string): string {
  return `((${alias}.push_enabled = 1 OR ${alias}.retired_at IS NOT NULL) AND ${shadowSql(alias)} = 0)`;
}

/** 排进队以后、真发之前再判一次：这一档现在还能不能发这个事件。 */
export function maySendStrategyEvent(
  st:
    | {
        push_enabled: number;
        params_json: string | null;
        retired_at: number | null;
      }
    | undefined,
  event: "entry" | "settle" | null | undefined,
): boolean {
  if (!st || isShadowParams(st.params_json)) return false;
  if (st.push_enabled === 1) return true;
  return event === "settle" && st.retired_at != null;
}
