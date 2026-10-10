import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { initializeIdentitySchema } from "./identitySchema";
import { initializeDiscordSchema } from "./discordSchema";
import { handleDiscordInteraction } from "./discordInteractions";
import { processDiscordQueries, runDiscordQuery } from "./discordQueries";
import { setDiscordSettings } from "./discordConfig";
import { runDiscordCycle } from "./discordDelivery";
import { rateLimit, resetRateLimiter } from "./apiGuard";
const USER = "123456789012345678", APP = "223456789012345678", GUILD = "323456789012345678", NOW = 1792000000;
let db: DB;
beforeEach(() => { db = openDb(":memory:"); initializeIdentitySchema(db); initializeDiscordSchema(db); resetRateLimiter(); vi.stubEnv("DISCORD_GUILD_ID", GUILD); vi.stubEnv("DISCORD_APPLICATION_ID", APP); vi.stubEnv("PUBLIC_URL", "https://example.com"); setDiscordSettings(db, { enabled: true }); db.prepare("INSERT INTO users(id,plan,status,created_at) VALUES(1,'paid','active',?)").run(NOW); db.prepare("INSERT INTO user_identities(user_id,provider,provider_user_id,created_at,updated_at) VALUES(1,'discord',?,?,?)").run(USER, NOW, NOW); });
afterEach(() => { db.close(); vi.unstubAllEnvs(); resetRateLimiter(); });
const input = (name: string) => ({ id: "423456789012345678", application_id: APP, type: 2, token: "private-interaction-token", guild_id: GUILD, member: { user: { id: USER } }, data: { name } });
it("defers a local query privately, persists it once and deletes the interaction token after editing", async () => {
    const first = handleDiscordInteraction(db, input("record"), NOW);
    expect(first).toEqual({ type: 5, data: { flags: 64 } });
    expect(handleDiscordInteraction(db, input("record"), NOW)).toEqual(first);
    expect((db.prepare("SELECT COUNT(*) AS n FROM discord_queries").get() as any).n).toBe(1);
    const bodies: any[] = [];
    const fetchFn = (async (_u: any, init: any) => { bodies.push(JSON.parse(init.body)); return Response.json({ id: "message" }); }) as typeof fetch;
    expect(await processDiscordQueries(db, { nowSec: NOW, fetchFn })).toBe(1);
    expect(bodies[0].content).toContain("公开发布记录");
    expect(bodies[0].allowed_mentions).toEqual({ parse: [] });
    expect(db.prepare("SELECT token,status FROM discord_queries").get()).toEqual({ token: null, status: "sent" });
});
it("suspended users cannot execute an already queued query", async () => {
    handleDiscordInteraction(db, input("record"), NOW);
    db.prepare("UPDATE users SET status='suspended'").run();
    let content = "";
    await processDiscordQueries(db, { nowSec: NOW, fetchFn: (async (_u: any, i: any) => { content = JSON.parse(i.body).content; return Response.json({}); }) as typeof fetch });
    expect(content).toContain("已暂停");
    expect(content).not.toContain("公开发布记录");
});
it("uses the same wallet-profile user budget as the website before any upstream work", async () => {
    rateLimit("wallet-profile:user:1", 240, 60000, NOW * 1000, 240);
    expect(await runDiscordQuery(db, USER, "wallet", { address: "0x" + "1".repeat(40) }, NOW)).toContain("预算已用完");
});
it("expired plans receive a delayed strategy view immediately without waiting for role removal", async () => {
    db.prepare("UPDATE users SET plan_until=?").run(NOW);
    expect(await runDiscordQuery(db, USER, "strategy", {}, NOW)).toContain("延迟 30 分钟");
});
it("disabled service does not queue a query that no worker can complete", () => {
    setDiscordSettings(db, { enabled: false });
    const reply = handleDiscordInteraction(db, input("record"), NOW);
    expect(reply.type).toBe(4);
    expect(reply.data?.content).toContain("未启用");
    expect((db.prepare("SELECT COUNT(*) AS n FROM discord_queries").get() as any).n).toBe(0);
});
it("a cached paid strategy result is recomputed after expiry before a retry is sent", async () => {
    handleDiscordInteraction(db, input("strategy"), NOW);
    db.prepare("UPDATE discord_queries SET result_content='old realtime details'").run();
    db.prepare("UPDATE users SET plan_until=?").run(NOW);
    let content = "";
    await processDiscordQueries(db, { nowSec: NOW, fetchFn: (async (_u: any, i: any) => { content = JSON.parse(i.body).content; return Response.json({}); }) as typeof fetch });
    expect(content).toContain("延迟 30 分钟");
    expect(content).not.toContain("old realtime details");
});
it("an interaction reply can complete while a slow guild role lookup is still pending", async () => {
    vi.stubEnv("DISCORD_BOT_TOKEN", "secret");
    setDiscordSettings(db, { memberRoleId: "523456789012345678" });
    handleDiscordInteraction(db, input("record"), NOW);
    const events: string[] = [];
    const fetchFn = (async (u: any, i: any) => {
        if (String(u).includes("/webhooks/")) {
            events.push("reply");
            return Response.json({});
        }
        if (String(u).endsWith(`/members/${USER}`)) {
            await new Promise(r => setTimeout(r, 25));
            events.push("member-read");
            return Response.json({ roles: [] });
        }
        if (i.method === "GET")
            return Response.json([{ id: "523456789012345678", permissions: "0", managed: false }]);
        return new Response(null, { status: 204 });
    }) as typeof fetch;
    await runDiscordCycle(db, { nowSec: NOW, fetchFn });
    expect(events.indexOf("reply")).toBeLessThan(events.indexOf("member-read"));
});
it("uses current entitlement time for each query after an earlier reply awaited", async () => {
    db.prepare("UPDATE users SET plan_until=?").run(NOW + 2);
    handleDiscordInteraction(db, input("record"), NOW);
    handleDiscordInteraction(db, { ...input("scan"), id: "723456789012345678" }, NOW);
    let current = NOW;
    const contents: string[] = [];
    await processDiscordQueries(db, { clock: () => current, fetchFn: (async (_u: any, i: any) => {
        contents.push(JSON.parse(i.body).content);
        current = NOW + 10;
        return Response.json({});
    }) as typeof fetch });
    expect(contents).toHaveLength(2);
    expect(contents[1]).toContain("延迟 30 分钟");
});
it("recomputes sensitive output if the plan expires while a query is being computed", async () => {
    db.prepare("UPDATE users SET plan_until=?").run(NOW + 2);
    handleDiscordInteraction(db, input("scan"), NOW);
    let current = NOW;
    let content = "";
    const pending = processDiscordQueries(db, { clock: () => current, fetchFn: (async (_u: any, i: any) => {
        content = JSON.parse(i.body).content;
        return Response.json({});
    }) as typeof fetch });
    current = NOW + 10;
    await pending;
    expect(content).toContain("延迟 30 分钟");
});
