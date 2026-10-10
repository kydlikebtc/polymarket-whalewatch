import { afterEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { runBotCycle, type BotUpdate } from "./botCommands";
import { consumeTelegramConnectionCode } from "./telegramConnections";
import { loginWithDiscordIdentity } from "./userIdentities";

const NOW=1_800_000_000;
const dbs:DB[]=[];
function fresh(){const db=openDb(":memory:");dbs.push(db);return db;}
afterEach(()=>{for(const db of dbs.splice(0))db.close();});
async function run(db:DB,updates:BotUpdate[],now=NOW){
  const replies:{chatId:number;html:string}[]=[];
  const result=await runBotCycle(db,{
    getUpdatesFn:async()=>updates,
    send:async(chatId,html)=>{replies.push({chatId,html});},
    buildCard:async()=>{throw new Error("connect must not build market cards");},
    resolve:async()=>{throw new Error("connect must not invoke market resolver");},
    publicUrl:"https://ww.example",nowSec:()=>now,
  });
  return {replies,result};
}
function update(text:string):BotUpdate {return {update_id:1,message:{chat:{id:777,type:"private"},from:{id:777,username:"alice"},text}};}
function extract(html:string){const raw=html.match(/wwtg_[A-Za-z0-9_-]{32}/)?.[0];expect(raw).toBeDefined();return raw!;}

describe("Bot Telegram connection commands",()=>{
  it.each(["/connect","/linkaccount","/start connect","/start@WhaleWatchBot connect"])("%s sends a bind-only proof to the actual private sender",async(command)=>{
    const db=fresh();
    const {replies,result}=await run(db,[update(command)]);
    expect(result).toEqual({processed:1,cards:0});
    expect(replies).toHaveLength(1);
    expect(replies[0].chatId).toBe(777);
    expect(replies[0].html).toContain("绑定");
    expect(replies[0].html).toContain("10 分钟");
    expect(replies[0].html).not.toContain("/api/auth/login");
    const raw=extract(replies[0].html);
    const user=loginWithDiscordIdentity(db,{id:"923456789012345678",username:"alice"},NOW);
    expect(consumeTelegramConnectionCode(db,user.id,raw,NOW+1)).toEqual({ok:true,identity:{providerUserId:"777",username:"alice"}});
    expect(db.prepare("SELECT count(*) AS n FROM tg_link_codes").get()).toEqual({n:0});
  });

  it("never emits a proof in a group, for another sender, or without a sender ID",async()=>{
    const db=fresh();
    const group=update("/start connect");group.message!.chat={id:-100,type:"group"};
    const mismatch=update("/linkaccount");mismatch.update_id=2;mismatch.message!.from={id:888};
    const missing=update("/connect");missing.update_id=3;missing.message!.from={username:"alice"};
    const {replies,result}=await run(db,[group,mismatch,missing]);
    expect(result.processed).toBe(3);
    expect(replies).toHaveLength(3);
    expect(replies.every(r=>!r.html.includes("wwtg_"))).toBe(true);
    expect(db.prepare("SELECT count(*) AS n FROM telegram_connection_codes").get()).toEqual({n:0});
    expect(db.prepare("SELECT value FROM config WHERE key='bot_updates_offset'").get()).toEqual({value:"4"});
  });

  it("rate-limited retries return an explanation without another proof",async()=>{
    const db=fresh();await run(db,[update("/connect")]);
    const retry=update("/connect");retry.update_id=2;
    const {replies}=await run(db,[retry],NOW+1);
    expect(replies[0].html).not.toContain("wwtg_");
    expect(replies[0].html).toContain("59");
    expect(db.prepare("SELECT count(*) AS n FROM telegram_connection_codes").get()).toEqual({n:1});
  });
});
