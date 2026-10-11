import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateKeyPairSync, sign } from "crypto";
import { openDb, type DB } from "./db";
import { initializeDiscordSchema } from "./discordSchema";
import { verifyDiscordSignature, handleDiscordInteraction } from "./discordInteractions";
import { DiscordApiError, sendDiscordDirectMessage } from "./discordClient";
import { getDiscordSettings, setDiscordSettings, upsertDiscordTarget, upsertDiscordRoute } from "./discordConfig";
import { listDiscordEvents } from "./discordEvents";
import { enqueueDiscordEvents, processDiscordDeliveries, runDiscordCycle } from "./discordDelivery";
import { setupDiscordGuild } from "./discordSetup";
import { beat } from "./heartbeat";
import { backfillSignalSettlement } from "./strategySignals";
const NOW = 1792000000;
const GUILD = "123456789012345678";
const CHANNEL = "223456789012345678";
const APP = "323456789012345678";
const ROLE = "423456789012345678";
let db: DB;
beforeEach(() => {
    db = openDb(":memory:");
    initializeDiscordSchema(db);
    beat(db, "alert", NOW);
    vi.stubEnv("DISCORD_APPLICATION_ID", APP);
    vi.stubEnv("DISCORD_GUILD_ID", GUILD);
    vi.stubEnv("DISCORD_BOT_TOKEN", "never-print-this-token");
    vi.stubEnv("PUBLIC_URL", "https://example.com");
});
afterEach(() => { db.close(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
function target(audience: "public" | "member" = "member", delaySec = 0) {
    setDiscordSettings(db, { enabled: true, memberRoleId: ROLE });
    const id = upsertDiscordTarget(db, { label: "Signals", guildId: GUILD, channelId: CHANNEL, audience }, NOW);
    upsertDiscordRoute(db, { targetId: id, kind: "large", delaySec, minUsd: 1000 }, NOW);
    return id;
}
function insertAlert(ts: number, payload: unknown = { title: "Market", size: 10000, price: 0.5, conditionId: "0x" + "a".repeat(64) }) {
    db.prepare("INSERT INTO alerts(type,dedup_key,payload,created_at) VALUES ('large',?,?,?)").run(`trade:${ts}`, JSON.stringify(payload), ts);
}
function responder(status = 200, body: unknown = { id: "923456789012345678" }) {
    const sent: any[] = [];
    const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
        const path = String(url);
        if (init?.method === "GET" && path.endsWith(`/channels/${CHANNEL}`))
            return Response.json({ id: CHANNEL, guild_id: GUILD, type: 0, permission_overwrites: [{ id: GUILD, type: 0, deny: "1024", allow: "0" }, { id: ROLE, type: 0, allow: "1024", deny: "0" }] });
        sent.push({ path, ...init, body: init?.body ? JSON.parse(String(init.body)) : null });
        return Response.json(body, { status });
    }) as typeof fetch;
    return { sent, fetchFn };
}
describe("Discord trust boundary", () => {
    it("authenticates exact raw body with Ed25519 and rejects tampering, stale/future timestamps and malformed signatures", () => {
        const keys = generateKeyPairSync("ed25519");
        const publicKey = keys.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
        const body = '{"type":1}';
        const timestamp = String(NOW);
        const signature = sign(null, Buffer.from(timestamp + body), keys.privateKey).toString("hex");
        expect(verifyDiscordSignature(body, signature, timestamp, publicKey, NOW)).toBe(true);
        expect(verifyDiscordSignature(body + " ", signature, timestamp, publicKey, NOW)).toBe(false);
        expect(verifyDiscordSignature(body, signature, timestamp, publicKey, NOW + 301)).toBe(false);
        expect(verifyDiscordSignature(body, signature, timestamp, publicKey, NOW - 301)).toBe(false);
        expect(verifyDiscordSignature(body, "xx", timestamp, publicKey, NOW)).toBe(false);
    });
    it("replays the same ephemeral receipt without enqueueing a second deferred query", () => {
        const input = { id: "523456789012345678", application_id: APP, type: 2, token: "token", guild_id: GUILD, member: { user: { id: "623456789012345678" } }, data: { name: "help" } };
        const first = handleDiscordInteraction(db, input, NOW);
        expect(first.type).toBe(4);
        expect(first.data?.flags).toBe(64);
        expect(handleDiscordInteraction(db, input, NOW)).toEqual(first);
        expect((db.prepare("SELECT COUNT(*) AS n FROM discord_interactions").get() as any).n).toBe(1);
    });
    it("disabled cycle never requests Discord even with credentials present", async () => {
        const network = responder();
        expect(getDiscordSettings(db).enabled).toBe(false);
        expect(await runDiscordCycle(db, { nowSec: NOW, fetchFn: network.fetchFn })).toMatchObject({ enabled: false });
        expect(network.sent).toHaveLength(0);
    });
    it("disables mentions in DMs and returns safe errors with retry-after", async () => {
        const bodies: any[] = [];
        const fetchFn = (async (_url: unknown, init?: RequestInit) => {
            bodies.push(JSON.parse(String(init?.body)));
            return Response.json({ id: CHANNEL });
        }) as typeof fetch;
        await sendDiscordDirectMessage("623456789012345678", "@everyone hello", { fetchFn });
        expect(bodies[1].allowed_mentions).toEqual({ parse: [] });
        await expect(sendDiscordDirectMessage("623456789012345678", "hello", { fetchFn: responder(429, { retry_after: 2.5, global: true }).fetchFn })).rejects.toMatchObject({ retryAfterSec: 3, global: true });
    });
    it("allows the caller to revoke DM authorization after channel creation and before posting", async () => {
        const paths: string[] = [];
        const denied = Object.assign(new Error("Authorization expired"), { permanent: true });
        const fetchFn = (async (url: any) => { paths.push(String(url)); return Response.json({ id: CHANNEL }); }) as typeof fetch;
        await expect(sendDiscordDirectMessage("623456789012345678", "private", { fetchFn, beforeSend: () => { throw denied; } })).rejects.toBe(denied);
        expect(paths).toEqual(["https://discord.com/api/v10/users/@me/channels"]);
    });
});
describe("persistent official routes", () => {
    it("sends the Discord presentation and falls back for already queued legacy events", async () => {
        target();
        insertAlert(NOW + 1);
        const e = listDiscordEvents(db, NOW, NOW + 2)[0];
        enqueueDiscordEvents(db, [{ ...e, discordContent: "Discord-specific presentation" }, { ...e, eventKey: "legacy", discordContent: undefined, content: "Legacy queued content" }], NOW + 2);
        const network = responder();
        expect(await processDiscordDeliveries(db, { nowSec: NOW + 3, fetchFn: network.fetchFn })).toBe(2);
        expect(network.sent.map(s => s.body.content)).toEqual(["Discord-specific presentation", "Legacy queued content"]);
        expect(network.sent.every(s => s.body.allowed_mentions.parse.length === 0)).toBe(true);
    });
    it("reconciles late alerts, strategy entries/settlements and discovery without replaying old or sent facts",async()=>{
        const id=target();
        for(const kind of ['strategy_entry','strategy_settle','discovery'] as const)upsertDiscordRoute(db,{targetId:id,kind},NOW-1000);
        db.prepare('UPDATE discord_targets SET created_at=?').run(NOW-1000);
        db.prepare('UPDATE discord_routes SET created_at=?').run(NOW-1000);
        db.prepare("INSERT INTO follow_strategies(id,name,push_enabled,params_json) VALUES(9999,'Late test',1,'{}')").run();
        db.prepare("INSERT INTO strategy_signals(strategy_id,position_id,condition_id,outcome,formation_ts,emitted_at) VALUES(9999,42,'old-position','Yes',?,?)").run(NOW-1200,NOW-1100);
        const network=responder();
        expect((await runDiscordCycle(db,{nowSec:NOW,fetchFn:network.fetchFn})).sent).toBe(0);
        insertAlert(NOW-180);
        insertAlert(NOW-8*86400); // Older than the delivery retention window.
        insertAlert(NOW-1001); // Before this target/route existed.
        db.prepare("INSERT INTO strategy_signals(strategy_id,condition_id,outcome,formation_ts,emitted_at) VALUES(9999,'late-entry','Yes',?,?)").run(NOW-220,NOW-200);
        backfillSignalSettlement(db,42,{settledTs:NOW-180,exitPrice:1,realizedPnl:10});
        db.prepare("INSERT INTO smart_wallets(address,is_whitelist,updated_at,source) VALUES('0xlate',0,?,'discovered:echo')").run(NOW-190);
        await runDiscordCycle(db,{nowSec:NOW+1,fetchFn:network.fetchFn});
        await runDiscordCycle(db,{nowSec:NOW+61,fetchFn:network.fetchFn});
        expect(db.prepare("SELECT kind FROM discord_jobs WHERE status='sent' ORDER BY kind").all()).toEqual([{kind:'discovery'},{kind:'large'},{kind:'strategy_entry'},{kind:'strategy_settle'}]);
        expect((await runDiscordCycle(db,{nowSec:NOW+122,fetchFn:network.fetchFn})).queued).toBe(0);
        expect(network.sent).toHaveLength(4);
    });
    it("continues report delivery when ten older realtime jobs are held by the health gate", async () => {
        const id = target();
        for (let i=1;i<=10;i++) insertAlert(NOW+i);
        const events=listDiscordEvents(db,NOW,NOW+11);
        upsertDiscordRoute(db,{targetId:id,kind:"weekly"},NOW);
        enqueueDiscordEvents(db,[...events,{...events[0],kind:"weekly",eventKey:"weekly:healthy-independent",emittedAt:NOW+11}],NOW+11);
        db.prepare("DELETE FROM heartbeats").run();
        const network=responder();
        await processDiscordDeliveries(db,{nowSec:NOW+12,fetchFn:network.fetchFn});
        expect(db.prepare("SELECT status FROM discord_jobs WHERE kind='weekly'").get()).toEqual({status:"sent"});
        expect(db.prepare("SELECT COUNT(*) AS n FROM discord_jobs WHERE kind='large' AND status='pending'").get()).toEqual({n:10});
    });
    it("does not let a rate-limited channel occupy every slot ahead of another channel",async()=>{
        const first=target();
        const secondChannel="823456789012345678";
        const second=upsertDiscordTarget(db,{label:"Other",guildId:GUILD,channelId:secondChannel,audience:"member"},NOW);
        upsertDiscordRoute(db,{targetId:second,kind:"consensus"},NOW);
        for(let i=1;i<=10;i++)insertAlert(NOW+i);
        const events=listDiscordEvents(db,NOW,NOW+11);
        enqueueDiscordEvents(db,[...events,{...events[0],kind:"consensus",eventKey:"consensus:other",emittedAt:NOW+11}],NOW+11);
        db.prepare("INSERT INTO discord_state(key,value) VALUES(?,?)").run(`channel_retry:${first}`,String(NOW+100));
        const network=responder();
        const fetchFn=(async(url:any,init:any)=>network.fetchFn(String(url).replace(secondChannel,CHANNEL),init)) as typeof fetch;
        await processDiscordDeliveries(db,{nowSec:NOW+12,fetchFn});
        expect(db.prepare("SELECT status FROM discord_jobs WHERE target_id=?").get(second)).toEqual({status:"sent"});
        expect(db.prepare("SELECT COUNT(*) AS n FROM discord_jobs WHERE target_id=? AND status='pending'").get(first)).toEqual({n:10});
    });
    it("holds live signal jobs while the engine is unhealthy and releases them after recovery", async () => {
        target();
        insertAlert(NOW + 1);
        enqueueDiscordEvents(db, listDiscordEvents(db, NOW, NOW + 1), NOW + 1);
        db.prepare("DELETE FROM heartbeats").run();
        const network = responder();
        await processDiscordDeliveries(db, { nowSec: NOW + 1, fetchFn: network.fetchFn });
        expect(network.sent).toHaveLength(0);
        expect(db.prepare("SELECT status,attempts FROM discord_jobs").get()).toEqual({ status: "pending", attempts: 0 });
        beat(db, "alert", NOW + 2);
        await processDiscordDeliveries(db, { nowSec: NOW + 2, fetchFn: network.fetchFn });
        expect(network.sent).toHaveLength(1);
    });
    it("rechecks the current health time after the channel permission audit awaited", async () => {
        target();
        insertAlert(NOW + 1);
        enqueueDiscordEvents(db, listDiscordEvents(db, NOW, NOW + 1), NOW + 1);
        const network = responder();
        let current = NOW + 1;
        const fetchFn = (async (url: any, init: any) => {
            const result = await network.fetchFn(url, init);
            if (init.method === "GET") current = NOW + 301;
            return result;
        }) as typeof fetch;
        await processDiscordDeliveries(db, { nowSec: NOW + 1, clock: () => current, fetchFn });
        expect(network.sent).toHaveLength(0);
        expect(db.prepare("SELECT status FROM discord_jobs").get()).toEqual({ status: "pending" });
    });
    it("starts at creation time, filters missing fields, delays and never duplicates a sent event", async () => {
        const id = target("member", 30);
        insertAlert(NOW - 1);
        insertAlert(NOW + 1);
        insertAlert(NOW + 2, { title: "unknown amount" });
        const events = listDiscordEvents(db, NOW - 60, NOW + 3);
        enqueueDiscordEvents(db, events, NOW + 3);
        expect(db.prepare("SELECT event_key,due_at FROM discord_jobs").all()).toEqual([{ event_key: `large:trade:${NOW + 1}`, due_at: NOW + 31 }]);
        const network = responder();
        await processDiscordDeliveries(db, { nowSec: NOW + 30, fetchFn: network.fetchFn });
        expect(network.sent).toHaveLength(0);
        await processDiscordDeliveries(db, { nowSec: NOW + 31, fetchFn: network.fetchFn });
        enqueueDiscordEvents(db, events, NOW + 32);
        await processDiscordDeliveries(db, { nowSec: NOW + 32, fetchFn: network.fetchFn });
        expect(network.sent).toHaveLength(1);
        expect(network.sent[0].body).toMatchObject({ allowed_mentions: { parse: [] }, enforce_nonce: true });
        expect(db.prepare("SELECT status,target_id FROM discord_jobs").get()).toEqual({ status: "sent", target_id: id });
    });
    it("persists Discord 429 delay and honors it after another worker tick", async () => {
        target();
        insertAlert(NOW + 1);
        enqueueDiscordEvents(db, listDiscordEvents(db, NOW, NOW + 1), NOW + 1);
        const denied = responder(429, { retry_after: 12, global: true });
        await processDiscordDeliveries(db, { nowSec: NOW + 1, fetchFn: denied.fetchFn });
        expect(db.prepare("SELECT status,due_at,attempts FROM discord_jobs").get()).toEqual({ status: "pending", due_at: NOW + 13, attempts: 1 });
        const ok = responder();
        await processDiscordDeliveries(db, { nowSec: NOW + 12, fetchFn: ok.fetchFn });
        expect(ok.sent).toHaveLength(0);
        await processDiscordDeliveries(db, { nowSec: NOW + 13, fetchFn: ok.fetchFn });
        expect(ok.sent).toHaveLength(1);
    });
    it("fails closed when the private target is exposed by another role overwrite", async () => {
        target();
        insertAlert(NOW + 1);
        enqueueDiscordEvents(db, listDiscordEvents(db, NOW, NOW + 1), NOW + 1);
        const fetchFn = (async () => Response.json({ id: CHANNEL, guild_id: GUILD, type: 0, permission_overwrites: [{ id: GUILD, type: 0, deny: "1024", allow: "0" }, { id: "723456789012345678", type: 0, allow: "1024", deny: "0" }] })) as typeof fetch;
        await processDiscordDeliveries(db, { nowSec: NOW + 1, fetchFn });
        expect(db.prepare("SELECT status FROM discord_jobs").get()).toEqual({ status: "failed" });
    });
    it("marks unknown message delivery outcomes for review rather than duplicate retry", async () => {
        target();
        insertAlert(NOW + 1);
        enqueueDiscordEvents(db, listDiscordEvents(db, NOW, NOW + 1), NOW + 1);
        const network = responder();
        const fetchFn = (async (u: any, i: any) => i?.method === "POST" ? Promise.reject(new Error("network failed with secret")) : network.fetchFn(u, i)) as typeof fetch;
        await processDiscordDeliveries(db, { nowSec: NOW + 1, fetchFn });
        expect(db.prepare("SELECT status,last_error FROM discord_jobs").get()).toMatchObject({ status: "uncertain", last_error: "Discord request outcome unknown" });
        await processDiscordDeliveries(db, { nowSec: NOW + 100, fetchFn: network.fetchFn });
        expect(network.sent).toHaveLength(0);
    });
    it("cancels pending jobs when their route is disabled before delivery", async () => {
        target();
        insertAlert(NOW + 1);
        enqueueDiscordEvents(db, listDiscordEvents(db, NOW, NOW + 1), NOW + 1);
        db.prepare("UPDATE discord_routes SET enabled=0").run();
        await processDiscordDeliveries(db, { nowSec: NOW + 1, fetchFn: responder().fetchFn });
        expect(db.prepare("SELECT status FROM discord_jobs").get()).toEqual({ status: "cancelled" });
    });
    it("requires public signal routes to use at least the delayed feed interval", () => {
        const id = upsertDiscordTarget(db, { label: "public", guildId: GUILD, channelId: CHANNEL, audience: "public" }, NOW);
        expect(() => upsertDiscordRoute(db, { targetId: id, kind: "strategy_entry", delaySec: 0 }, NOW)).toThrow(/1800|delay/i);
    });
    it("respects a deployment's longer existing delayed feed interval", () => {
        vi.stubEnv("SIGNAL_PUBLIC_DELAY_MIN", "45");
        const id = upsertDiscordTarget(db, { label: "public", guildId: GUILD, channelId: CHANNEL, audience: "public" }, NOW);
        expect(() => upsertDiscordRoute(db, { targetId: id, kind: "large", delaySec: 1800 }, NOW)).toThrow(/2700|delay/i);
    });
});
describe("guild initialization", () => {
    it("dry-run previews roles, private channels, commands and panel without any requests", async () => {
        const network = responder();
        const result = await setupDiscordGuild(db, { apply: false, fetchFn: network.fetchFn, nowSec: NOW });
        expect(result.apply).toBe(false);
        expect(result.operations.length).toBeGreaterThan(5);
        expect(network.sent).toHaveLength(0);
    });
});
