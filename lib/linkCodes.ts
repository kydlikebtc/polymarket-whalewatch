// Bare specifier on purpose: the worktree/webpack dev fallback can't resolve
// the "node:" scheme in server bundles (UnhandledSchemeError), while bare
// builtin names work in webpack AND turbopack.
import { randomBytes } from "crypto";
import type { DB } from "./db";

// Telegram 登录的一次性码。
//
// **方向是安全设计的核心,不是实现细节**:码由 **bot 签发**(那一刻 chat_id
// 已经确定),网页只负责消费。反过来做 —— 网页签发码、用户拿去 Telegram ——
// 会引入会话固定攻击:
//
//   1. 攻击者在网页签发码 X;
//   2. 把 t.me/<bot>?start=X 伪装成「点此领取信号」发给受害者;
//   3. 受害者点击 → bot 把**受害者的** chat_id 绑到码 X;
//   4. 攻击者的浏览器换 session → **登进受害者的账号**。
//
// 根因是正向流程存在「码已签发但归属未定」的中间态,而归属由任何点击者填充。
// 本方向没有那个中间态(tg_link_codes.tg_chat_id 在 schema 层就是 NOT NULL),
// 攻击面因而不存在,不是靠额外防护挡住的。详见
// docs/plans/2026-09-15-user-system-design.md §4.1。
//
// 码**明文存库** —— 与 lib/apiKeys.ts 的 sha256 纪律刻意不同:它是 10 分钟
// 的一次性凭证,消费端需要按明文主键点查;风险由 TTL + 一次性消费兜住。

/** 码的有效期;超过即 expired,与「已消费」是两种不同的拒绝理由。 */
export const LOGIN_CODE_TTL_SEC = 600;

export type ConsumeResult =
  | { ok: true; chatId: string; username: string | null }
  | { ok: false; reason: "unknown" | "expired" | "consumed" };

export interface TgIdentity {
  chatId: string;
  username?: string;
}

/**
 * 签发一个新码,并**作废该 chat 此前所有未消费的码**。
 *
 * 作废旧码是有意的:否则用户私聊里会堆着一串都还能用的登录链接,每一条都是
 * 一个未过期的凭证。只清自己的,不碰别人的。
 */
export function issueLoginCode(db: DB, tg: TgIdentity, nowSec: number): string {
  db.prepare(
    "DELETE FROM tg_link_codes WHERE tg_chat_id = ? AND consumed_at IS NULL",
  ).run(tg.chatId);

  const code = randomBytes(12).toString("base64url");
  db.prepare(
    "INSERT INTO tg_link_codes (code, tg_chat_id, tg_username, created_at) VALUES (?, ?, ?, ?)",
  ).run(code, tg.chatId, tg.username ?? null, nowSec);
  return code;
}

/**
 * 一次性消费。三种拒绝理由**必须可区分** —— 它们会直接变成给用户看的文案
 * (「链接过期了,回 Telegram 重发 /login」vs「这个链接已经用过了」),串了
 * 会把人指向错误的动作。
 *
 * 过期优先于已消费:一个既过期又被消费过的码,报「过期」才对应用户该做的事。
 */
export function consumeLoginCode(
  db: DB,
  code: string,
  nowSec: number,
): ConsumeResult {
  if (!code) return { ok: false, reason: "unknown" };

  const row = db
    .prepare(
      "SELECT tg_chat_id, tg_username, created_at, consumed_at FROM tg_link_codes WHERE code = ?",
    )
    .get(code) as
    | {
        tg_chat_id: string;
        tg_username: string | null;
        created_at: number;
        consumed_at: number | null;
      }
    | undefined;

  if (!row) return { ok: false, reason: "unknown" };
  if (nowSec > row.created_at + LOGIN_CODE_TTL_SEC) {
    return { ok: false, reason: "expired" };
  }
  if (row.consumed_at != null) return { ok: false, reason: "consumed" };

  // 条件里再查一次 consumed_at IS NULL:两个并发请求拿着同一个码时,只有一个
  // 的 changes 会是 1,另一个落到 consumed 分支 —— 单飞进程里也留着这道闸,
  // 因为「一次性」是这个码的全部安全价值。
  const upd = db
    .prepare(
      "UPDATE tg_link_codes SET consumed_at = ? WHERE code = ? AND consumed_at IS NULL",
    )
    .run(nowSec, code);
  if (upd.changes !== 1) return { ok: false, reason: "consumed" };

  return { ok: true, chatId: row.tg_chat_id, username: row.tg_username };
}

/**
 * 清理:过期的 + 已消费的都没有用处了。
 *
 * 挂在既有的清理节奏里(worker/embeddedEngine.ts 的 maybePruneSeen 同处),
 * 不新增循环 —— 单容器单进程的部署硬约束。
 */
export function pruneLoginCodes(db: DB, nowSec: number): number {
  return db
    .prepare(
      "DELETE FROM tg_link_codes WHERE consumed_at IS NOT NULL OR created_at < ?",
    )
    .run(nowSec - LOGIN_CODE_TTL_SEC).changes;
}
