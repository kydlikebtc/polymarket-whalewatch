import type { DB } from "./db";
import { getUser, type UserRow } from "./users";

export class IdentityError extends Error {
  constructor(readonly code: "identity_conflict" | "account_suspended" | "invalid_identity" | "user_not_found" | "last_login_identity") {
    super(code);
    this.name = "IdentityError";
  }
}

export interface DiscordIdentityInput { id: string; username: string | null }
export interface UserIdentity { providerUserId: string; username: string | null }

function validateDiscordIdentity(identity: DiscordIdentityInput): void {
  if (!/^\d{17,20}$/.test(identity.id) || (identity.username != null && (typeof identity.username !== "string" || identity.username.length > 100))) {
    throw new IdentityError("invalid_identity");
  }
}

/** Caller must still authorize status/plan for the requested action. */
export function getUserByDiscordId(db: DB, discordId: string): UserRow | null {
  const row = db.prepare("SELECT user_id FROM user_identities WHERE provider = 'discord' AND provider_user_id = ?").get(discordId) as { user_id: number } | undefined;
  return row ? getUser(db, row.user_id) : null;
}

export function getDiscordIdentity(db: DB, userId: number): UserIdentity | null {
  const row = db.prepare("SELECT provider_user_id, username FROM user_identities WHERE user_id = ? AND provider = 'discord'").get(userId) as { provider_user_id: string; username: string | null } | undefined;
  return row ? { providerUserId: row.provider_user_id, username: row.username } : null;
}

/** Called from Telegram's existing upsert, within its transaction if present. */
export function syncTelegramIdentity(db: DB, userId: number): void {
  const user = getUser(db, userId);
  if (!user?.tgChatId) return;
  db.prepare(`INSERT INTO user_identities (user_id, provider, provider_user_id, username, created_at, updated_at)
    VALUES (?, 'telegram', ?, ?, ?, ?)
    ON CONFLICT(user_id, provider) DO UPDATE SET username = excluded.username, updated_at = excluded.updated_at
    WHERE user_identities.provider_user_id = excluded.provider_user_id`).run(user.id, user.tgChatId, user.tgUsername, user.createdAt, user.lastLoginAt ?? user.createdAt);
}

export function linkDiscordIdentity(db: DB, userId: number, identity: DiscordIdentityInput, nowSec: number): UserIdentity {
  validateDiscordIdentity(identity);
  return db.transaction(() => {
    const user = getUser(db, userId);
    if (!user) throw new IdentityError("user_not_found");
    if (user.status !== "active") throw new IdentityError("account_suspended");
    const owner = getUserByDiscordId(db, identity.id);
    const existing = getDiscordIdentity(db, userId);
    if ((owner && owner.id !== userId) || (existing && existing.providerUserId !== identity.id)) throw new IdentityError("identity_conflict");
    // Never transfer ownership on a uniqueness conflict, including dangling rows.
    const claimed = db.prepare("SELECT user_id FROM user_identities WHERE provider = 'discord' AND provider_user_id = ?").get(identity.id) as { user_id: number } | undefined;
    if (claimed && claimed.user_id !== userId) throw new IdentityError("identity_conflict");
    db.prepare(`INSERT INTO user_identities (user_id, provider, provider_user_id, username, created_at, updated_at)
      VALUES (?, 'discord', ?, ?, ?, ?)
      ON CONFLICT(user_id, provider) DO UPDATE SET username = excluded.username, updated_at = excluded.updated_at
      WHERE user_identities.provider_user_id = excluded.provider_user_id`).run(userId, identity.id, identity.username, nowSec, nowSec);
    return getDiscordIdentity(db, userId)!;
  })();
}

/** Authentication is deliberately separate from linking: it has no target user argument. */
export function loginWithDiscordIdentity(db: DB, identity: DiscordIdentityInput, nowSec: number): UserRow {
  validateDiscordIdentity(identity);
  return db.transaction(() => {
    let user = getUserByDiscordId(db, identity.id);
    if (user?.status === "suspended") throw new IdentityError("account_suspended");
    if (!user) {
      const row = db.prepare("INSERT INTO users (tg_chat_id, label, plan, status, created_at, last_login_at) VALUES (NULL, ?, 'free', 'active', ?, ?)").run(identity.username, nowSec, nowSec);
      user = getUser(db, Number(row.lastInsertRowid))!;
    }
    linkDiscordIdentity(db, user.id, identity, nowSec);
    db.prepare("UPDATE users SET last_login_at = ? WHERE id = ?").run(nowSec, user.id);
    return getUser(db, user.id)!;
  })();
}


/** Caller must first persist role suppression and successfully revoke managed Discord roles. */
export function unlinkDiscordIdentity(db: DB, userId: number, expectedDiscordId: string): void {
  db.transaction(() => {
    const user = getUser(db, userId);
    if (!user || user.status !== "active") throw new IdentityError("account_suspended");
    if (!user.tgChatId) throw new IdentityError("last_login_identity");
    const identity = getDiscordIdentity(db, userId);
    if (!identity || identity.providerUserId !== expectedDiscordId) throw new IdentityError("identity_conflict");
    db.prepare("DELETE FROM user_identities WHERE user_id = ? AND provider = 'discord' AND provider_user_id = ?").run(userId, expectedDiscordId);
  })();
}

/** Telegram ownership must have been proved by a private, single-use connection code. */
export function linkTelegramIdentity(
  db: DB,
  userId: number,
  telegram: { chatId: string; username: string | null },
  nowSec: number,
): UserIdentity {
  if (!/^[1-9]\d{0,15}$/.test(telegram.chatId)) throw new IdentityError("invalid_identity");
  return db.transaction(() => {
    const user = getUser(db, userId);
    if (!user) throw new IdentityError("user_not_found");
    if (user.status !== "active") throw new IdentityError("account_suspended");
    const legacyOwner = db.prepare("SELECT id FROM users WHERE tg_chat_id = ?").get(telegram.chatId) as { id: number } | undefined;
    const identityOwner = db.prepare("SELECT user_id FROM user_identities WHERE provider='telegram' AND provider_user_id=?").get(telegram.chatId) as { user_id: number } | undefined;
    const existing = db.prepare("SELECT provider_user_id FROM user_identities WHERE provider='telegram' AND user_id=?").get(userId) as { provider_user_id: string } | undefined;
    if ((user.tgChatId && user.tgChatId !== telegram.chatId) ||
        (legacyOwner && legacyOwner.id !== userId) ||
        (identityOwner && identityOwner.user_id !== userId) ||
        (existing && existing.provider_user_id !== telegram.chatId)) {
      throw new IdentityError("identity_conflict");
    }
    db.prepare("UPDATE users SET tg_chat_id=?, tg_username=? WHERE id=?").run(telegram.chatId, telegram.username, userId);
    db.prepare(`INSERT INTO user_identities(user_id,provider,provider_user_id,username,created_at,updated_at)
      VALUES(?,'telegram',?,?,?,?) ON CONFLICT(user_id,provider) DO UPDATE SET
      username=excluded.username,updated_at=excluded.updated_at`).run(userId, telegram.chatId, telegram.username, nowSec, nowSec);
    return { providerUserId: telegram.chatId, username: telegram.username };
  })();
}
