import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { initializeIdentitySchema } from "./identitySchema";
import { DISCORD_EMBEDS_TOTAL_MAX, DISCORD_FIELD_MAX, DISCORD_SERVICE_GROUPS, DISCORD_SERVICES, discordServicesMenu, embedLength } from "./discordServices";
import { handleDiscordInteraction } from "./discordInteractions";
import { DISCORD_COMMANDS } from "./discordSetup";
import { runDiscordQuery } from "./discordQueries";
import { NAV } from "../app/nav";
import { resetRateLimiter } from "./apiGuard";
const NOW = 1792000000, USER = "123456789012345678";
let db: DB;
beforeEach(() => { db = openDb(":memory:"); initializeIdentitySchema(db); resetRateLimiter(); vi.stubEnv("PUBLIC_URL", "https://example.com"); db.prepare("INSERT INTO users(id,plan,status,created_at) VALUES(1,'paid','active',?)").run(NOW); db.prepare("INSERT INTO user_identities(user_id,provider,provider_user_id,created_at,updated_at) VALUES(1,'discord',?,?,?)").run(USER, NOW, NOW); });
afterEach(() => { db.close(); vi.unstubAllEnvs(); resetRateLimiter(); });
it("every primary website service can be located from the services menu", () => {
    const paths = NAV.flatMap(e => "items" in e ? e.items.map(i => i.href) : [e.href]);
    // A sub-page counts as located when its parent page is in the menu (/perps/funding under /perps):
    // the parent page links to its sub-pages.
    const listed = (path: string) => DISCORD_SERVICES.some(s => s.path === path);
    for (const path of paths)
        expect(listed(path) || listed(path.slice(0, path.lastIndexOf("/")) || "/"), path).toBe(true);
    const { content, embeds } = discordServicesMenu();
    expect(content).toContain("摘要");
    expect(content).toContain("/accumulation");
    expect(embeds[0].title).toBe("页面入口");
});
it("each entry sits in the same group as on the site navigation", () => {
    const groupOf = new Map<string, string>();
    for (const e of NAV) {
        if ("items" in e) for (const i of e.items) groupOf.set(i.href, e.label);
        else groupOf.set(e.href, e.label);
    }
    for (const s of DISCORD_SERVICES) {
        const path = s.path.split("?")[0];
        const navGroup = groupOf.get(path);
        if (navGroup) expect(s.group, s.path).toBe(navGroup);
        expect(DISCORD_SERVICE_GROUPS as readonly string[]).toContain(s.group);
    }
});
it("bot-answered services keep the command in the text; page entries are masked links in one embed by group", () => {
    const { content, embeds } = discordServicesMenu();
    expect(content).toContain("/scan · 大单流（摘要）\nhttps://example.com/trades");
    expect(content).toContain("/accumulation · 拆单累计（缓存摘要）\nhttps://example.com/accumulation");
    expect(content).toContain("/disagreement · 聪明钱分歧（缓存摘要）");
    expect(content).not.toContain("（页面入口）");
    expect(embeds).toHaveLength(1);
    const fields = embeds[0].fields!;
    // 分组按网站导航的顺序，没有页面入口的组不出现。
    expect(fields.map(f => f.name)).toEqual(DISCORD_SERVICE_GROUPS.filter(g => DISCORD_SERVICES.some(s => s.mode === "link" && s.group === g)));
    const pages = DISCORD_SERVICES.filter(s => s.mode === "link");
    const linked = fields.flatMap(f => [...f.value.matchAll(/\[([^\]]+)\]\((https:[^)]+)\)/g)].map(m => [m[1], m[2]]));
    expect(linked).toHaveLength(pages.length);
    for (const s of pages) expect(linked).toContainEqual([s.label, `https://example.com${s.path}`]);
    expect(fields.find(f => f.name === "帮助")!.value).toContain("[功能说明书](https://example.com/guide)");
});
it("the text fits the 1,900-character reply and the embed fits Discord's limits with an origin as long as production's", () => {
    // The reply text is cut at 1,900 characters (lib/discordInteractions.ts); the production origin is 29.
    vi.stubEnv("PUBLIC_URL", "https://" + "w".repeat(21));
    const { content, embeds } = discordServicesMenu();
    expect(content.length).toBeLessThanOrEqual(1900);
    expect(embeds.reduce((n, e) => n + embedLength(e), 0)).toBeLessThanOrEqual(DISCORD_EMBEDS_TOTAL_MAX);
    for (const f of embeds[0].fields!) expect(f.value.length, f.name).toBeLessThanOrEqual(DISCORD_FIELD_MAX);
});
it("the /services interaction replies privately with the text and the embed", () => {
    vi.stubEnv("DISCORD_APPLICATION_ID", "111111111111111111");
    const r = handleDiscordInteraction(db, { id: "222222222222222222", application_id: "111111111111111111", type: 2, user: { id: USER }, data: { name: "services" } }, NOW);
    expect(r.type).toBe(4);
    expect(r.data?.flags).toBe(64);
    expect(r.data?.content).toContain("WhaleWatch 服务菜单");
    expect(r.data?.embeds?.[0].fields?.length).toBeGreaterThan(3);
});
it("registers all requested service commands and makes self-test address optional", () => {
    const names = DISCORD_COMMANDS.map(c => c.name);
    expect(names).toEqual(expect.arrayContaining(["services", "scan", "consensus", "smart", "accumulation", "disagreement", "selftest", "research", "pulse"]));
    const self = DISCORD_COMMANDS.find(c => c.name === "selftest") as any;
    expect(self.options[0].required).toBe(false);
});
it("deep services show honest partial-cache coverage and a real page when no cached market exists", async () => {
    expect(await runDiscordQuery(db, USER, "accumulation", {}, NOW)).toContain("页面入口");
    expect(await runDiscordQuery(db, USER, "disagreement", {}, NOW)).toContain("/consensus?view=disagreement");
    expect(await runDiscordQuery(db, USER, "selftest", {}, NOW)).toContain("页面入口");
    expect(await runDiscordQuery(db, USER, "selftest", { address: "0x" + "1".repeat(40) }, NOW)).toContain("暂无缓存");
});
it("scan summarizes actual stored trades and never invents an unobserved latest price", async () => {
    db.prepare("INSERT INTO alerts(type,dedup_key,payload,created_at) VALUES('large','t',?,?)").run(JSON.stringify({ title: "Observed market", size: 100000, price: 0.5, outcome: "Yes", side: "BUY" }), NOW - 1);
    const reply = await runDiscordQuery(db, USER, "scan", {}, NOW);
    expect(reply).toContain("Observed market");
    expect(reply).toContain("50,000");
    expect(reply).toContain("告警台账摘要");
});
