import { afterEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { initializeIdentitySchema } from "./identitySchema";
import { getDiscordIdentity } from "./userIdentities";
import { upsertUserByTgChat } from "./users";
import { issueSession } from "./sessions";
import { completeDiscordOAuth, getDiscordOAuthStatus, startDiscordOAuth } from "./discordOAuth";

const NOW = 1_800_000_000;
const ENV = { DISCORD_APPLICATION_ID: "123456789012345678", DISCORD_CLIENT_SECRET: "test-secret", PUBLIC_URL: "https://ww.example" };
const dbs: DB[] = [];
function fresh() { const db = openDb(":memory:"); dbs.push(db); initializeIdentitySchema(db); return db; }
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });
const fakeDiscord: typeof fetch = async (input, init) => {
  if (String(input) === "https://discord.com/api/oauth2/token") {
    const form = new URLSearchParams(String(init?.body));
    if (form.get("code") !== "valid-code" || form.get("redirect_uri") !== "https://ww.example/api/auth/discord/callback") return new Response("bad request", { status: 400 });
    return Response.json({ access_token: "access-secret", token_type: "Bearer", scope: "identify", expires_in: 600 });
  }
  if (String(input) === "https://discord.com/api/v10/users/@me" && new Headers(init?.headers).get("authorization") === "Bearer access-secret") {
    return Response.json({ id: "923456789012345678", username: "alice", global_name: "Alice" });
  }
  throw new Error("unexpected external request");
};

