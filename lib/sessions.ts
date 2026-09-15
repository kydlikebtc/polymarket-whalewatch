// Bare specifier on purpose: the worktree/webpack dev fallback can't resolve
// the "node:" scheme in server bundles (UnhandledSchemeError), while bare
// builtin names work in webpack AND turbopack.
import { createHash, randomBytes } from "crypto";
import type { DB } from "./db";
import { getUser, type UserRow } from "./users";

// 网页会话。存储纪律照抄 lib/apiKeys.ts:入库的是 sha256 摘要,原文只在签发
// 那一次交给调用方(随后进 httpOnly cookie)。库被读走不等于会话被接管。
//
// 按摘要**直接点查**而不是取出来逐个比 —— 主键查找的耗时与 token 内容无关,
// 因此不需要 timingSafeEqual(同 lib/apiKeys.ts 的 verifyApiKey)。

/** 30 天。够长到不打扰人,够短到丢失的设备最终会失效。 */
export const SESSION_TTL_SEC = 30 * 86_400;

// cookie 名的定义在 ./sessionCookie(零依赖模块)—— middleware 也要用它,
// 而 middleware 不能 import 本文件(会把 better-sqlite3 拖进它的 bundle)。
// 这里 re-export,消费方照旧从 lib/sessions 取,不必知道这层拆分。
export { SESSION_COOKIE } from "./sessionCookie";
import { SESSION_COOKIE } from "./sessionCookie";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** 签发。返回的原文**只此一次**,库里从此只有它的摘要。 */
export function issueSession(db: DB, userId: number, nowSec: number): string {
  const raw = randomBytes(32).toString("base64url");
  db.prepare(
    "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
  ).run(sha256(raw), userId, nowSec, nowSec + SESSION_TTL_SEC);
  return raw;
}

/**
 * 校验并换出用户。
 *
 * **只读,绝不写。** session 是每个请求都要过的路径,若像 verifyApiKey 那样
 * 顺手更新 last_used_at,每一次页面浏览都会变成一次 WAL 写事务 —— api_keys
 * 是低频调用所以无所谓,session 不是。测试 T6 专门锁这条。
 *
 * 封禁**当场**生效:被 suspend 的用户即便持有未过期的 token 也换不出身份。
 * 把封禁挡在这里(而不是交给每个调用方自己查 status),是因为后者只要漏掉
 * 一处,封禁就形同虚设。同理,用户行已被删的遗留会话也一律拒。
 */
export function verifySession(
  db: DB,
  raw: string,
  nowSec: number,
): UserRow | null {
  if (!raw) return null;

  const row = db
    .prepare("SELECT user_id, expires_at FROM sessions WHERE token_hash = ?")
    .get(sha256(raw)) as { user_id: number; expires_at: number } | undefined;

  if (!row || nowSec > row.expires_at) return null;

  const user = getUser(db, row.user_id);
  if (!user || user.status !== "active") return null;
  return user;
}

/** 登出。未知 token 是 no-op(不泄露它存不存在)。 */
export function revokeSession(db: DB, raw: string): void {
  if (!raw) return;
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(raw));
}

/**
 * 清理过期会话。挂在既有清理节奏里(worker/embeddedEngine.ts 的
 * maybePruneSeen 同处),不新增循环 —— 单容器单进程的部署硬约束。
 */
export function pruneSessions(db: DB, nowSec: number): number {
  return db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(nowSec)
    .changes;
}
