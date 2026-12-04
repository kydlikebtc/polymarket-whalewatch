import { openDb } from "../../../../lib/db";
import { readSessionCookie } from "../../../../lib/actor";
import { verifySession } from "../../../../lib/sessions";
import { listWatchRules, listNotifications, notificationLimits, notificationDeliveryStatus, NOTIFICATION_KINDS, saveWatchRule, markNotificationRead, removeWatchRule } from "../../../../lib/notifications";
import { pushableSql } from "../../../../lib/shadowStrategy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const db = openDb(process.env.DASH_DB || "data.sqlite");
  try {
    const user = verifySession(db, readSessionCookie(req), Math.floor(Date.now() / 1000));
    if (!user) return Response.json({ error: "未登录" }, { status: 401 });
    return Response.json({ rules: listWatchRules(db, user.id), notifications: listNotifications(db, user.id), limits: notificationLimits(db, user.id), delivery: notificationDeliveryStatus(db, user.id), kinds: NOTIFICATION_KINDS,
      strategies: db.prepare(`SELECT id,name FROM follow_strategies st WHERE st.enabled=1 AND ${pushableSql("st")} ORDER BY id`).all(),
    });
  } finally { db.close(); }
}
export async function POST(req: Request) {
  const db = openDb(process.env.DASH_DB || "data.sqlite");
  try {
    const user = verifySession(db, readSessionCookie(req), Math.floor(Date.now() / 1000));
    if (!user) return Response.json({ error: "未登录" }, { status: 401 });
    const origin = req.headers.get("origin");
    if (req.headers.get("sec-fetch-site") === "cross-site" || (origin && origin !== new URL(process.env.PUBLIC_URL || req.url).origin)) return Response.json({ error: "来源不合法" }, { status: 403 });
    if (!req.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "需要 JSON 请求" }, { status: 415 });
    const body = await req.json();
    if (body.action === "save") return Response.json({ rule: saveWatchRule(db, user.id, body.rule) });
    if (!Number.isSafeInteger(body.id) || body.id < 1) return Response.json({ error: "无效编号" }, { status: 400 });
    const ok = body.action === "read" ? markNotificationRead(db, user.id, body.id) : body.action === "delete" ? removeWatchRule(db, user.id, body.id) : false;
    return Response.json(ok ? { ok } : { error: "记录不存在" }, { status: ok ? 200 : 404 });
  } catch (error) {
    return Response.json({ error: error instanceof Error && error.name !== "ZodError" ? error.message : "请检查监控条件" }, { status: 400 });
  } finally { db.close(); }
}
