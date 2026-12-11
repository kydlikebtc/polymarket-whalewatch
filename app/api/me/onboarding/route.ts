import { z } from "zod";
import { readSessionCookie } from "../../../../lib/actor";
import { openDb } from "../../../../lib/db";
import {
  ONBOARDING_EVENTS,
  onboardingState,
  recordOnboarding,
} from "../../../../lib/onboarding";
import { verifySession } from "../../../../lib/sessions";

// 首页的三步引导卡(下一轮脑暴 W17,lib/onboarding.ts)。
//   GET                         → 没登录:{loggedIn:false};登录了:规则条数、接通了哪些推送、第二三步做完没有
//   POST {event:"shown"|"watch"|"dismiss"} → 登录了才记(只记第一次);没登录答 204,什么都不记

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({ event: z.enum(ONBOARDING_EVENTS) });
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

export async function GET(req: Request) {
  const db = openDb(process.env.DASH_DB || "data.sqlite");
  try {
    const user = verifySession(
      db,
      readSessionCookie(req),
      Math.floor(Date.now() / 1000),
    );
    if (!user) return json({ loggedIn: false });
    return json({ loggedIn: true, ...onboardingState(db, user.id) });
  } finally {
    db.close();
  }
}

export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  if (
    req.headers.get("sec-fetch-site") === "cross-site" ||
    (origin && origin !== new URL(process.env.PUBLIC_URL || req.url).origin)
  ) {
    return json({ error: "来源不合法" }, 403);
  }
  if (!req.headers.get("content-type")?.includes("application/json")) {
    return json({ error: "需要 JSON 请求" }, 415);
  }
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "请求格式不对" }, 400);
  const db = openDb(process.env.DASH_DB || "data.sqlite");
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const user = verifySession(db, readSessionCookie(req), nowSec);
    if (!user) return new Response(null, { status: 204 });
    recordOnboarding(db, user.id, parsed.data.event, nowSec);
    return new Response(null, { status: 204 });
  } finally {
    db.close();
  }
}
