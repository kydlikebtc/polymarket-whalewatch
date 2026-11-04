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

it("gives Discord a compact sell headline and one market link while retaining the shared facts", () => {
    const wallet = "0x" + "a".repeat(40);
    db.prepare("INSERT INTO alerts(type,dedup_key,payload,created_at) VALUES('large','dc-sell',?,?)").run(JSON.stringify({ title: "Market", conditionId: "market-a", outcome: "No", side: "SELL", price: 0.42, size: 100000, proxyWallet: wallet }), NOW - 1);
    const e = listDiscordEvents(db, NOW - 2, NOW).find(e => e.kind === "large")!;
    const copy = e.discordContent ?? "";
    expect(copy.split("\n")[0]).toMatch(/卖出.*\$42K.*No.*42¢/);
    expect(copy).not.toContain("看空");
    expect(copy).toContain("[0xaaaa…aaaa](<https://example.com/wallet/" + wallet + ">)");
    expect(copy.match(/https:\/\/example.com\/market\/market-a/g)).toHaveLength(1);
    expect(copy).toContain(`<t:${NOW - 1}:f>`);
    expect(e).toMatchObject({ eventKey: "large:dc-sell", usd: 42000, wallets: [wallet] });
    expect(e.content).toContain("42.0¢"); // Existing TG/inbox content remains separate.
});

it("keeps consensus receipts and cohort age coverage readable without inventing missing fields", () => {
    const insert = (type: string, p: unknown) => db.prepare("INSERT INTO alerts(type,dedup_key,payload,created_at) VALUES(?,?,?,?)").run(type, type, JSON.stringify(p), NOW - 1);
    insert("consensus", { title: "Consensus", outcome: "Yes", walletCount: 2, totalNetUsd: 33900, avgBuyPrice: 0.49, firstTs: NOW - 840, lastTs: NOW, wallets: [{ wallet: "0x1234567890", netUsd: 12500, avgBuyPrice: 0.64, winRate: 0.74 }, { wallet: "0xabcdef0123", netUsd: 21400, avgBuyPrice: 0.4, winRate: null }] });
    insert("cohort", { title: "New wallets", outcome: "No", walletCount: 3, totalNetUsd: 18000, avgBuyPrice: 0.2, birthSpanHours: 12, youngestAgeDays: 0.2, oldestAgeDays: 0.7, ageKnown: 3, groupSize: 8 });
    const events = listDiscordEvents(db, NOW - 2, NOW);
    const consensus = events.find(e => e.kind === "consensus")?.discordContent ?? "";
    expect(consensus).toContain("$33.9K");
    expect(consensus).toContain("49¢");
    expect(consensus).toContain("14 分钟");
    expect(consensus).toContain("$12.5K");
    expect(consensus).toContain("胜率 74%");
    expect(consensus).not.toContain("胜率 0%");
    const cohort = events.find(e => e.kind === "cohort")?.discordContent ?? "";
    expect(cohort).toContain("年龄已知 3/8");
    expect(cohort).toContain("未知不计");
});

it("does not turn absent trade facts into a buy at zero cents", () => {
    db.prepare("INSERT INTO alerts(type,dedup_key,payload,created_at) VALUES('large','missing','{}',?)").run(NOW - 1);
    const copy = listDiscordEvents(db, NOW - 2, NOW).find(e => e.kind === "large")?.discordContent ?? "";
    expect(copy).toContain("方向待确认");
    expect(copy).not.toMatch(/买入|0¢|\$0|undefined|NaN/);
});

it("shows signed simulated settlement amounts without rounding a nonzero result to zero", () => {
    db.prepare("INSERT INTO follow_strategies(id,name,push_enabled,params_json) VALUES(9999,'Test',1,'{}')").run();
    for (const [i, pnl] of [-500, 294, -0.25].entries()) {
        db.prepare("INSERT INTO strategy_signals(strategy_id,condition_id,outcome,formation_ts,emitted_at,settled,settled_ts,title,entry_price,exit_price,size_usd,won,realized_pnl) VALUES(9999,?,'Yes',?,?,1,?,'Market',0.4,0,500,0,?)").run(`settle-${i}`, NOW - 100, NOW - 90, NOW - 1, pnl);
    }
    const copies = listDiscordEvents(db, NOW - 2, NOW).filter(e => e.kind === "strategy_settle").map(e => e.discordContent ?? "");
    expect(copies[0]).toContain("-$500");
    expect(copies[1]).toContain("+$294");
    expect(copies[2]).toContain("-$0.25");
    expect(copies.every(c => c.includes("模拟") && c.includes("40¢ → 0¢"))).toBe(true);
});

