// /status 的时长读法 —— 心跳表、连续性区与上游健康度共用一把尺:
// 不到一分钟写秒,不到一小时写分,不到一天写小时(一位小数),再往上写天。
export function durText(sec: number | null | undefined): string {
  if (sec == null) return "—";
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m`;
  if (sec < 86_400) return `${(sec / 3600).toFixed(1).replace(/\.0$/, "")}h`;
  return `${(sec / 86_400).toFixed(1).replace(/\.0$/, "")}d`;
}

/**
 * 上游延迟的读法:与 durText 同一把尺,只是一小时以内把秒补上。延迟的红线是 2 分钟,
 * 2 分 44 秒按 durText 写成「2m」,就和红线本身一个数,读者看不出它为什么标红。
 */
export function lagText(sec: number | null | undefined): string {
  if (sec == null) return "—";
  if (sec < 60) return `${Math.round(sec * 10) / 10}s`;
  if (sec < 3600) {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return s === 0 ? `${m}m` : `${m}m ${s}s`;
  }
  return durText(sec);
}
