import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { openDb, type DB } from "./db";
import { initializeIdentitySchema } from "./identitySchema";
import { upsertUserByTgChat } from "./users";

// openDb runs on every API request and engine tick, so whatever it does
// unconditionally must stay read-only: an INSERT that ends up changing zero rows
// still takes the WAL write lock, waits out the 5 s busy timeout behind any other
// writer, then throws SQLITE_BUSY. These tests hold the lock from a second
// connection — the way a concurrent engine tick does — and open on top of it.
// > better-sqlite3's 5 s busy timeout, so a failure surfaces as SQLITE_BUSY
// rather than as a vitest timeout.
const LOCK_TIMEOUT = 15_000;

const cleanups: (() => void)[] = [];
afterEach(() => { for (const fn of cleanups.splice(0).reverse()) fn(); });

function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "identity-schema-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "t.sqlite");
}
function track<T extends { close(): unknown }>(db: T): T {
  cleanups.push(() => { try { db.close(); } catch { /* already closed */ } });
  return db;
}
/** A second connection holding the WAL write lock, like a concurrent engine tick. */
function holdWriteLock(path: string): void {
  const holder = track(new Database(path));
  holder.exec("BEGIN IMMEDIATE");
  cleanups.push(() => { if (holder.inTransaction) holder.exec("ROLLBACK"); });
}
/**
 * A database whose only Telegram user already has an identity row, opened a second
 * time so every lazy per-open backfill (billing baselines included) has reached
 * steady state: nothing left for openDb to seed.
 */
function fullySeededDb(): string {
  const path = tempDbPath();
  const db = openDb(path);
  upsertUserByTgChat(db, { chatId: "918273645", username: "alice" }, 100);
  db.close();
  openDb(path).close();
  return path;
}
function insertLegacyUser(db: DB, chatId: string | null, username: string): number {
  // Bypasses upsertUserByTgChat: a pre-identity-era row has no user_identities entry.
  return Number(db.prepare(
    "INSERT INTO users (tg_chat_id, tg_username, created_at, last_login_at) VALUES (?, ?, 100, 200)",
  ).run(chatId, username).lastInsertRowid);
}
function identities(db: DB) {
  return db.prepare(
    "SELECT user_id, provider, provider_user_id, username, created_at, updated_at FROM user_identities ORDER BY id",
  ).all();
}

describe("identity seed runs only when a user actually lacks an identity row", () => {
  it("openDb does not throw while another connection holds a write transaction and nothing needs seeding", () => {
    const path = fullySeededDb();
    holdWriteLock(path);
    expect(() => track(openDb(path))).not.toThrow();
  }, LOCK_TIMEOUT);

  it("initializeIdentitySchema stays read-only when every Telegram user already has an identity row", () => {
    const path = fullySeededDb();
    const db = track(openDb(path));
    holdWriteLock(path);
    expect(() => initializeIdentitySchema(db)).not.toThrow();
  }, LOCK_TIMEOUT);

  it("a user without a Telegram chat id (dev / Discord-only) never triggers the seed write", () => {
    const path = fullySeededDb();
    const db = track(openDb(path));
    insertLegacyUser(db, null, "dev-user");
    holdWriteLock(path);
    expect(() => initializeIdentitySchema(db)).not.toThrow();
    expect(identities(db)).toHaveLength(1);
  }, LOCK_TIMEOUT);

  it("a chat id already claimed by another user's identity row is not re-probed as seedable", () => {
    // INSERT OR IGNORE would skip this row on the (provider, provider_user_id)
    // uniqueness, so a probe that only looked at (user_id, provider) would make
    // every open take the write lock for a guaranteed no-op.
    const path = fullySeededDb();
    const db = track(openDb(path));
    db.prepare("UPDATE users SET tg_chat_id = NULL WHERE tg_chat_id = '918273645'").run();
    insertLegacyUser(db, "918273645", "impostor");
    holdWriteLock(path);
    expect(() => initializeIdentitySchema(db)).not.toThrow();
    expect(identities(db)).toHaveLength(1);
  }, LOCK_TIMEOUT);

  it("still seeds a Telegram identity for a legacy user row that lacks one", () => {
    const path = tempDbPath();
    const first = openDb(path);
    const userId = insertLegacyUser(first, "777", "legacy");
    first.close();
    const db = track(openDb(path));
    expect(identities(db)).toEqual([
      { user_id: userId, provider: "telegram", provider_user_id: "777", username: "legacy", created_at: 100, updated_at: 200 },
    ]);
  });

  it("seeds only the users that lack a row and leaves existing identities untouched", () => {
    const path = fullySeededDb();
    const first = openDb(path);
    const before = identities(first);
    const userId = insertLegacyUser(first, "888", "late");
    first.close();
    const db = track(openDb(path));
    expect(identities(db)).toEqual([
      ...before,
      { user_id: userId, provider: "telegram", provider_user_id: "888", username: "late", created_at: 100, updated_at: 200 },
    ]);
  });
});