it("keeps report denominators and disclosure after long rows are shortened", () => {
    for (let i = 0; i < 8; i++) {
        const id = db.prepare("INSERT INTO alerts(type,dedup_key,payload,created_at) VALUES('smart',?,?,?)").run(`score-${i}`, JSON.stringify({ title: "Long market ".repeat(100), price: 0.4 }), NOW - 86400).lastInsertRowid;
        db.prepare("INSERT INTO alert_outcomes(alert_id,resolved,won,checked_at) VALUES(?,1,?,?)").run(id, i % 2, NOW - 86400);
    }
    const copy = listDiscordEvents(db, NOW - 120, NOW).find(e => e.kind === "scorecard")?.discordContent ?? "";
    expect(copy).toContain("4/8");
    expect(copy).toContain("50%");
    expect(copy).toContain("✅");
    expect(copy).toContain("❌");
    expect(copy).toContain("告警台账");
    expect(copy).toContain("非策略纸面战绩");
    expect(copy).toContain("非投资建议");
    expect(copy.length).toBeLessThanOrEqual(1800);
    expect(copy.match(/https:\/\/example.com\/record/g)).toHaveLength(1);
});

it("replaces internal discovery source codes with a readable reason", () => {
    db.prepare("INSERT INTO smart_wallets(address,is_whitelist,updated_at,source) VALUES('0xauto',0,?,'discovered:echo')").run(NOW - 1);
    const copy = listDiscordEvents(db, NOW - 2, NOW).find(e => e.kind === "discovery")?.discordContent ?? "";
    expect(copy).toContain("共识同行");
    expect(copy).not.toContain("discovered:");
    expect(copy.match(/https:\/\/example.com\/wallet\/0xauto/g)).toHaveLength(1);
});

it("labels a settled sell alert's price as an alert quote, not a simulated entry", () => {
    const id = db.prepare("INSERT INTO alerts(type,dedup_key,payload,created_at) VALUES('smart','score-sell',?,?)").run(JSON.stringify({ title: "Sell market", side: "SELL", outcome: "Yes", price: 0.6 }), NOW - 86400).lastInsertRowid;
    db.prepare("INSERT INTO alert_outcomes(alert_id,resolved,won,checked_at) VALUES(?,1,1,?)").run(id, NOW - 86400);
    const copy = listDiscordEvents(db, NOW - 120, NOW).find(e => e.kind === "scorecard")?.discordContent ?? "";
    expect(copy).toContain("✅ Sell market · 告警价 60¢");
    expect(copy).not.toContain("入场");
});

it("does not label a cohort strategy's source amount as smart-money exposure", () => {
    db.prepare("INSERT INTO follow_strategies(id,name,push_enabled,params_json) VALUES(9999,'同批新钱包测试',1,?)").run(JSON.stringify({ source: "cohort_follow" }));
    db.prepare("INSERT INTO strategy_signals(strategy_id,condition_id,outcome,formation_ts,emitted_at,title,entry_price,reference_price,size_usd,total_net_usd,wallet_count) VALUES(9999,'cohort','Yes',?,?,'Cohort market',0.5,0.4,500,18000,3)").run(NOW - 60, NOW - 1);
    const copy = listDiscordEvents(db, NOW - 2, NOW).find(e => e.kind === "strategy_entry")?.discordContent ?? "";
    expect(copy).toContain("触发金额 $18K · 3 钱包");
    expect(copy).toContain("参考价 40¢ · 入场价差 +10¢");
    expect(copy).not.toContain("聪明钱");
});
it("体育相位(U13):Discord 卡上多一行,开赛时刻用本地时间标记;非体育不标", () => {
    const kickoff = NOW + 2 * 3600;
    const put = (cid: string, slug: string, category: string) => {
        db.prepare("INSERT INTO market_meta(condition_id,meta_json,fetched_at) VALUES(?,?,1)").run(cid, JSON.stringify({ conditionId: cid, v: 4, gameStartTime: new Date(kickoff * 1000).toISOString().replace("T", " ").replace(".000Z", "+00"), feeType: null }));
        db.prepare("INSERT INTO event_category(event_slug,category,subcategory,fetched_at) VALUES(?,?,'',1)").run(slug, category);
    };
    put("0xgame", "game", "Sports");
    put("0xwin", "window", "Crypto");
    const ins = db.prepare("INSERT INTO alerts(type,dedup_key,payload,created_at) VALUES(?,?,?,?)");
    ins.run("large", "game-trade", JSON.stringify({ title: "Game", outcome: "Yes", side: "BUY", price: 0.5, size: 40000, conditionId: "0xgame", eventSlug: "game" }), NOW - 1);
    ins.run("consensus", "game-consensus", JSON.stringify({ title: "Game", outcome: "Yes", walletCount: 2, totalNetUsd: 30000, conditionId: "0xgame", eventSlug: "game" }), NOW - 1);
    ins.run("large", "window-trade", JSON.stringify({ title: "Window", outcome: "Up", side: "BUY", price: 0.5, size: 40000, conditionId: "0xwin", eventSlug: "window" }), NOW - 1);
    const events = listDiscordEvents(db, NOW - 2, NOW);
    const large = events.find(e => e.eventKey === "large:game-trade")!;
    const consensus = events.find(e => e.eventKey === "consensus:game-consensus")!;
    const win = events.find(e => e.eventKey === "large:window-trade")!;
    expect(large.discordContent).toContain(`赛前 2 小时 · 开赛 <t:${kickoff}:f>`);
    expect(consensus.discordContent).toContain(`赛前 2 小时 · 开赛 <t:${kickoff}:f>`);
    expect(win.discordContent).not.toContain("赛前");
});
