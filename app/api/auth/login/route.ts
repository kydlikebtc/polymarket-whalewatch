import { openDb } from "../../../../lib/db";
import { consumeLoginCode } from "../../../../lib/linkCodes";
import { SESSION_COOKIE, issueSession } from "../../../../lib/sessions";
import { upsertUserByTgChat } from "../../../../lib/users";
import { isPublicDeployment } from "../../../../lib/apiGuard";

// Node runtime: better-sqlite3 is a native module (no Edge). force-dynamic so the
// engine and dashboard always see each other's writes without caching.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DB_PATH = process.env.DASH_DB || "data.sqlite";

// 登录码的消费端(2026-09-15 用户体系批次 1)。
//
// **为什么是 Route Handler 而不是 /login 页面**:Next App Router 只允许在
// Route Handler / Server Action / Middleware 里写 cookie,Server Component 调
// cookies().set() 会在运行时抛错。会话必须在这里签发,于是 bot 发出的链接
// 直接指向本路由,消费成功后 302 到 /me。
//
// 码由 bot 签发、只投递到本人私聊(见 lib/linkCodes.ts 头注);本路由只负责
// 「拿码换 session」,不签发任何码 —— 网页侧永远不产生登录凭证,这正是
// 会话固定攻击无处落脚的原因。

/** 失败一律回 /login 并带上原因,由页面渲染人话 —— 不在 URL 里带任何码。 */
function fail(req: Request, reason: string): Response {
  const url = new URL("/login", req.url);
  url.searchParams.set("e", reason);
  return Response.redirect(url, 302);
}

export async function GET(req: Request) {
  const code = new URL(req.url).searchParams.get("c") ?? "";
  if (!code) return fail(req, "missing");

  const db = openDb(DB_PATH);
  const nowSec = Math.floor(Date.now() / 1000);

  const consumed = consumeLoginCode(db, code, nowSec);
  if (!consumed.ok) return fail(req, consumed.reason);

  // 登录即注册。plan 恒为 free —— 这条路径**永远**不能产出 paid/dev,
  // 否则任何能登录的人都能给自己升级(见 lib/users.ts 的提权红线)。
  const user = upsertUserByTgChat(
    db,
    { chatId: consumed.chatId, username: consumed.username ?? undefined },
    nowSec,
  );
  const token = issueSession(db, user.id, nowSec);

  const parts = [
    `${SESSION_COOKIE}=${token}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    "Max-Age=2592000", // 30 天,与 SESSION_TTL_SEC 一致
  ];
  // Secure 只在公开部署加:本地 http 下带了它浏览器会直接丢弃 cookie,
  // 于是开发时永远登不进去。
  if (isPublicDeployment()) parts.push("Secure");

  return new Response(null, {
    status: 302,
    headers: {
      Location: new URL("/me", req.url).toString(),
      "Set-Cookie": parts.join("; "),
    },
  });
}
