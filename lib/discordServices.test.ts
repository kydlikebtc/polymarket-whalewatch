import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { initializeIdentitySchema } from "./identitySchema";
import { DISCORD_SERVICES, discordServicesMenu } from "./discordServices";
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
    // the menu is capped at 1,900 characters and the parent page links to its sub-pages.
    const listed = (path: string) => DISCORD_SERVICES.some(s => s.path === path);
    for (const path of paths)
        expect(listed(path) || listed(path.slice(0, path.lastIndexOf("/")) || "/"), path).toBe(true);
    const menu = discordServicesMenu();
    expect(menu).toContain("摘要");
    expect(menu).toContain("页面入口");
    expect(menu).toContain("/accumulation");
});
it("page entries take one line each in their own section; bot-answered services keep the command", () => {
    const menu = discordServicesMenu();
    const lines = menu.split("\n");
    const at = lines.indexOf("**页面入口**");
    expect(at).toBeGreaterThan(0);
    const pages = DISCORD_SERVICES.filter(s => s.mode === "link");
    expect(lines.slice(at + 1)).toEqual(pages.map(s => `${s.label} https://example.com${s.path}`));
    expect(menu).toContain("/scan · 大单流（摘要）\nhttps://example.com/trades");
    expect(menu).toContain("/accumulation · 拆单累计（缓存摘要）\nhttps://example.com/accumulation");
    expect(menu).not.toContain("（页面入口）");
});
it("the services menu fits the 1,900-character reply with an origin as long as production's", () => {
    // The reply is cut at 1,900 characters (lib/discordInteractions.ts); the production origin is 29.
    vi.stubEnv("PUBLIC_URL", "https://" + "w".repeat(21));
    expect(discordServicesMenu().length).toBeLessThanOrEqual(1900);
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
