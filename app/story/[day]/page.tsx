import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { openDb } from "../../../lib/db";
import { LANG_HEADER } from "../../../lib/i18n/paths";
import { siteBase } from "../../../lib/seo";
import {
  getStory,
  parseStoryDay,
  storyImageUrl,
  type Story,
} from "../../../lib/story";
import { storyBet, storyHeadline, storyResult } from "../../../lib/storyText";
import { langMetadata } from "../../langMeta";
import { StoryView } from "../StoryView";

// 一天的鲸鱼故事（下一轮优化 R17）。没公开的要带 ?key=<预览码>，否则 404；预览不让搜索引擎收。
// 服务端读本地库，零上游；分享图是 /api/og/story。
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ day: string }>;
  searchParams: Promise<{ key?: string | string[] }>;
}

async function load({ params, searchParams }: Props): Promise<Story | null> {
  const day = parseStoryDay((await params).day);
  if (!day) return null;
  const { key } = await searchParams;
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    return getStory(
      db,
      day,
      typeof key === "string" ? key : null,
      Math.floor(Date.now() / 1000),
    );
  } finally {
    db.close();
  }
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const story = await load(props);
  if (!story) return { robots: { index: false, follow: false } };
  const lang =
    (await headers()).get(LANG_HEADER) === "en"
      ? ("en" as const)
      : ("zh" as const);
  const b = story.body;
  const draft = story.status !== "published";
  const image = storyImageUrl(
    siteBase(),
    story.day,
    lang,
    draft ? story.previewKey : null,
  );
  return langMetadata({
    title: storyHeadline(b, lang),
    description: `${b.title} · ${storyBet(b, lang)}. ${storyResult(b, story.outcome, lang)}.`,
    alternates: { canonical: `/story/${story.day}` },
    ...(draft ? { robots: { index: false, follow: false } } : {}),
    openGraph: { images: [{ url: image, width: 1200, height: 675 }] },
    twitter: { card: "summary_large_image", images: [image] },
  });
}

export default async function Page(props: Props) {
  const story = await load(props);
  if (!story) notFound();
  return <StoryView story={story} draft={story.status !== "published"} />;
}
