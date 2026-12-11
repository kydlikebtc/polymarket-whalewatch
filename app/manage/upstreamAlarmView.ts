import type { ActiveAlarm } from "../../lib/upstreamAlarm";
import { lastedText } from "../../lib/upstreamAlarm";

// 上游调用卡上的「出事」行(下一轮脑暴 W9,2026-12-11)。纯函数,有测试;HealthSection 只负责摆。
//
// 一个出事的调用点一行:`标签 · 4xx 占 P%(N/M) · 最近答 410 · 已 2 小时 10 分 · 已通知`。
// 这一窗口里它没有请求(调用方退避了)写「近 1 小时没有请求」—— 状态没清,不能读成恢复。
// 没有运维出口时写「未通知(没配运维出口)」,运营者知道 Telegram 那边什么也没收到。

export function upstreamAlarmLine(a: ActiveAlarm, nowSec: number): string {
  const parts = [a.label];
  const w = a.window;
  if (w && w.calls > 0) {
    parts.push(
      `4xx 占 ${Math.round((w.clientErrors / w.calls) * 100)}%(${w.clientErrors}/${w.calls})`,
    );
    if (w.lastClientStatus != null) parts.push(`最近答 ${w.lastClientStatus}`);
  } else {
    parts.push("近 1 小时没有请求");
  }
  parts.push(`已 ${lastedText(nowSec - a.since)}`);
  parts.push(a.notifiedAt != null ? "已通知" : "未通知(没配运维出口)");
  return parts.join(" · ");
}

export function upstreamAlarmLines(
  alarms: readonly ActiveAlarm[] | null | undefined,
  nowSec: number,
): string[] {
  return (alarms ?? []).map((a) => upstreamAlarmLine(a, nowSec));
}
