// /status 的时长读法 —— 心跳表、连续性区与上游健康度共用一把尺:
// 不到一分钟写秒,不到一小时写分,不到一天写小时(一位小数),再往上写天。
export function durText(sec: number | null | undefined): string {
  if (sec == null) return "—";
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m`;
  if (sec < 86_400) return `${(sec / 3600).toFixed(1).replace(/\.0$/, "")}h`;
  return `${(sec / 86_400).toFixed(1).replace(/\.0$/, "")}d`;
}
