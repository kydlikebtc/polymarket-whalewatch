import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { listDiscordEvents } from "./discordEvents";
let db: DB;
const NOW = Math.floor(Date.parse("2026-10-05T14:10:00Z") / 1000);
beforeEach(() => { db = openDb(":memory:"); vi.stubEnv("PUBLIC_URL", "https://example.com"); });
afterEach(() => { db.close(); vi.unstubAllEnvs(); });
it("keeps consensus and cohort identities stable when a Telegram retry recreates their alert row",()=>{
    for(const kind of ["consensus","cohort"]){
        const insert=()=>db.prepare("INSERT INTO alerts(type,dedup_key,payload,created_at) VALUES(?,?,'{}',?)").run(kind,`stable-${kind}`,NOW-1);
        const firstId=insert().lastInsertRowid;
        const first=listDiscordEvents(db,NOW-2,NOW).find(e=>e.kind===kind)!;
        db.prepare("DELETE FROM alerts WHERE id=?").run(firstId);
        const secondId=insert().lastInsertRowid;
        expect(secondId).not.toBe(firstId);
        expect(listDiscordEvents(db,NOW-2,NOW).find(e=>e.kind===kind)?.eventKey).toBe(first.eventKey);
    }
});
it("includes auto-admitted discovery pool members without requiring a permanent whitelist",()=>{
    db.prepare("INSERT INTO smart_wallets(address,is_whitelist,updated_at,source) VALUES('0xauto',0,?,'discovered:echo')").run(NOW-1);
    db.prepare("INSERT INTO smart_wallets(address,is_whitelist,updated_at,source) VALUES('0xleaderboard',0,?,'leaderboard')").run(NOW-1);
    expect(listDiscordEvents(db,NOW-2,NOW).filter(e=>e.kind==='discovery').map(e=>e.wallets)).toEqual([['0xauto']]);
});
it("preserves trade direction, outcome, price and wallet in website alert pushes",()=>{
    const wallet="0x"+"a".repeat(40);
    db.prepare("INSERT INTO alerts(type,dedup_key,payload,created_at) VALUES('large','trade-direction',?,?)").run(JSON.stringify({title:"Market",outcome:"No",side:"SELL",price:0.42,size:100000,proxyWallet:wallet}),NOW-1);
    const e=listDiscordEvents(db,NOW-2,NOW).find(e=>e.kind==="large")!;
    expect(e.content).toContain("卖出");expect(e.content).toContain("No");expect(e.content).toContain("42.0¢");expect(e.content).toContain(wallet);
    expect(e.usd).toBe(42000);
});
it("projects cohort, discovery and separate strategy entry/settle facts without bus switches", () => {
    db.prepare("INSERT INTO alerts(type,dedup_key,payload,created_at) VALUES('cohort','g',?,?)").run(JSON.stringify({ title: "Cohort market", walletCount: 3, totalNetUsd: 18000, wallets: [{ wallet: "0xabc" }] }), NOW - 10);
    db.prepare("INSERT INTO smart_wallets(address,is_whitelist,updated_at,source) VALUES('0xwallet',1,?,'discovered:echo')").run(NOW - 8);
    db.prepare("INSERT INTO follow_strategies(id,name,push_enabled,params_json) VALUES(9999,'Test',1,'{}')").run();
    db.prepare("INSERT INTO strategy_signals(strategy_id,condition_id,outcome,formation_ts,emitted_at,settled,settled_ts,title) VALUES(9999,'c','Yes',?,?,1,?,'Strategy market')").run(NOW - 100, NOW - 90, NOW - 5);
    const events = listDiscordEvents(db, NOW - 200, NOW);
    expect(events.map(e => e.kind)).toEqual(expect.arrayContaining(["cohort", "discovery", "strategy_entry", "strategy_settle"]));
    expect(events.find(e => e.kind === "cohort")).toMatchObject({ walletCount: 3, usd: 18000, wallets: ["0xabc"] });
    expect(events.find(e => e.kind === "strategy_settle")?.eventKey).not.toBe(events.find(e => e.kind === "strategy_entry")?.eventKey);
});
it("a report becoming ready after the normal cursor overlap is still offered on its publication day", () => {
    db.prepare("INSERT INTO market_daily(day,condition_id,title,trades,volume_usd,wallet_count,one_sided,whale_usd,small_usd) VALUES('2026-10-04','c','Daily market',10,100000,5,0.8,50000,10000)").run();
    const events = listDiscordEvents(db, NOW - 120, NOW);
    const pulse = events.find(e => e.kind === "pulse");
    expect(pulse).toBeDefined();
    expect(pulse?.emittedAt).toBe(NOW - 600);
    expect(pulse?.content).toContain("非投资建议");
});
