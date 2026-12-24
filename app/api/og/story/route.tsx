import { ImageResponse } from "next/og";
import { openDb } from "../../../../lib/db";
import { siteHost } from "../../../../lib/seo";
import { getStory, parseStoryDay, type Story } from "../../../../lib/story";
import {
  STORY_IMAGE_SIZE,
  StoryImage,
  storyFonts,
} from "../../../../lib/storyImage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 鲸鱼故事的分享图（下一轮优化 R17）：?day=<日期>&lang=zh|en。没公开的要带对预览码（key），否则 404。
// 只读本地库，排版在 lib/storyImage.tsx。

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const day = parseStoryDay(q.get("day") ?? "");
  const lang = q.get("lang") === "en" ? "en" : "zh";
  let story: Story | null = null;
  if (day) {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      story = getStory(db, day, q.get("key"), Math.floor(Date.now() / 1000));
    } finally {
      db.close();
    }
  }
  if (!story) return new Response("no such story", { status: 404 });
  const settled = ["won", "lost", "split"].includes(story.outcome.state);
  return new ImageResponse(
    <StoryImage story={story} lang={lang} host={siteHost()} />,
    {
      ...STORY_IMAGE_SIZE,
      fonts: storyFonts(),
      headers: {
        // 没公开的不进任何缓存；结算之前现价会变，之后不再变。
        "cache-control":
          story.status !== "published"
            ? "private, no-store"
            : settled
              ? "public, max-age=86400"
              : "public, max-age=600",
      },
    },
  );
}
