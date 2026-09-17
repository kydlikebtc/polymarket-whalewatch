import type { Actor, EnvLike } from "./apiGuard";
import { checkWriteAccess } from "./apiGuard";
import type { DB } from "./db";
import { SESSION_COOKIE, verifySession } from "./sessions";

// 「谁在调这个接口」的统一解析(2026-09-15 批次 3)。
//
// 单独成文件而不是塞进 lib/apiGuard.ts:后者被大量路由引用且刻意**无 db 依赖**
// (它只做令牌比对与内存限流)。身份解析要查 sessions 表,放进去会把 db 拖进
// 每一个引用 apiGuard 的地方。
//
// **顺序即优先级,也是提权红线**:先看 ADMIN_TOKEN,再看会话 cookie。
// 会话永远只换得出 kind:"user" —— 一旦它能变成 admin,任何能登录的人就能改
// 阈值、改别人的 plan。

/** 从 Cookie 头里取出会话 token(Route Handler 拿不到 next/headers 的 cookies())。 */
export function readSessionCookie(req: Request): string {
  const raw = req.headers.get("cookie") ?? "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === SESSION_COOKIE) return v.join("=");
  }
  return "";
}

/**
 * 解出调用方身份;都不匹配则 null(调用方据此回 401)。
 *
 * 注意 admin 判定复用 `checkWriteAccess` —— 它就是这个部署的「ADMIN_TOKEN
 * 认不认你」判据,名字里的 write 是历史。本地开发(非公开部署)它恒放行,
 * 于是本函数在本地也恒回 admin,与既有的免令牌开发体验一致。
 */
export function resolveActor(
  req: Request,
  db: DB,
  nowSec: number = Math.floor(Date.now() / 1000),
  env: EnvLike = process.env,
): Actor | null {
  const admin = checkWriteAccess(req, env);
  if (admin.ok) return admin.actor;

  const user = verifySession(db, readSessionCookie(req), nowSec);
  if (!user) return null;
  return { kind: "user", userId: user.id, plan: user.plan };
}

/** 只认 admin 的路由用这个(建 dev 用户、改 plan、封禁…)。 */
export function requireAdmin(req: Request, db: DB): boolean {
  return resolveActor(req, db)?.kind === "admin";
}

/**
 * 只认已登录用户的路由用这个,返回 userId。
 *
 * admin 也算登录,但**没有 userId** —— 它不是一个用户。所以 /api/me/* 这类
 * 「操作我自己的数据」的路由对 admin 返回 null:admin 想改某个用户的东西,
 * 走 /api/admin/* 并显式带上目标 id,而不是借道 self 路由。
 */
export function requireUserId(req: Request, db: DB): number | null {
  const a = resolveActor(req, db);
  return a?.kind === "user" ? a.userId : null;
}
