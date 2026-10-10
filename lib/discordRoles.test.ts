import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { initializeIdentitySchema } from "./identitySchema";
import { initializeDiscordSchema } from "./discordSchema";
import { setDiscordSettings } from "./discordConfig";
import { syncDiscordRoles, revokeDiscordMemberAccess, resetDiscordMemberAccess } from "./discordRoles";
const GUILD = "123456789012345678", ROLE = "223456789012345678", DEV = "323456789012345678", USER = "423456789012345678", NOW = 1792000000;
let db: DB;
beforeEach(() => { db = openDb(":memory:"); initializeIdentitySchema(db); initializeDiscordSchema(db); vi.stubEnv("DISCORD_GUILD_ID", GUILD); vi.stubEnv("DISCORD_BOT_TOKEN", "secret"); setDiscordSettings(db, { enabled: true, memberRoleId: ROLE, devRoleId: DEV }); db.prepare("INSERT INTO users(id,plan,status,created_at,plan_until) VALUES(1,'paid','active',?,?)").run(NOW - 1, NOW + 60); db.prepare("INSERT INTO user_identities(user_id,provider,provider_user_id,created_at,updated_at) VALUES(1,'discord',?,?,?)").run(USER, NOW - 1, NOW - 1); });
afterEach(() => { db.close(); vi.unstubAllEnvs(); });
function guild() { const roles = new Set<string>(); const calls: string[] = []; const fetchFn = (async (url: any, init: any) => { const path = String(url); calls.push(`${init.method} ${path}`); if (path.endsWith(`/guilds/${GUILD}/roles`))
    return Response.json([{ id: ROLE, permissions: "0", managed: false }, { id: DEV, permissions: "0", managed: false }]); if (init.method === "GET")
    return Response.json({ roles: [...roles] }); const role = path.split("/").pop()!; if (init.method === "PUT")
    roles.add(role); if (init.method === "DELETE")
    roles.delete(role); return new Response(null, { status: 204 }); }) as typeof fetch; return { roles, calls, fetchFn }; }
