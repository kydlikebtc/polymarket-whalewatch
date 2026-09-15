import { openDb } from "../../../../lib/db";
import { SESSION_COOKIE, revokeSession } from "../../../../lib/sessions";
import { isPublicDeployment } from "../../../../lib/apiGuard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DB_PATH = process.env.DASH_DB || "data.sqlite";

function readSessionCookie(req: Request): string {
  const raw = req.headers.get("cookie") ?? "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === SESSION_COOKIE) return v.join("=");
  }
  return "";
}

/**
 * 登出:吊销库里的会话 + 清 cookie。
 *
 * 两件都做,缺一不可 —— 只清 cookie 的话 token 在库里仍然有效,谁抄走过它
 * (浏览器扩展、共享设备)就还能用;只吊销不清 cookie 则用户下次访问会拿着
 * 一个已死的 token,表现为莫名其妙的未登录态。
 *
 * 未带 cookie 也返回 200:登出是幂等的,「你本来就没登录」不是错误。
 */
export async function POST(req: Request) {
  const token = readSessionCookie(req);
  if (token) revokeSession(openDb(DB_PATH), token);

  const parts = [
    `${SESSION_COOKIE}=`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    "Max-Age=0",
  ];
  if (isPublicDeployment()) parts.push("Secure");

  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Set-Cookie": parts.join("; "),
    },
  });
}
