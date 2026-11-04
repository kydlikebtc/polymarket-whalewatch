import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb,type DB } from "./db";
import { grantPlan, upsertUserByTgChat } from "./users";
import { saveWatchRule,listNotifications,enqueueNotifications,drainNotificationJobs } from "./notifications";
import { runNotificationsCycle } from "./notificationDelivery";
import { linkDiscordIdentity } from "./userIdentities";
import { setDiscordSettings } from "./discordConfig";
const NOW=1791612000;
let db:DB;
beforeEach(()=>{db=openDb(":memory:");vi.stubEnv("TELEGRAM_BOT_TOKEN","");vi.stubEnv("DISCORD_BOT_TOKEN","");});
afterEach(()=>{db.close();vi.unstubAllEnvs();});
describe("website facts to personal delivery",()=>{
  it("uses Discord presentation only for DMs, preserving Telegram and inbox content", async () => {
    vi.stubEnv("DISCORD_BOT_TOKEN", "local-test-token");
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "local-telegram-token");
    const u = upsertUserByTgChat(db, { chatId: "101" }, NOW);
    grantPlan(db, { id: u.id, plan: "paid", days: 10 }, NOW);
    linkDiscordIdentity(db, u.id, { id: "123456789012345678", username: "test" }, NOW);
    saveWatchRule(db, u.id, { name: "Both", kinds: ["large"], channels: ["discord", "telegram", "inbox"] }, NOW);
    setDiscordSettings(db, { enabled: true });
    enqueueNotifications(db, [{ eventKey: "presentation", kind: "large", emittedAt: NOW + 1, title: "Trade", content: "Shared plain content", discordContent: "Discord formatted content", url: null, conditionId: null, wallets: [], category: null, usd: 20000, walletCount: 1, strategyId: null }], NOW + 2);
    const sent: { url: string; body: any }[] = [];
    const fetchFn = (async (url: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return Response.json(String(url).includes("api.telegram.org") ? { ok: true } : { id: "223456789012345678" });
    }) as typeof fetch;
    expect((await runNotificationsCycle(db, { nowSec: NOW + 3, fetchFn, healthy: true })).sent).toBe(2);
    expect(sent.find(s => s.url.endsWith("/messages"))?.body.content).toBe("Discord formatted content");
    expect(sent.find(s => s.url.includes("api.telegram.org"))?.body.text).toBe("Shared plain content");
    expect(listNotifications(db, u.id, NOW + 3)[0].content).toBe("Shared plain content");
  });
  it("research readings reach personal rules only, labelled, with plain Telegram/inbox copy and a Discord rendering", async () => {
    vi.stubEnv("DISCORD_BOT_TOKEN", "local-test-token");
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "local-telegram-token");
    const u = upsertUserByTgChat(db, { chatId: "101" }, NOW);
    grantPlan(db, { id: u.id, plan: "paid", days: 10 }, NOW);
    linkDiscordIdentity(db, u.id, { id: "123456789012345678", username: "test" }, NOW);
    setDiscordSettings(db, { enabled: true });
    saveWatchRule(db, u.id, { name: "Moves", kinds: ["holding_move"], minUsd: 1000, channels: ["discord", "telegram", "inbox"] }, NOW);
    saveWatchRule(db, u.id, { name: "Large", kinds: ["large"], channels: ["inbox"] }, NOW);
    db.prepare(
      `INSERT INTO smart_position_moves (ts, prev_ts, wallet, condition_id, outcome_index, kind, size_before, size_after, cost_before, cost_after, price, usd, outcome, title, name)
       VALUES (?, ?, '0xabc', '0xm1', 0, 'open', 0, 4000, 0, 2000, 0.5, 2000, 'Yes', 'Market M', 'whale')`,
    ).run(NOW + 1, NOW - 3599);
    const sent: { url: string; body: any }[] = [];
    const fetchFn = (async (url: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return Response.json(String(url).includes("api.telegram.org") ? { ok: true } : { id: "223456789012345678" });
    }) as typeof fetch;
    const r = await runNotificationsCycle(db, { nowSec: NOW + 3, fetchFn, healthy: true });
    expect(r).toEqual({ queued: 1, sent: 2 });
    const tg = sent.find(s => s.url.includes("api.telegram.org"))?.body.text as string;
    expect(tg.split("\n")[0]).toBe("【持仓变动 · 研究读数，不是信号】");
    expect(tg).toContain("whale 新开 Yes · 约 $2,000");
    expect(tg).not.toContain("**");
    const dm = sent.find(s => s.url.endsWith("/messages"))?.body.content as string;
    expect(dm.split("\n")[0]).toBe("**持仓变动 · 研究读数，不是信号**");
    expect(dm).not.toContain("模拟信号");
    const inbox = listNotifications(db, u.id, NOW + 3);
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ kind: "holding_move", title: "Market M", content: tg });
  });
  it("unconfigured providers make no external calls while real facts still reach the inbox",async()=>{
    const u=upsertUserByTgChat(db,{chatId:"101"},NOW);
    grantPlan(db,{id:u.id,plan:"paid",days:10},NOW);
    saveWatchRule(db,u.id,{name:"New large trades",kinds:["large"],channels:["inbox","telegram"]},NOW);
    db.prepare("INSERT INTO alerts(type,dedup_key,payload,created_at) VALUES('large','trade1',?,?)").run(JSON.stringify({title:"Market",conditionId:"condition1",proxyWallet:"0xabc",price:0.5,size:20000}),NOW+1);
    const fetchFn=vi.fn();
    const first=await runNotificationsCycle(db,{nowSec:NOW+10,fetchFn,healthy:true});
    const second=await runNotificationsCycle(db,{nowSec:NOW+20,fetchFn,healthy:true});
    expect(first.queued).toBe(1);expect(second.queued).toBe(0);expect(fetchFn).not.toHaveBeenCalled();
    expect(listNotifications(db,u.id,NOW+20)).toHaveLength(1);
  });
  it("disabled Discord jobs cannot starve Telegram jobs after the batch limit",async()=>{
    const u=upsertUserByTgChat(db,{chatId:"101"},NOW);grantPlan(db,{id:u.id,plan:"paid",days:10},NOW);
    linkDiscordIdentity(db,u.id,{id:"123456789012345678",username:"test"},NOW);
    saveWatchRule(db,u.id,{name:"Discord",kinds:["large"],channels:["discord"]},NOW);
    const event={eventKey:"x",kind:"large" as const,emittedAt:NOW+1,title:"Trade",content:"content",url:null,conditionId:null,wallets:[],category:null,usd:20000,walletCount:1,strategyId:null};
    enqueueNotifications(db,Array.from({length:25},(_,i)=>({...event,eventKey:`discord:${i}`})),NOW+2);
    saveWatchRule(db,u.id,{name:"Telegram",kinds:["consensus"],channels:["telegram"]},NOW);
    enqueueNotifications(db,[{...event,eventKey:"telegram:1",kind:"consensus"}],NOW+2);
    const send=vi.fn(async(_channel: string)=>{});
    expect(await drainNotificationJobs(db,send,NOW+3,["telegram"])).toEqual({sent:1});
    expect(send).toHaveBeenCalledOnce();expect(send.mock.calls[0][0]).toBe("telegram");
  });
  it("pausing Discord while opening a DM prevents the message and preserves the pending job",async()=>{
    vi.stubEnv("DISCORD_BOT_TOKEN","local-test-token");
    const u=upsertUserByTgChat(db,{chatId:"101"},NOW);grantPlan(db,{id:u.id,plan:"paid",days:10},NOW);
    linkDiscordIdentity(db,u.id,{id:"123456789012345678",username:"test"},NOW);
    saveWatchRule(db,u.id,{name:"Discord",kinds:["large"],channels:["discord"]},NOW);
    setDiscordSettings(db,{enabled:true});
    enqueueNotifications(db,[{eventKey:"pause-during-dm",kind:"large",emittedAt:NOW+1,title:"Trade",content:"content",url:null,conditionId:null,wallets:[],category:null,usd:20000,walletCount:1,strategyId:null}],NOW+2);
    const fetchFn=vi.fn(async(url:RequestInfo|URL)=>{
      if(String(url).endsWith("/users/@me/channels")){setDiscordSettings(db,{enabled:false});return Response.json({id:"223456789012345678"});}
      return Response.json({id:"323456789012345678"});
    });
    expect((await runNotificationsCycle(db,{nowSec:NOW+3,fetchFn,healthy:true})).sent).toBe(0);
    expect(fetchFn).toHaveBeenCalledOnce();
    expect(db.prepare("SELECT status,attempts FROM notification_jobs").get()).toEqual({status:"pending",attempts:0});
    setDiscordSettings(db,{enabled:true});
    const resumed=vi.fn(async(url:RequestInfo|URL)=>Response.json({id:String(url).endsWith("/users/@me/channels")?"223456789012345678":"323456789012345678"}));
    expect((await runNotificationsCycle(db,{nowSec:NOW+40,fetchFn:resumed,healthy:true})).sent).toBe(1);
    expect(resumed).toHaveBeenCalledTimes(2);
  });
});
