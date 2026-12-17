import { readSessionCookie } from "../../../../lib/actor";
import { openDb } from "../../../../lib/db";
import {
  deleteSavedScreen,
  listSavedScreens,
  SavedScreenError,
  saveSavedScreen,
} from "../../../../lib/savedScreens";
import { SCREEN_LIMIT } from "../../../../lib/savedScreensRules";
import { verifySession } from "../../../../lib/sessions";

// 保存的机会榜筛选(Y23 / T14):GET 列出自己的,POST {action:"save", screen} 新建或改、
// {action:"delete", id} 删。登录、来源和 JSON 的检查和监控规则那条接口一样。

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

export async function GET(req: Request) {
  const db = openDb(process.env.DASH_DB || "data.sqlite");
  try {
    const user = verifySession(
      db,
      readSessionCookie(req),
      Math.floor(Date.now() / 1000),
    );
    if (!user)
      return Response.json(
        { error: "未登录" },
        { status: 401, headers: NO_STORE },
      );
    return Response.json(
      { screens: listSavedScreens(db, user.id), limit: SCREEN_LIMIT },
      { headers: NO_STORE },
    );
  } finally {
    db.close();
  }
}

export async function POST(req: Request) {
  const db = openDb(process.env.DASH_DB || "data.sqlite");
  try {
    const user = verifySession(
      db,
      readSessionCookie(req),
      Math.floor(Date.now() / 1000),
    );
    if (!user) return Response.json({ error: "未登录" }, { status: 401 });
    const origin = req.headers.get("origin");
    if (
      req.headers.get("sec-fetch-site") === "cross-site" ||
      (origin && origin !== new URL(process.env.PUBLIC_URL || req.url).origin)
    ) {
      return Response.json({ error: "来源不合法" }, { status: 403 });
    }
    if (!req.headers.get("content-type")?.includes("application/json")) {
      return Response.json({ error: "需要 JSON 请求" }, { status: 415 });
    }
    const body = (await req.json()) as {
      action?: unknown;
      screen?: unknown;
      id?: unknown;
    };
    if (body.action === "save") {
      return Response.json({
        screen: saveSavedScreen(db, user.id, body.screen),
      });
    }
    if (body.action !== "delete")
      return Response.json({ error: "未知操作" }, { status: 400 });
    if (!Number.isSafeInteger(body.id) || (body.id as number) < 1) {
      return Response.json({ error: "无效编号" }, { status: 400 });
    }
    return deleteSavedScreen(db, user.id, body.id as number)
      ? Response.json({ ok: true })
      : Response.json({ error: "这条筛选不存在" }, { status: 404 });
  } catch (error) {
    if (error instanceof SavedScreenError) {
      return Response.json(
        { error: error.message, code: error.code },
        { status: error.code === "limit" ? 409 : 404 },
      );
    }
    return Response.json(
      {
        error:
          error instanceof Error && error.name !== "ZodError"
            ? error.message
            : "请检查名称和预设",
      },
      { status: 400 },
    );
  } finally {
    db.close();
  }
}