// These cases catch CSRF, replay and confusing login with account linking.
describe("Discord OAuth", () => {
  it("unconfigured status names missing settings without revealing secrets", () => {
    expect(getDiscordOAuthStatus({})).toEqual({ configured: false, missing: ["DISCORD_APPLICATION_ID", "DISCORD_CLIENT_SECRET", "PUBLIC_URL"] });
    expect(getDiscordOAuthStatus(ENV)).toEqual({ configured: true, missing: [] });
    expect(() => startDiscordOAuth(fresh(), { mode: "login", sessionToken: "" }, {}, NOW)).toThrow("not_configured");
  });

  it("authorization requests only identity access and use configured callback origin", () => {
    const pending = startDiscordOAuth(fresh(), { mode: "login", sessionToken: "" }, ENV, NOW);
    const url = new URL(pending.authorizationUrl);
    expect(url.origin + url.pathname).toBe("https://discord.com/oauth2/authorize");
    expect(url.searchParams.get("scope")).toBe("identify");
    expect(url.searchParams.get("redirect_uri")).toBe("https://ww.example/api/auth/discord/callback");
    expect(url.searchParams.get("state")).toBe(pending.state);
    expect(pending.cookieBinding).not.toBe(pending.state);
  });

  it("a copied callback without the initiating cookie cannot log in, and state works only once", async () => {
    const db = fresh();
    const pending = startDiscordOAuth(db, { mode: "login", sessionToken: "" }, ENV, NOW);
    const callback = { ...pending, code: "valid-code", sessionToken: "" };
    await expect(completeDiscordOAuth(db, { ...callback, cookieBinding: "attacker" }, ENV, { nowSec: NOW + 1, fetchFn: fakeDiscord })).rejects.toThrow("invalid_state");
    const result = await completeDiscordOAuth(db, callback, ENV, { nowSec: NOW + 2, fetchFn: fakeDiscord });
    expect(result).toMatchObject({ mode: "login", user: { plan: "free", tgChatId: null } });
    await expect(completeDiscordOAuth(db, callback, ENV, { nowSec: NOW + 3, fetchFn: fakeDiscord })).rejects.toThrow("invalid_state");
    expect(db.prepare("SELECT count(*) AS n FROM users").get()).toEqual({ n: 1 });
  });

  it("linking requires the same still-active initiating session, even for the same user", async () => {
    const db = fresh();
    const user = upsertUserByTgChat(db, { chatId: "123" }, NOW);
    const token = issueSession(db, user.id, NOW);
    const pending = startDiscordOAuth(db, { mode: "link", sessionToken: token }, ENV, NOW);
    const replacement = issueSession(db, user.id, NOW);
    await expect(completeDiscordOAuth(db, { ...pending, code: "valid-code", sessionToken: replacement }, ENV, { nowSec: NOW + 1, fetchFn: fakeDiscord })).rejects.toThrow("invalid_state");
    const result = await completeDiscordOAuth(db, { ...pending, code: "valid-code", sessionToken: token }, ENV, { nowSec: NOW + 2, fetchFn: fakeDiscord });
    expect(result.user.id).toBe(user.id);
    expect(getDiscordIdentity(db, user.id)?.providerUserId).toBe("923456789012345678");
  });

  it("login cannot silently bind to a browser session that appears during OAuth", async () => {
    const db = fresh();
    const pending = startDiscordOAuth(db, { mode: "login", sessionToken: "" }, ENV, NOW);
    const user = upsertUserByTgChat(db, { chatId: "123" }, NOW);
    const token = issueSession(db, user.id, NOW);
    expect(() => startDiscordOAuth(db, { mode: "login", sessionToken: token }, ENV, NOW)).toThrow("already_logged_in");
    await expect(completeDiscordOAuth(db, { ...pending, code: "valid-code", sessionToken: token }, ENV, { nowSec: NOW + 1, fetchFn: fakeDiscord })).rejects.toThrow("invalid_state");
    expect(getDiscordIdentity(db, user.id)).toBeNull();
  });

  it("expired states and suspended linking sessions are rejected", async () => {
    const db = fresh();
    const expired = startDiscordOAuth(db, { mode: "login", sessionToken: "" }, ENV, NOW);
    await expect(completeDiscordOAuth(db, { ...expired, code: "valid-code", sessionToken: "" }, ENV, { nowSec: NOW + 601, fetchFn: fakeDiscord })).rejects.toThrow("invalid_state");
    const user = upsertUserByTgChat(db, { chatId: "123" }, NOW);
    const token = issueSession(db, user.id, NOW);
    const pending = startDiscordOAuth(db, { mode: "link", sessionToken: token }, ENV, NOW);
    db.prepare("UPDATE users SET status = 'suspended' WHERE id = ?").run(user.id);
    await expect(completeDiscordOAuth(db, { ...pending, code: "valid-code", sessionToken: token }, ENV, { nowSec: NOW + 1, fetchFn: fakeDiscord })).rejects.toThrow("invalid_state");
  });

  it("rejects malformed Discord IDs before creating an identity", async () => {
    const db = fresh();
    const pending = startDiscordOAuth(db, { mode: "login", sessionToken: "" }, ENV, NOW);
    await expect(completeDiscordOAuth(db, { ...pending, code: "valid-code", sessionToken: "" }, ENV, { nowSec: NOW + 1, fetchFn: async (input, init) => {
      if (String(input).endsWith("/users/@me")) return Response.json({id:"12345",username:"invalid"});
      return fakeDiscord(input, init);
    } })).rejects.toThrow("oauth_exchange_failed");
    expect(db.prepare("SELECT count(*) AS n FROM users").get()).toEqual({n:0});
  });

  it("exchange failure consumes state and never returns an upstream secret", async () => {
    const db = fresh();
    const pending = startDiscordOAuth(db, { mode: "login", sessionToken: "" }, ENV, NOW);
    const callback = { ...pending, code: "valid-code", sessionToken: "" };
    await expect(completeDiscordOAuth(db, callback, ENV, { nowSec: NOW + 1, fetchFn: async () => new Response("leaked-secret", { status: 400 }) })).rejects.toThrow("oauth_exchange_failed");
    await expect(completeDiscordOAuth(db, callback, ENV, { nowSec: NOW + 2, fetchFn: fakeDiscord })).rejects.toThrow("invalid_state");
    expect(db.prepare("SELECT count(*) AS n FROM users").get()).toEqual({ n: 0 });
  });
});
