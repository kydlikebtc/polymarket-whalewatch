import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { initializeDiscordSchema } from "./discordSchema";
import { setupDiscordGuild, assertDiscordTargetAccess, type DiscordChannel } from "./discordSetup";
import { getDiscordSettings, listDiscordRoutes, listDiscordTargets } from "./discordConfig";
const GUILD = "123456789012345678", BOT = "223456789012345678", APP = "323456789012345678";
let db: DB;
beforeEach(() => { db = openDb(":memory:"); initializeDiscordSchema(db); vi.stubEnv("DISCORD_GUILD_ID", GUILD); vi.stubEnv("DISCORD_APPLICATION_ID", APP); vi.stubEnv("DISCORD_BOT_TOKEN", "private-secret"); vi.stubEnv("PUBLIC_URL", "https://example.com"); });
afterEach(() => { db.close(); vi.unstubAllEnvs(); });
function simulatedDiscord() {
    const roles: any[] = [], channels: DiscordChannel[] = [], messages: any[] = [], commands: any[] = [];
    let seq = 423456789012345678n;
    const id = () => String(seq++);
    const fetchFn = (async (url: any, init: any) => {
        const path = String(url).replace("https://discord.com/api/v10", "");
        const b = init.body ? JSON.parse(init.body) : null;
        if (path === "/users/@me")
            return Response.json({ id: BOT });
        if (path === `/guilds/${GUILD}/roles`) {
            if (init.method === "GET")
                return Response.json(roles);
            const r = { id: id(), managed: false, ...b };
            roles.push(r);
            return Response.json(r);
        }
        if (path === `/guilds/${GUILD}/channels`) {
            if (init.method === "GET")
                return Response.json(channels);
            const c = { id: id(), guild_id: GUILD, ...b };
            channels.push(c);
            return Response.json(c);
        }
        if (path.includes("/commands")) {
            commands.splice(0, commands.length, ...b);
            return Response.json(commands.map(c => ({ id: id(), ...c })));
        }
        const match = path.match(/^\/channels\/(\d+)(?:\/messages(?:\/(\d+))?)?$/);
        if (!match)
            throw new Error(`unexpected API ${path}`);
        const channel = channels.find(c => c.id === match[1]);
        if (!channel)
            return Response.json({ code: 10003 }, { status: 404 });
        if (path.includes("/messages")) {
            if (init.method === "GET")
                return Response.json(messages.filter(m => m.channel_id === channel.id));
            if (init.method === "PATCH") {
                const m = messages.find(m => m.id === match[2]);
                if (!m)
                    return Response.json({ code: 10008 }, { status: 404 });
                Object.assign(m, b);
                return Response.json(m);
            }
            const m = { id: id(), channel_id: channel.id, author: { id: BOT }, ...b };
            messages.push(m);
            return Response.json(m);
        }
        if (init.method === "PATCH")
            Object.assign(channel, b);
        return Response.json(channel);
    }) as typeof fetch;
    return { roles, channels, messages, commands, fetchFn };
}
it("repeated apply converges to one resource set and every private channel has explicit closed permissions", async () => {
    const api = simulatedDiscord();
    await setupDiscordGuild(db, { apply: true, nowSec: 1792000000, fetchFn: api.fetchFn });
    const counts = [api.roles.length, api.channels.length, api.messages.length, listDiscordTargets(db).length, listDiscordRoutes(db).length];
    await setupDiscordGuild(db, { apply: true, nowSec: 1792000060, fetchFn: api.fetchFn });
    expect([api.roles.length, api.channels.length, api.messages.length, listDiscordTargets(db).length, listDiscordRoutes(db).length]).toEqual(counts);
    expect(api.roles).toHaveLength(3);
    expect(api.commands.map(c => c.name)).toContain("services");
    expect(api.commands.map(c => c.name)).toContain("research");
    expect(api.messages).toHaveLength(1);
    expect(getDiscordSettings(db).enabled).toBe(false);
    // 聪明钱动向、全站总览和日榜在同一个频道,路由建成暂停的(新能力默认关)。
    const pulseTarget = listDiscordTargets(db).find(t => t.label === "每日简报")!;
    expect(listDiscordRoutes(db).filter(r => r.targetId === pulseTarget.id).map(r => [r.kind, r.enabled])).toEqual([["pulse", true], ["moves", false], ["overview", false]]);
    for (const target of listDiscordTargets(db).filter(t => t.audience === "member"))
        await expect(assertDiscordTargetAccess(db, target, { fetchFn: api.fetchFn })).resolves.toBeUndefined();
    const ops = api.channels.find(c => c.name === "系统告警")!;
    expect(ops.permission_overwrites?.find(o => o.id === GUILD)?.deny).toBe("3072");
    expect(ops.permission_overwrites?.some(o => o.id === getDiscordSettings(db).memberRoleId)).toBe(false);
});
it("repairs a changed private overwrite on apply and preserves explicit operator route settings", async () => {
    const api = simulatedDiscord();
    await setupDiscordGuild(db, { apply: true, fetchFn: api.fetchFn });
    const privateTarget = listDiscordTargets(db).find(t => t.audience === "member")!;
    api.channels.find(c => c.id === privateTarget.channelId)!.permission_overwrites = [];
    db.prepare("UPDATE discord_routes SET enabled=0,min_usd=98765 WHERE target_id=?").run(privateTarget.id);
    await setupDiscordGuild(db, { apply: true, fetchFn: api.fetchFn });
    await expect(assertDiscordTargetAccess(db, privateTarget, { fetchFn: api.fetchFn })).resolves.toBeUndefined();
    expect(listDiscordRoutes(db).find(r => r.targetId === privateTarget.id)).toMatchObject({ enabled: false, minUsd: 98765 });
});
it("recovers the member panel after a successful POST was not recorded locally", async () => {
    const api = simulatedDiscord();
    await setupDiscordGuild(db, { apply: true, fetchFn: api.fetchFn });
    db.prepare("DELETE FROM discord_resources WHERE resource_key='member-panel'").run();
    await setupDiscordGuild(db, { apply: true, fetchFn: api.fetchFn });
    expect(api.messages).toHaveLength(1);
});
