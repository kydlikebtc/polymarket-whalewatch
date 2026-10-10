import { afterEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { consumeLoginCode } from "./linkCodes";
import { getUser, upsertUserByTgChat } from "./users";
import { getDiscordIdentity, loginWithDiscordIdentity, unlinkDiscordIdentity } from "./userIdentities";
import { consumeTelegramConnectionCode, issueTelegramConnectionCode } from "./telegramConnections";

const NOW = 1_800_000_000;
const TG = { chatId:"123456", senderId:"123456", chatType:"private", username:"telegram-alice" };
const dbs: DB[] = [];
function fresh() { const db = openDb(":memory:"); dbs.push(db); return db; }
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });
function discordUser(db: DB, id="923456789012345678") { return loginWithDiscordIdentity(db,{id,username:"discord-alice"},NOW); }
function code(db: DB, now=NOW, input=TG) {
  const issued = issueTelegramConnectionCode(db,input,now);
  if (!issued.ok) throw new Error(`fixture issuance failed: ${issued.reason}`);
  return issued.code;
}

describe("Telegram account-connection proof", () => {
  it("stores only a hash and cannot be consumed by the existing login flow", () => {
    const db = fresh();
    const raw = code(db);
    expect(raw).toMatch(/^wwtg_[A-Za-z0-9_-]{32}$/);
    const row = db.prepare("SELECT * FROM telegram_connection_codes").get() as {token_hash:string;tg_chat_id:string};
    expect(row.token_hash).toHaveLength(64);
    expect(row.tg_chat_id).toBe("123456");
    expect(JSON.stringify(row)).not.toContain(raw);
    expect(consumeLoginCode(db,raw,NOW)).toEqual({ok:false,reason:"unknown"});
  });

  it("rejects group chats, sender mismatches, bot senders and malformed IDs before issuing", () => {
    const db = fresh();
    for (const input of [ {...TG,chatType:"group"}, {...TG,chatType:"supergroup"}, {...TG,senderId:"987654"}, {...TG,senderIsBot:true}, {...TG,chatId:"-123456",senderId:"-123456"} ]) {
      expect(issueTelegramConnectionCode(db,input,NOW).ok).toBe(false);
    }
    expect(db.prepare("SELECT count(*) AS n FROM telegram_connection_codes").get()).toEqual({n:0});
  });

  it("attaches an unowned Telegram identity to the current Discord user without changing membership", () => {
    const db = fresh();
    const user = discordUser(db);
    db.prepare("UPDATE users SET plan='paid',plan_until=? WHERE id=?").run(NOW+3600,user.id);
    expect(consumeTelegramConnectionCode(db,user.id,code(db),NOW+1)).toEqual({ok:true,identity:{providerUserId:"123456",username:"telegram-alice"}});
    expect(getUser(db,user.id)).toMatchObject({tgChatId:"123456",tgUsername:"telegram-alice",plan:"paid",planUntil:NOW+3600});
    expect(getDiscordIdentity(db,user.id)?.providerUserId).toBe("923456789012345678");
    expect(db.prepare("SELECT user_id,provider_user_id FROM user_identities WHERE provider='telegram'").get()).toEqual({user_id:user.id,provider_user_id:"123456"});
    expect(db.prepare("SELECT count(*) AS n FROM users").get()).toEqual({n:1});
  });

  it("burns a consumed code and rejects expiry at the exact TTL boundary", () => {
    const db = fresh();
    const user = discordUser(db);
    const raw = code(db);
    expect(consumeTelegramConnectionCode(db,user.id,raw,NOW+1).ok).toBe(true);
    expect(consumeTelegramConnectionCode(db,user.id,raw,NOW+2)).toEqual({ok:false,reason:"invalid_code"});
    const expired = code(db,NOW+60);
    expect(consumeTelegramConnectionCode(db,user.id,expired,NOW+660)).toEqual({ok:false,reason:"invalid_code"});
  });

  it("a new code invalidates the old one and issuance is limited per private sender", () => {
    const db = fresh();
    const user = discordUser(db);
    const original = code(db);
    expect(issueTelegramConnectionCode(db,TG,NOW+59)).toEqual({ok:false,reason:"rate_limited",retryAfterSec:1});
    const freshCode = code(db,NOW+60);
    expect(consumeTelegramConnectionCode(db,user.id,original,NOW+61)).toEqual({ok:false,reason:"invalid_code"});
    expect(consumeTelegramConnectionCode(db,user.id,freshCode,NOW+61).ok).toBe(true);
    code(db,NOW+120); code(db,NOW+180); code(db,NOW+240);
    expect(issueTelegramConnectionCode(db,TG,NOW+300)).toEqual({ok:false,reason:"rate_limited",retryAfterSec:3300});
    expect(issueTelegramConnectionCode(db,TG,NOW+3600).ok).toBe(true);
  });

  it("never steals another user's Telegram identity or replaces an existing Telegram binding", () => {
    const db = fresh();
    const owner = upsertUserByTgChat(db,{chatId:"123456",username:"existing"},NOW);
    const target = discordUser(db);
    const raw = code(db);
    expect(consumeTelegramConnectionCode(db,target.id,raw,NOW+1)).toEqual({ok:false,reason:"identity_conflict"});
    expect(consumeTelegramConnectionCode(db,target.id,raw,NOW+2)).toEqual({ok:false,reason:"invalid_code"});
    expect(getUser(db,target.id)?.tgChatId).toBeNull();
    expect(getUser(db,owner.id)?.tgUsername).toBe("existing");
    expect(consumeTelegramConnectionCode(db,target.id,code(db,NOW,{...TG,chatId:"444444",senderId:"444444"}),NOW+1).ok).toBe(true);
    expect(consumeTelegramConnectionCode(db,target.id,code(db,NOW,{...TG,chatId:"555555",senderId:"555555"}),NOW+2)).toEqual({ok:false,reason:"identity_conflict"});
    expect(getUser(db,target.id)?.tgChatId).toBe("444444");
  });

  it("bind attempts are rate-limited per user, and a suspended account cannot consume a code", () => {
    const db = fresh();
    const user = discordUser(db);
    const raw = code(db);
    for (let i=0;i<10;i++) expect(consumeTelegramConnectionCode(db,user.id,"wwtg_"+"A".repeat(32),NOW).ok).toBe(false);
    expect(consumeTelegramConnectionCode(db,user.id,raw,NOW)).toEqual({ok:false,reason:"rate_limited",retryAfterSec:600});
    db.prepare("UPDATE users SET status='suspended' WHERE id=?").run(user.id);
    expect(consumeTelegramConnectionCode(db,user.id,raw,NOW+601)).toEqual({ok:false,reason:"not_authenticated"});
    db.prepare("UPDATE users SET status='active' WHERE id=?").run(user.id);
    const replacement=code(db,NOW+601);
    expect(consumeTelegramConnectionCode(db,user.id,replacement,NOW+602).ok).toBe(true);
  });

  it("binding Telegram makes Discord disconnect safe while preserving a remaining login method", () => {
    const db = fresh();
    const user = discordUser(db);
    expect(() => unlinkDiscordIdentity(db,user.id,"923456789012345678")).toThrow("last_login_identity");
    expect(consumeTelegramConnectionCode(db,user.id,code(db),NOW+1).ok).toBe(true);
    unlinkDiscordIdentity(db,user.id,"923456789012345678");
    expect(getDiscordIdentity(db,user.id)).toBeNull();
    expect(getUser(db,user.id)?.tgChatId).toBe("123456");
  });
});
