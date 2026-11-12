import { afterEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { grantPlan, upsertUserByTgChat } from "./users";
import { initializeNotificationsSchema, saveWatchRule, listWatchRules, matchWatchRule, enqueueNotifications, listNotifications, markNotificationRead, removeWatchRule, drainNotificationJobs } from "./notifications";

const NOW = 1_791_612_000;
const dbs: DB[] = [];
function fixture() {
  const db = openDb(":memory:"); dbs.push(db); initializeNotificationsSchema(db);
  const user = upsertUserByTgChat(db, { chatId: "101" }, NOW);
  return { db, user };
}
afterEach(() => dbs.splice(0).forEach(db => db.close()));
const event = {eventKey:"consensus:1",kind:"consensus" as const,emittedAt:NOW+1,title:"Market A",content:"Three wallets bought Yes",url:null,conditionId:"market-a",wallets:["0xabc"],category:"politics",usd:50000,walletCount:3,strategyId:null};
describe("personal monitoring", () => {
  it("filters combine and missing source fields never satisfy a numeric threshold", () => {
    const {db,user}=fixture();
    const rule=saveWatchRule(db,user.id,{name:"Politics",kinds:["consensus"],categories:["politics"],minUsd:40000,minWallets:3,channels:["inbox"]},NOW);
    expect(matchWatchRule(rule,event)).toBe(true);
    expect(matchWatchRule(rule,{...event,category:"sports"})).toBe(false);
    expect(matchWatchRule(rule,{...event,usd:null})).toBe(false);
    expect(matchWatchRule(rule,{...event,walletCount:2})).toBe(false);
  });
  it("accepts the four research kinds; a watched market matches any combo leg and ignores letter case", () => {
    const {db,user}=fixture();
    const rule=saveWatchRule(db,user.id,{name:"Research",kinds:["holding_move","settlement","combo","big_winner"],conditionId:"0xABC",channels:["inbox"]},NOW);
    expect(rule.kinds).toEqual(["holding_move","settlement","combo","big_winner"]);
    const combo={...event,eventKey:"combo:k1",kind:"combo" as const,conditionId:null,conditionIds:["0xdef","0xabc"]};
    expect(matchWatchRule(rule,combo)).toBe(true);
    expect(matchWatchRule(rule,{...combo,conditionIds:["0xdef"]})).toBe(false);
    expect(matchWatchRule(rule,{...event,kind:"holding_move" as const,conditionId:"0xAbC"})).toBe(true);
    expect(matchWatchRule(rule,{...event,kind:"settlement" as const,conditionId:"0xdef"})).toBe(false);
    // A research kind the rule did not pick never matches, and a channel kind rule never sees research events.
    const channelOnly=saveWatchRule(db,user.id,{name:"Consensus",kinds:["consensus"],channels:["inbox"]},NOW);
    expect(matchWatchRule(channelOnly,{...combo,conditionIds:[]})).toBe(false);
    expect(()=>saveWatchRule(db,user.id,{name:"Bad",kinds:["holdings"],channels:["inbox"]},NOW)).toThrow();
  });
  it("market alert parameters: old rules read with defaults, a price cross needs a market and a line, never a wallet or strategy", () => {
    const {db,user}=fixture();
    db.prepare("INSERT INTO watch_rules(owner_user_id,definition,active,created_at,starts_at) VALUES(?,?,1,?,?)").run(user.id,JSON.stringify({name:"Old",kinds:["consensus"],channels:["inbox"]}),NOW,NOW);
    expect(listWatchRules(db,user.id)[0]).toMatchObject({crossCents:null,crossOutcome:0,crossDirection:"either",movePp:10,moveDirection:"either",surgeRatio:3,oiHours:24,oiPct:20,oiDirection:"either"});
    const cid="0x"+"a".repeat(64);
    expect(()=>saveWatchRule(db,user.id,{name:"P",kinds:["price_cross"],crossCents:60,channels:["inbox"]},NOW)).toThrow(/市场 ID/);
    expect(()=>saveWatchRule(db,user.id,{name:"P",kinds:["price_cross"],conditionId:cid,channels:["inbox"]},NOW)).toThrow(/价格线/);
    expect(()=>saveWatchRule(db,user.id,{name:"P",kinds:["price_move","large"],wallet:"0x"+"1".repeat(40),channels:["inbox"]},NOW)).toThrow(/钱包/);
    expect(()=>saveWatchRule(db,user.id,{name:"P",kinds:["volume_surge"],strategyIds:[2],channels:["inbox"]},NOW)).toThrow(/策略/);
    expect(()=>saveWatchRule(db,user.id,{name:"P",kinds:["price_move"],movePp:0.5,channels:["inbox"]},NOW)).toThrow();
    expect(()=>saveWatchRule(db,user.id,{name:"P",kinds:["volume_surge"],surgeRatio:8,channels:["inbox"]},NOW)).toThrow();
    // 未平仓量变化:和 1、4、24 小时前比,5%–100%,和钱包不能一起填。
    expect(()=>saveWatchRule(db,user.id,{name:"P",kinds:["oi_change"],oiHours:2,channels:["inbox"]},NOW)).toThrow();
    expect(()=>saveWatchRule(db,user.id,{name:"P",kinds:["oi_change"],oiPct:4,channels:["inbox"]},NOW)).toThrow();
    expect(()=>saveWatchRule(db,user.id,{name:"P",kinds:["oi_change"],oiPct:101,channels:["inbox"]},NOW)).toThrow();
    expect(()=>saveWatchRule(db,user.id,{name:"P",kinds:["oi_change"],wallet:"0x"+"1".repeat(40),channels:["inbox"]},NOW)).toThrow(/钱包/);
    const o=saveWatchRule(db,user.id,{name:"O",kinds:["oi_change"],oiHours:4,oiPct:35,oiDirection:"down",channels:["inbox"]},NOW);
    expect(o).toMatchObject({oiHours:4,oiPct:35,oiDirection:"down"});
    removeWatchRule(db,user.id,o.id);
    const ok=saveWatchRule(db,user.id,{name:"P",kinds:["price_cross"],conditionId:"0x"+"A".repeat(64),crossCents:62.5,crossDirection:"up",channels:["inbox"]},NOW);
    expect(ok).toMatchObject({conditionId:cid,crossCents:62.5,crossDirection:"up"});
    // 市场 ID 只在有行情提醒的规则里改成小写:别的规则照存原样,匹配时本来就不看大小写。
    expect(saveWatchRule(db,user.id,{name:"Q",kinds:["combo"],conditionId:"0xABC",channels:["inbox"]},NOW).conditionId).toBe("0xABC");
  });
  it("inbox delivery is delayed for free users and overlapping rules do not duplicate a notification", () => {
    const {db,user}=fixture();
    saveWatchRule(db,user.id,{name:"All consensus",kinds:["consensus"],channels:["inbox"]},NOW);
    saveWatchRule(db,user.id,{name:"Political consensus",kinds:["consensus"],categories:["politics"],channels:["inbox"]},NOW);
    enqueueNotifications(db,[event],NOW+10);
    expect(listNotifications(db,user.id,NOW+10)).toHaveLength(0);
    enqueueNotifications(db,[event],NOW+2000);
    expect(listNotifications(db,user.id,NOW+2000)).toHaveLength(1);
  });
  it("paid notifications are immediate, private channels require membership and suspended accounts receive nothing", () => {
    const {db,user}=fixture();
    expect(()=>saveWatchRule(db,user.id,{name:"DM",kinds:["consensus"],channels:["discord"]},NOW)).toThrow();
    grantPlan(db,{id:user.id,plan:"paid",days:30},NOW);
    saveWatchRule(db,user.id,{name:"Paid",kinds:["consensus"],channels:["inbox"]},NOW);
    enqueueNotifications(db,[event],NOW+2);
    expect(listNotifications(db,user.id,NOW+2)).toHaveLength(1);
    db.prepare("UPDATE users SET status='suspended' WHERE id=?").run(user.id);
    enqueueNotifications(db,[{...event,eventKey:"consensus:2"}],NOW+3);
    expect(listNotifications(db,user.id,NOW+3)).toHaveLength(1);
  });
  it("ownership is checked for editing, deleting and reading notifications, and new rules never replay old events", () => {
    const {db,user}=fixture();
    const other=upsertUserByTgChat(db,{chatId:"202"},NOW);
    const rule=saveWatchRule(db,user.id,{name:"Mine",kinds:["consensus"],channels:["inbox"]},NOW);
    expect(()=>saveWatchRule(db,other.id,{...rule,name:"Stolen"},NOW)).toThrow();
    expect(removeWatchRule(db,other.id,rule.id)).toBe(false);
    enqueueNotifications(db,[{...event,emittedAt:NOW-1}],NOW+2000);
    expect(listNotifications(db,user.id,NOW+2000)).toHaveLength(0);
    enqueueNotifications(db,[event],NOW+2000);
    const notice=listNotifications(db,user.id,NOW+2000)[0];
    expect(markNotificationRead(db,other.id,notice.id,NOW+2001)).toBe(false);
    expect(markNotificationRead(db,user.id,notice.id,NOW+2001)).toBe(true);
    expect(listWatchRules(db,other.id)).toEqual([]);
  });
  it("rechecks membership after enqueue, so an expired user is never sent a paid notification", async () => {
    const {db,user}=fixture();
    grantPlan(db,{id:user.id,plan:"paid",days:1},NOW);
    saveWatchRule(db,user.id,{name:"TG",kinds:["consensus"],channels:["telegram"]},NOW);
    enqueueNotifications(db,[event],NOW+2);
    db.prepare("UPDATE users SET plan_until=? WHERE id=?").run(NOW+3,user.id);
    let sends=0;
    await drainNotificationJobs(db,async()=>{sends++;},NOW+4);
    expect(sends).toBe(0);
    expect(db.prepare("SELECT status FROM notification_jobs").get()).toEqual({status:"cancelled"});
  });
  it("an uncertain accepted message is not automatically retried after a timeout", async () => {
    const {db,user}=fixture();
    grantPlan(db,{id:user.id,plan:"paid",days:1},NOW);
    saveWatchRule(db,user.id,{name:"TG",kinds:["consensus"],channels:["telegram"]},NOW);
    enqueueNotifications(db,[event],NOW+2);
    let sends=0;
    const send=async()=>{sends++;throw Object.assign(new Error("private token"),{uncertain:true});};
    await drainNotificationJobs(db,send,NOW+4);
    await drainNotificationJobs(db,send,NOW+100);
    expect(sends).toBe(1);
    expect(db.prepare("SELECT status,last_error FROM notification_jobs").get()).toEqual({status:"uncertain",last_error:"Delivery outcome unknown; inspect destination before resending"});
  });
  it("does not send a queued strategy after its publishing switch is turned off", async () => {
    const {db,user}=fixture();grantPlan(db,{id:user.id,plan:"paid",days:1},NOW);
    const id=Number(db.prepare("INSERT INTO follow_strategies(name,push_enabled) VALUES('Test strategy',1)").run().lastInsertRowid);
    saveWatchRule(db,user.id,{name:"Entries",kinds:["strategy_entry"],channels:["telegram"]},NOW);
    enqueueNotifications(db,[{...event,kind:"strategy_entry",strategyId:id}],NOW+2);
    db.prepare("UPDATE follow_strategies SET push_enabled=0 WHERE id=?").run(id);
    let sent=0;await drainNotificationJobs(db,async()=>{sent++;},NOW+3);
    expect(sent).toBe(0);
  });
  it("recomputes time between messages so a membership expiring during delivery stops the next one", async () => {
    const {db,user}=fixture();grantPlan(db,{id:user.id,plan:"paid",days:1},NOW);
    saveWatchRule(db,user.id,{name:"TG",kinds:["consensus"],channels:["telegram"]},NOW);
    enqueueNotifications(db,[event,{...event,eventKey:"consensus:other"}],NOW+1);
    db.prepare("UPDATE users SET plan_until=? WHERE id=?").run(NOW+2,user.id);
    let now=NOW+1,sent=0;
    await drainNotificationJobs(db,async()=>{sent++;now=NOW+10;},()=>now);
    expect(sent).toBe(1);
  });
});
