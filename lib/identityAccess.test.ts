import { afterEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { issueApiKey, verifyApiKey } from "./apiKeys";
import { checkFeedAccess } from "./feedAuth";
import { createDevUser, upsertUserByTgChat } from "./users";
import { setEntitlements } from "./planEntitlements";
import { listActiveWebhooks, makeWebhookChannel, registerWebhook } from "./webhookDelivery";
import type { PushSignalRow } from "./signalPush";

const dbs: DB[] = [];
const NOW = Math.floor(Date.now() / 1000);
function fresh() { const db = openDb(":memory:"); dbs.push(db); return db; }
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

describe("current credential entitlements", () => {
  it("expiry rejects an existing realtime key without revoking it and renewal restores it", () => {
    const db = fresh();
    const user = createDevUser(db, "client", NOW);
    db.prepare("UPDATE users SET plan_until = ? WHERE id = ?").run(NOW + 10, user.id);
    const key = issueApiKey(db, { label: "client", tier: "realtime", ownerUserId: user.id }, NOW);
    expect(verifyApiKey(db, key.key, NOW + 9)?.tier).toBe("realtime");
    expect(verifyApiKey(db, key.key, NOW + 10)).toBeNull();
    expect(db.prepare("SELECT revoked_at FROM api_keys WHERE id = ?").get(key.id)).toEqual({ revoked_at: null });
    db.prepare("UPDATE users SET plan_until = ? WHERE id = ?").run(NOW + 100, user.id);
    expect(verifyApiKey(db, key.key, NOW + 11)?.tier).toBe("realtime");
  });

  it("suspended, missing and ownerless users cannot consume keys", () => {
    const db = fresh();
    const user = createDevUser(db, "client", NOW);
    const key = issueApiKey(db, { label: "client", tier: "realtime", ownerUserId: user.id }, NOW);
    db.prepare("UPDATE users SET status = 'suspended' WHERE id = ?").run(user.id);
    expect(verifyApiKey(db, key.key, NOW)).toBeNull();
    db.prepare("DELETE FROM users WHERE id = ?").run(user.id);
    expect(verifyApiKey(db, key.key, NOW)).toBeNull();
    db.prepare("UPDATE api_keys SET owner_user_id = NULL WHERE id = ?").run(key.id);
    expect(verifyApiKey(db, key.key, NOW)).toBeNull();
    expect(db.prepare("SELECT count(*) AS n FROM users").get()).toEqual({ n: 0 });
  });

  it("configured free key access can only read delayed data", () => {
    const db = fresh();
    const user = upsertUserByTgChat(db, { chatId: "123" }, NOW);
    setEntitlements(db, { free: { keyLimit: 1 } }, NOW);
    const key = issueApiKey(db, { label: "old", tier: "realtime", ownerUserId: user.id }, NOW);
    expect(verifyApiKey(db, key.key, NOW)?.tier).toBe("delayed");
  });

  it("feed respects account suspension while retaining the explicit legacy env token", () => {
    const db = fresh();
    const user = createDevUser(db, "client", NOW);
    const key = issueApiKey(db, { label: "client", tier: "realtime", ownerUserId: user.id }, NOW);
    db.prepare("UPDATE users SET status = 'suspended' WHERE id = ?").run(user.id);
    const req = (token: string) => new Request("https://ww.example/api/signals", { headers: { "x-feed-token": token } });
    expect(checkFeedAccess(req(key.key), db, { NODE_ENV: "production" }).ok).toBe(false);
    expect(checkFeedAccess(req("legacy"), db, { NODE_ENV: "production", SIGNAL_FEED_TOKEN: "legacy" })).toEqual({ ok: true, tier: "realtime" });
  });

  it("webhooks stop at expiry or suspension even when the endpoint remains active", async () => {
    const db = fresh();
    const user = createDevUser(db, "client", NOW);
    const key = issueApiKey(db, { label: "client", tier: "realtime", ownerUserId: user.id }, NOW);
    registerWebhook(db, { apiKeyId: key.id, url: "https://example.test/hook", secret: "test" }, NOW);
    const endpoint = listActiveWebhooks(db)[0];
    expect(endpoint).toBeDefined();
    let sent = 0;
    const channel = makeWebhookChannel(db, endpoint, { fetchFn: async () => { sent++; return new Response("ok"); } });
    db.prepare("UPDATE users SET status = 'suspended' WHERE id = ?").run(user.id);
    expect(listActiveWebhooks(db)).toEqual([]);
    await expect(channel.sendEvent([{} as PushSignalRow], "entry", { category: () => ({category:null,subcategory:null}), strategyName: () => "x", source: () => "x", record: () => null })).rejects.toThrow("webhook_not_authorized");
    expect(sent).toBe(0);
    db.prepare("UPDATE users SET status = 'active', plan_until = ? WHERE id = ?").run(NOW, user.id);
    expect(listActiveWebhooks(db)).toEqual([]);
  });
});