it("adds current membership then withdraws it exactly at expiry and after unlink", async () => {
    const g = guild();
    await syncDiscordRoles(db, { nowSec: NOW, fetchFn: g.fetchFn });
    expect([...g.roles]).toEqual([ROLE]);
    await syncDiscordRoles(db, { nowSec: NOW + 60, fetchFn: g.fetchFn });
    expect(g.roles.size).toBe(0);
    db.prepare("UPDATE users SET plan_until=NULL").run();
    await syncDiscordRoles(db, { nowSec: NOW + 121, fetchFn: g.fetchFn });
    expect(g.roles.has(ROLE)).toBe(true);
    db.prepare("DELETE FROM user_identities WHERE provider='discord'").run();
    await syncDiscordRoles(db, { nowSec: NOW + 182, fetchFn: g.fetchFn });
    expect(g.roles.size).toBe(0);
});
it("suspension removes member and dev roles regardless of stored paid plan", async () => {
    const g = guild();
    g.roles.add(ROLE);
    g.roles.add(DEV);
    db.prepare("UPDATE users SET status='suspended'").run();
    await syncDiscordRoles(db, { nowSec: NOW, fetchFn: g.fetchFn });
    expect(g.roles.size).toBe(0);
});
it("durable unlink suppression prevents regrant until an explicit new link resets it", async () => {
    db.prepare("UPDATE users SET plan_until=NULL").run();
    const g = guild();
    g.roles.add(ROLE);
    await revokeDiscordMemberAccess(db, USER, { fetchFn: g.fetchFn });
    expect(g.roles.size).toBe(0);
    await syncDiscordRoles(db, { nowSec: NOW + 500, fetchFn: g.fetchFn, force: true });
    expect(g.roles.size).toBe(0);
    resetDiscordMemberAccess(db, USER);
    await syncDiscordRoles(db, { nowSec: NOW + 501, fetchFn: g.fetchFn, force: true });
    expect(g.roles.has(ROLE)).toBe(true);
});
it("never grants a configured role with global administrative permissions", async () => {
    const g = guild();
    const fetchFn = (async (u: any, i: any) => String(u).endsWith(`/guilds/${GUILD}/roles`) ? Response.json([{ id: ROLE, permissions: "8", managed: false }, { id: DEV, permissions: "0", managed: false }]) : g.fetchFn(u, i)) as typeof fetch;
    await syncDiscordRoles(db, { nowSec: NOW, fetchFn });
    expect(g.roles.size).toBe(0);
    expect(db.prepare("SELECT status FROM discord_role_sync").get()).toEqual({ status: "failed" });
});
it("withdraws an expired role when a previous member lookup crosses the expiry boundary", async () => {
    const second = "523456789012345678";
    db.prepare("INSERT INTO users(id,plan,status,created_at,plan_until) VALUES(2,'paid','active',?,?)").run(NOW, NOW + 2);
    db.prepare("INSERT INTO user_identities(user_id,provider,provider_user_id,created_at,updated_at) VALUES(2,'discord',?,?,?)").run(second, NOW, NOW);
    let current = NOW;
    const removed: string[] = [];
    const fetchFn = (async (url: any, init: any) => {
        const path = String(url);
        if (path.endsWith(`/members/${USER}`)) {
            current = NOW + 10;
            return Response.json({ roles: [ROLE] });
        }
        if (path.endsWith(`/members/${second}`)) return Response.json({ roles: [ROLE] });
        if (path.endsWith(`/guilds/${GUILD}/roles`)) return Response.json([{ id: ROLE, permissions: "0" }]);
        if (init.method === "DELETE") removed.push(path);
        return new Response(null, { status: 204 });
    }) as typeof fetch;
    await syncDiscordRoles(db, { clock: () => current, fetchFn });
    expect(removed).toContain(`https://discord.com/api/v10/guilds/${GUILD}/members/${second}/roles/${ROLE}`);
});
it("compensates for expiry while a role grant is in flight", async () => {
    db.prepare("UPDATE users SET plan_until=?").run(NOW + 2);
    let current = NOW;
    const g = guild();
    const fetchFn = (async (url: any, init: any) => {
        const response = await g.fetchFn(url, init);
        if (init.method === "PUT") current = NOW + 10;
        return response;
    }) as typeof fetch;
    await syncDiscordRoles(db, { clock: () => current, fetchFn });
    expect(g.roles.size).toBe(0);
});
it("removes an existing role if membership expires during the role catalog request", async () => {
    db.prepare("UPDATE users SET plan_until=?").run(NOW + 2);
    let current = NOW;
    const g = guild();
    g.roles.add(ROLE);
    const fetchFn = (async (url: any, init: any) => {
        const response = await g.fetchFn(url, init);
        if (String(url).endsWith(`/guilds/${GUILD}/roles`)) current = NOW + 10;
        return response;
    }) as typeof fetch;
    await syncDiscordRoles(db, { clock: () => current, fetchFn });
    expect(g.roles.size).toBe(0);
});
it("limits a cycle to 25 members and lets the remaining member run first next cycle", async () => {
    db.prepare("UPDATE users SET plan='free'").run();
    for (let i = 2; i <= 26; i++) {
        const id = String(BigInt(USER) + BigInt(i));
        db.prepare("INSERT INTO users(id,plan,status,created_at) VALUES(?,'free','active',?)").run(i, NOW);
        db.prepare("INSERT INTO user_identities(user_id,provider,provider_user_id,created_at,updated_at) VALUES(?,'discord',?,?,?)").run(i, id, NOW, NOW);
    }
    const g = guild();
    expect(await syncDiscordRoles(db, { nowSec: NOW, fetchFn: g.fetchFn })).toBe(25);
    expect(await syncDiscordRoles(db, { nowSec: NOW + 1, fetchFn: g.fetchFn })).toBe(1);
});
