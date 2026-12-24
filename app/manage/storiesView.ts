import type { StoryAdminReport } from "../api/admin/stories/route";

// 「鲸鱼故事」卡片的文字。

export const STORY_STATUS_LABEL = {
  draft: "等你过目",
  published: "已公开",
  skipped: "不发",
} as const;

/** 最近一次挑得怎么样。 */
export function pickLine(
  r: Pick<StoryAdminReport, "daily" | "pick" | "stories">,
): string {
  if (!r.daily) return "每天挑故事停着。";
  if (!r.pick) return "还没挑过，下一次在上午 9 点（新加坡）以后。";
  const at = new Date((r.pick.at + 8 * 3_600) * 1000)
    .toISOString()
    .slice(5, 16)
    .replace("T", " ");
  return `最近一次：${at}（新加坡），${r.pick.note}。`;
}
