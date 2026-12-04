// /manage 分区组件共用的小工具(客户端)。

export const authHeaders = (token: string): Record<string, string> =>
  token ? { "x-admin-token": token } : {};

// 事件类型 / key 范围的定义在 lib/keyScopes(零依赖,服务端与本页共用一份)。
// 此前这里手抄了一份,新增 `market` 时立刻分叉:API 认得它而发 key 的 UI 里没有,
// 范围存在却没人能授予。再导出是为了不改各组件的既有 import 路径。
// SUBSCRIBABLE 是 webhook 端点可勾选的类型:可推送的范围,加上不单开范围的合单事件(order)。
export {
  WEBHOOK_TYPE_SCOPES as SUBSCRIBABLE,
  ALL_SCOPES as KEY_SCOPES,
  scopeLabel,
} from "../../lib/keyScopes";

/**
 * 「推送中 N / M 档」的分子分母(拆单聚合 P23):影子档只做纸面记录、推送接口不接受放开,
 * 不算可推送的档,分子分母都不含它;库里就算被手工改成 push_enabled = 1 也不算推送中。
 */
export function pushTally(
  strategies: readonly { pushEnabled: boolean; shadow?: true }[],
): { pushed: number; total: number; shadow: number } {
  let pushed = 0;
  let total = 0;
  let shadow = 0;
  for (const s of strategies) {
    if (s.shadow) {
      shadow++;
      continue;
    }
    total++;
    if (s.pushEnabled) pushed++;
  }
  return { pushed, total, shadow };
}

export const cents = (p: number | null | undefined): string =>
  p == null ? "—" : `${(p * 100).toFixed(1).replace(/\.0$/, "")}¢`;

export const timeText = (sec: number | null | undefined): string =>
  sec == null
    ? "—"
    : new Date(sec * 1000).toLocaleString("zh-CN", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });

export const agoText = (sec: number | null | undefined): string => {
  if (sec == null) return "—";
  const d = Math.max(0, Math.floor(Date.now() / 1000) - sec);
  if (d < 60) return `${d} 秒前`;
  if (d < 3600) return `${Math.floor(d / 60)} 分钟前`;
  if (d < 86_400) return `${(d / 3600).toFixed(1).replace(/\.0$/, "")} 小时前`;
  return `${Math.floor(d / 86_400)} 天前`;
};
