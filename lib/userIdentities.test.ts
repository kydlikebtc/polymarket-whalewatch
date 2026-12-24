import { afterEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { initializeIdentitySchema } from "./identitySchema";
import { getUser, upsertUserByTgChat } from "./users";
import {
  getDiscordIdentity,
  getUserByDiscordId,
  getUserEmail,
  linkDiscordIdentity,
  linkEmailIdentity,
  loginWithDiscordIdentity,
  syncTelegramIdentity,
  unlinkDiscordIdentity,
} from "./userIdentities";

const dbs: DB[] = [];
function fresh() {
  const db = openDb(":memory:");
  dbs.push(db);
  initializeIdentitySchema(db);
  return db;
}
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

// These cases catch ownership reassignment, privilege reset and duplicate migration.
describe("unified identities", () => {
  it("backfills existing Telegram IDs idempotently without changing internal IDs", () => {
    const db = fresh();
    const user = upsertUserByTgChat(db, { chatId: "918273645", username: "old" }, 100);
    initializeIdentitySchema(db);
    initializeIdentitySchema(db);
    expect(db.prepare("SELECT user_id, provider, provider_user_id, username FROM user_identities").all()).toEqual([
      { user_id: user.id, provider: "telegram", provider_user_id: "918273645", username: "old" },
    ]);
    db.prepare("UPDATE users SET tg_username = 'new' WHERE id = ?").run(user.id);
    syncTelegramIdentity(db, user.id);
    expect(db.prepare("SELECT username FROM user_identities WHERE user_id = ?").get(user.id)).toEqual({ username: "new" });
  });

  it("creates a Discord-only account as free and reuses the exact numeric Discord ID", () => {
    const db = fresh();
    const user = loginWithDiscordIdentity(db, { id: "123456789012345678", username: "alice" }, 100);
    const again = loginWithDiscordIdentity(db, { id: "123456789012345678", username: "renamed" }, 200);
    expect(again).toMatchObject({ id: user.id, tgChatId: null, plan: "free", lastLoginAt: 200 });
    expect(getUserByDiscordId(db, "123456789012345678")?.id).toBe(user.id);
    expect(getDiscordIdentity(db, user.id)).toEqual({ providerUserId: "123456789012345678", username: "renamed" });
    expect(db.prepare("SELECT count(*) AS n FROM users").get()).toEqual({ n: 1 });
  });

  it("never reactivates a suspended account or alters an existing plan on Discord login", () => {
    const db = fresh();
    const user = loginWithDiscordIdentity(db, { id: "123456789012345678", username: "alice" }, 100);
    db.prepare("UPDATE users SET plan = 'paid', status = 'suspended', plan_until = 300 WHERE id = ?").run(user.id);
    expect(() => loginWithDiscordIdentity(db, { id: "123456789012345678", username: "alice" }, 200)).toThrow("account_suspended");
    expect(getUser(db, user.id)).toMatchObject({ plan: "paid", status: "suspended", planUntil: 300 });
  });

  it("linking cannot steal another user's Discord identity or replace an existing link", () => {
    const db = fresh();
    expect(() => linkDiscordIdentity(db, 999, { id: "123456789012345678", username: null }, 100)).toThrow("user_not_found");
    const one = upsertUserByTgChat(db, { chatId: "1" }, 100);
    const two = upsertUserByTgChat(db, { chatId: "2" }, 100);
    linkDiscordIdentity(db, one.id, { id: "123456789012345678", username: "same-name" }, 100);
    expect(() => linkDiscordIdentity(db, two.id, { id: "123456789012345678", username: "same-name" }, 200)).toThrow("identity_conflict");
    expect(() => linkDiscordIdentity(db, one.id, { id: "223456789012345678", username: "same-name" }, 200)).toThrow("identity_conflict");
    expect(getDiscordIdentity(db, two.id)).toBeNull();
    expect(getUserByDiscordId(db, "123456789012345678")?.id).toBe(one.id);
  });

  it("relinking the same account is idempotent and does not grant membership", () => {
    const db = fresh();
    const user = upsertUserByTgChat(db, { chatId: "1" }, 100);
    linkDiscordIdentity(db, user.id, { id: "123456789012345678", username: null }, 100);
    linkDiscordIdentity(db, user.id, { id: "123456789012345678", username: "now-known" }, 200);
    expect(getUser(db, user.id)?.plan).toBe("free");
    expect(getDiscordIdentity(db, user.id)?.username).toBe("now-known");
    expect(db.prepare("SELECT count(*) AS n FROM user_identities WHERE provider='discord'").get()).toEqual({ n: 1 });
  });
});


describe("Discord detach boundary", () => {
  it("refuses the last login identity and only removes the exact expected link", () => {
    const db = fresh();
    const discordOnly = loginWithDiscordIdentity(db, { id: "123456789012345678", username: "alone" }, 100);
    expect(() => unlinkDiscordIdentity(db, discordOnly.id, "123456789012345678")).toThrow("last_login_identity");
    const tg = upsertUserByTgChat(db, { chatId: "222" }, 100);
    linkDiscordIdentity(db, tg.id, { id: "223456789012345678", username: "linked" }, 100);
    expect(() => unlinkDiscordIdentity(db, tg.id, "323456789012345678")).toThrow("identity_conflict");
    expect(getDiscordIdentity(db, tg.id)?.providerUserId).toBe("223456789012345678");
    unlinkDiscordIdentity(db, tg.id, "223456789012345678");
    expect(getDiscordIdentity(db, tg.id)).toBeNull();
    expect(getUser(db, tg.id)?.tgChatId).toBe("222");
  });
});

describe("identity deletion integrity", () => {
  it("deleting a user deletes login identities rather than blocking deletion", () => {
    const db = fresh();
    const user = loginWithDiscordIdentity(db, {id:"123456789012345678",username:"alice"},100);
    db.prepare("DELETE FROM users WHERE id=?").run(user.id);
    expect(getDiscordIdentity(db,user.id)).toBeNull();
    expect(getUserByDiscordId(db,"123456789012345678")).toBeNull();
  });

  it("upgrades an existing restrictive foreign key while preserving identity IDs", () => {
    const db = fresh();
    const user = upsertUserByTgChat(db,{chatId:"123"},100);
    db.exec(`DROP TABLE user_identities;
      CREATE TABLE user_identities(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL REFERENCES users(id),provider TEXT NOT NULL,provider_user_id TEXT NOT NULL,username TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,UNIQUE(provider,provider_user_id),UNIQUE(user_id,provider));`);
    db.prepare("INSERT INTO user_identities(id,user_id,provider,provider_user_id,created_at,updated_at) VALUES(17,?,'telegram','123',100,100)").run(user.id);
    initializeIdentitySchema(db);
    initializeIdentitySchema(db);
    expect(db.prepare("SELECT id,user_id FROM user_identities").get()).toEqual({id:17,user_id:user.id});
    db.prepare("DELETE FROM users WHERE id=?").run(user.id);
    expect(db.prepare("SELECT count(*) AS n FROM user_identities").get()).toEqual({n:0});
  });

  it("widens an existing table for email sign-in without touching the rows in it", () => {
    const db = fresh();
    const user = upsertUserByTgChat(db,{chatId:"123"},100);
    db.exec(`DROP TABLE user_identities;
      CREATE TABLE user_identities(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,provider TEXT NOT NULL CHECK (provider IN ('telegram', 'discord')),provider_user_id TEXT NOT NULL,username TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,UNIQUE(provider,provider_user_id),UNIQUE(user_id,provider));`);
    db.prepare("INSERT INTO user_identities(id,user_id,provider,provider_user_id,username,created_at,updated_at) VALUES(17,?,'telegram','123','t',100,200)").run(user.id);
    expect(() => linkEmailIdentity(db, user.id, "a@mail.example", 300)).toThrow(/CHECK/);
    initializeIdentitySchema(db);
    expect(db.prepare("SELECT * FROM user_identities").all()).toEqual([{id:17,user_id:user.id,provider:"telegram",provider_user_id:"123",username:"t",created_at:100,updated_at:200}]);
    linkEmailIdentity(db, user.id, "a@mail.example", 300);
    initializeIdentitySchema(db);
    expect(getUserEmail(db, user.id)).toBe("a@mail.example");
  });
});
