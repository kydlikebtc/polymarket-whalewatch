import { createHash, randomBytes } from "crypto";
import type { DB } from "./db";
import { getUser } from "./users";
import { IdentityError, linkTelegramIdentity, type UserIdentity } from "./userIdentities";

export const TELEGRAM_CONNECTION_TTL_SEC = 600;
const ISSUE_COOLDOWN_SEC = 60;
const ISSUE_WINDOW_SEC = 3600;
const ISSUE_WINDOW_LIMIT = 5;
const ATTEMPT_WINDOW_SEC = 600;
const ATTEMPT_LIMIT = 10;
const hash = (raw: string) => createHash("sha256").update(raw).digest("hex");

type RateLimited = { ok: false; reason: "rate_limited"; retryAfterSec: number };
export type TelegramConnectionIssue =
  | { ok: true; code: string; expiresAt: number }
  | { ok: false; reason: "private_required" | "invalid_sender" }
  | RateLimited;
export type TelegramConnectionResult =
  | { ok: true; identity: UserIdentity }
  | { ok: false; reason: "invalid_code" | "identity_conflict" | "not_authenticated" }
  | RateLimited;

/** Only the authenticated bot sender can receive a proof, in their own private chat. */
export function issueTelegramConnectionCode(
  db: DB,
  sender: { chatId: string; senderId: string; chatType: string; senderIsBot?: boolean; username?: string },
  nowSec = Math.floor(Date.now() / 1000),
): TelegramConnectionIssue {
  if (sender.chatType !== "private") return { ok: false, reason: "private_required" };
  if (!/^[1-9]\d{0,15}$/.test(sender.chatId) || sender.chatId !== sender.senderId || sender.senderIsBot || !Number.isSafeInteger(Number(sender.chatId))) {
    return { ok: false, reason: "invalid_sender" };
  }
  return db.transaction((): TelegramConnectionIssue => {
    // Retain a full hour of issue history so invalidating old codes cannot bypass rate limits.
    db.prepare("DELETE FROM telegram_connection_codes WHERE created_at <= ?").run(nowSec - ISSUE_WINDOW_SEC);
    db.prepare("DELETE FROM telegram_connection_attempts WHERE window_start <= ?").run(nowSec - ATTEMPT_WINDOW_SEC);
    const history = db.prepare(`SELECT COUNT(*) AS n, MIN(created_at) AS first, MAX(created_at) AS last
      FROM telegram_connection_codes WHERE tg_chat_id = ? AND created_at > ?`).get(sender.chatId, nowSec - ISSUE_WINDOW_SEC) as { n: number; first: number | null; last: number | null };
    const cooldown = history.last == null ? 0 : history.last + ISSUE_COOLDOWN_SEC - nowSec;
    const windowWait = history.n < ISSUE_WINDOW_LIMIT ? 0 : history.first! + ISSUE_WINDOW_SEC - nowSec;
    if (Math.max(cooldown, windowWait) > 0) return { ok: false, reason: "rate_limited", retryAfterSec: Math.max(cooldown, windowWait) };
    const code = `wwtg_${randomBytes(24).toString("base64url")}`;
    db.prepare("UPDATE telegram_connection_codes SET consumed_at = ? WHERE tg_chat_id = ? AND consumed_at IS NULL").run(nowSec, sender.chatId);
    db.prepare(`INSERT INTO telegram_connection_codes(token_hash,tg_chat_id,tg_username,created_at,expires_at)
      VALUES(?,?,?,?,?)`).run(hash(code), sender.chatId, sender.username?.slice(0, 64) ?? null, nowSec, nowSec + TELEGRAM_CONNECTION_TTL_SEC);
    return { ok: true, code, expiresAt: nowSec + TELEGRAM_CONNECTION_TTL_SEC };
  }).immediate();
}

/** Has no login/session issuance path; possession proves only the Telegram identity to attach. */
export function consumeTelegramConnectionCode(
  db: DB,
  userId: number,
  raw: string,
  nowSec = Math.floor(Date.now() / 1000),
): TelegramConnectionResult {
  return db.transaction((): TelegramConnectionResult => {
    const user = getUser(db, userId);
    if (!user || user.status !== "active") return { ok: false, reason: "not_authenticated" };
    const attempts = db.prepare("SELECT window_start, attempts FROM telegram_connection_attempts WHERE user_id = ?").get(userId) as { window_start: number; attempts: number } | undefined;
    if (attempts && nowSec < attempts.window_start + ATTEMPT_WINDOW_SEC && attempts.attempts >= ATTEMPT_LIMIT) {
      return { ok: false, reason: "rate_limited", retryAfterSec: attempts.window_start + ATTEMPT_WINDOW_SEC - nowSec };
    }
    if (!attempts || nowSec >= attempts.window_start + ATTEMPT_WINDOW_SEC) {
      db.prepare(`INSERT INTO telegram_connection_attempts(user_id,window_start,attempts) VALUES(?,?,1)
        ON CONFLICT(user_id) DO UPDATE SET window_start=excluded.window_start,attempts=1`).run(userId, nowSec);
    } else db.prepare("UPDATE telegram_connection_attempts SET attempts=attempts+1 WHERE user_id=?").run(userId);

    const code = raw.trim();
    if (!/^wwtg_[A-Za-z0-9_-]{32}$/.test(code)) return { ok: false, reason: "invalid_code" };
    const row = db.prepare(`SELECT tg_chat_id, tg_username FROM telegram_connection_codes
      WHERE token_hash=? AND consumed_at IS NULL AND created_at<=? AND expires_at>?`).get(hash(code), nowSec, nowSec) as { tg_chat_id: string; tg_username: string | null } | undefined;
    if (!row) return { ok: false, reason: "invalid_code" };
    if (db.prepare("UPDATE telegram_connection_codes SET consumed_at=? WHERE token_hash=? AND consumed_at IS NULL").run(nowSec, hash(code)).changes !== 1) {
      return { ok: false, reason: "invalid_code" };
    }
    try {
      const identity = linkTelegramIdentity(db, userId, { chatId: row.tg_chat_id, username: row.tg_username }, nowSec);
      return { ok: true, identity };
    } catch (error) {
      // A rejected ownership conflict still burns the proof and counts toward the attempt limit.
      if (error instanceof IdentityError && error.code === "identity_conflict") return { ok: false, reason: "identity_conflict" };
      throw error;
    }
  }).immediate();
}
