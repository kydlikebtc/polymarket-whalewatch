import { z } from "zod";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import { siteBase } from "../../../../lib/seo";
import {
  listStories,
  setStoryDaily,
  setStoryStatus,
  storyDailyOn,
  storyImageUrl,
  storyPickState,
  storyUrl,
  type Story,
} from "../../../../lib/story";
import {
  storyHeadline,
  storyPost,
  storyResult,
  type StoryLang,
} from "../../../../lib/storyText";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 每日鲸鱼故事(下一轮优化 R17,ADMIN_TOKEN 后,非公开 API),管理页「对外产出 → 鲸鱼故事」:
//   GET   最近 30 天挑出来的故事、文案和图的地址,今天挑到了没有
//   POST  {day, status}:公开(published)、不发(skipped)、撤回成草稿(draft);{daily}:每天挑不挑
// 零上游。公开只是让 /story/<日期> 打得开,往外发帖永远由运营者自己发。

const LIMITS = { perIp: 60, global: 120 };

const Body = z.union([
  z.object({
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    status: z.enum(["draft", "published", "skipped"]),
  }),
  z.object({ daily: z.boolean() }),
]);

type Db = ReturnType<typeof openDb>;

function view(s: Story, base: string) {
  const key = s.status === "published" ? null : s.previewKey;
  const side = (lang: StoryLang) => ({
    page: storyUrl(base, s.day, lang, key),
    // 图走相对地址:管理页在哪个域名上打开都看得到。
    image: storyImageUrl("", s.day, lang, key),
    post: storyPost(
      s.body,
      s.outcome,
      lang,
      storyUrl(base, s.day, lang),
      s.body,
    ),
  });
  return {
    day: s.day,
    status: s.status,
    headline: storyHeadline(s.body, "zh"),
    result: storyResult(s.body, s.outcome, "zh"),
    title: s.body.title,
    wallet: s.body.wallet,
    zh: side("zh"),
    en: side("en"),
  };
}

export type StoryAdminView = ReturnType<typeof view>;

function report(db: Db) {
  const nowSec = Math.floor(Date.now() / 1000);
  const base = siteBase();
  return {
    daily: storyDailyOn(db),
    pick: storyPickState(db),
    stories: listStories(db, nowSec).map((s) => view(s, base)),
  };
}

export type StoryAdminReport = ReturnType<typeof report>;

function denied(req: Request): Response | null {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  return guardExpensive(req, "admin-stories", LIMITS, {});
}

function withDb(run: (db: Db) => Response): Response {
  let db: Db | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    return run(db);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/stories] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}

export async function GET(req: Request) {
  return denied(req) ?? withDb((db) => Response.json(report(db)));
}

export async function POST(req: Request) {
  const no = denied(req);
  if (no) return no;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "要 {day, status} 或者 {daily}" },
      { status: 400 },
    );
  }
  const body = parsed.data;
  return withDb((db) => {
    if ("daily" in body) setStoryDaily(db, body.daily);
    else if (
      !setStoryStatus(db, body.day, body.status, Math.floor(Date.now() / 1000))
    )
      return Response.json({ error: "没有这一天的故事" }, { status: 404 });
    return Response.json(report(db));
  });
}
