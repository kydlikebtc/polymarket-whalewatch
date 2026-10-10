import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { openDb } from "../../../../lib/db";
import { issueSession } from "../../../../lib/sessions";
import { getUser, upsertUserByTgChat } from "../../../../lib/users";
import { linkDiscordIdentity, loginWithDiscordIdentity } from "../../../../lib/userIdentities";
import { issueTelegramConnectionCode } from "../../../../lib/telegramConnections";
import { GET, POST } from "./route";
const dir=mkdtempSync(join(tmpdir(),"telegram-connections-route-"));
let seq=0;
const NOW=Math.floor(Date.now()/1000);
beforeEach(()=>{vi.stubEnv("DASH_DB",join(dir,`${seq++}.sqlite`));vi.stubEnv("PUBLIC_READONLY","1");vi.stubEnv("PUBLIC_URL","https://ww.example");});
afterEach(()=>vi.unstubAllEnvs());
afterAll(()=>rmSync(dir,{recursive:true,force:true}));
function seed(){
  const db=openDb(process.env.DASH_DB!);
  const user=loginWithDiscordIdentity(db,{id:"923456789012345678",username:"discord-user"},NOW);
  const token=issueSession(db,user.id,NOW);
  const issue=issueTelegramConnectionCode(db,{chatId:"777",senderId:"777",chatType:"private",username:"telegram-user"},NOW);
  if(!issue.ok)throw new Error("fixture issuance");
  db.close();return {userId:user.id,cookie:`ww_session=${token}`,code:issue.code};
}
function request(cookie:string,code:string,origin="https://ww.example"){
  return new Request("https://ww.example/api/me/connections",{method:"POST",headers:{cookie,origin,"content-type":"application/json"},body:JSON.stringify({provider:"telegram",action:"link",code,userId:999})});
}

describe("Telegram connection API",()=>{
  it("shows one membership and account ID through either linked login identity", async () => {
    const { userId, cookie, code } = seed();
    const db = openDb(process.env.DASH_DB!);
    db.prepare("UPDATE users SET plan='paid',plan_until=? WHERE id=?").run(NOW + 86400, userId);
    vi.stubEnv("TELEGRAM_BOT_USERNAME", "@WhaleWatchBot");
    expect((await POST(request(cookie, code))).status).toBe(200);
    const telegramUser = upsertUserByTgChat(db, { chatId: "777", username: "telegram-user" }, NOW + 1);
    const discordUser = loginWithDiscordIdentity(db, { id: "923456789012345678", username: "discord-user" }, NOW + 1);
    expect(telegramUser.id).toBe(userId);
    expect(discordUser.id).toBe(userId);
    for (const user of [telegramUser, discordUser]) {
      const token = issueSession(db, user.id, NOW);
      const response = await GET(new Request("https://ww.example/api/me/connections", { headers: { cookie: `ww_session=${token}` } }));
      const body = await response.json();
      expect(body.account).toEqual({ id: userId, plan: "paid", planUntil: NOW + 86400 });
      expect(body.telegramConnectUrl).toBe("https://t.me/WhaleWatchBot?start=connect");
      expect(body.telegram.connected).toBe(true);
      expect(body.discord.connected).toBe(true);
    }
    expect(db.prepare("SELECT count(*) AS n FROM users").get()).toEqual({ n: 1 });
    db.prepare("UPDATE users SET plan_until=? WHERE id=?").run(NOW - 1, userId);
    const expired = await GET(new Request("https://ww.example/api/me/connections", { headers: { cookie } }));
    expect((await expired.json()).account.plan).toBe("free");
    db.close();
  });

  it("preserves an existing Telegram membership when Discord becomes a second login", async () => {
    const db = openDb(process.env.DASH_DB!);
    const user = upsertUserByTgChat(db, { chatId: "888", username: "member" }, NOW);
    db.prepare("UPDATE users SET plan='dev',plan_until=NULL WHERE id=?").run(user.id);
    linkDiscordIdentity(db, user.id, { id: "823456789012345678", username: "member-dc" }, NOW);
    const loggedIn = loginWithDiscordIdentity(db, { id: "823456789012345678", username: "renamed" }, NOW + 1);
    const token = issueSession(db, loggedIn.id, NOW);
    const response = await GET(new Request("https://ww.example/api/me/connections", { headers: { cookie: `ww_session=${token}` } }));
    expect((await response.json()).account).toEqual({ id: user.id, plan: "dev", planUntil: null });
    expect(db.prepare("SELECT count(*) AS n FROM users").get()).toEqual({ n: 1 });
    db.close();
  });

  it("does not create a Telegram link from a malformed bot username", async () => {
    const { cookie } = seed();
    vi.stubEnv("TELEGRAM_BOT_USERNAME", "evil.example/path?start=login");
    const response = await GET(new Request("https://ww.example/api/me/connections", { headers: { cookie } }));
    expect((await response.json()).telegramConnectUrl).toBeNull();
  });
  it("binds the session user and enables safe Discord unlink without creating a new account",async()=>{
    const {userId,cookie,code}=seed();
    const response=await POST(request(cookie,code));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ok:true,telegram:{connected:true,providerUserId:"777",username:"telegram-user"}});
    const overview=await GET(new Request("https://ww.example/api/me/connections",{headers:{cookie}}));
    expect((await overview.json()).discord.canDisconnect).toBe(true);
    const db=openDb(process.env.DASH_DB!);
    expect(getUser(db,userId)?.tgChatId).toBe("777");
    expect(db.prepare("SELECT count(*) AS n FROM users").get()).toEqual({n:1});
    db.close();
    expect((await POST(request(cookie,code))).status).toBe(400);
  });

  it("rejects anonymous or cross-origin requests without burning the private proof",async()=>{
    const {cookie,code}=seed();
    expect((await POST(request("",code))).status).toBe(401);
    expect((await POST(request(cookie,code,"https://evil.example"))).status).toBe(403);
    expect((await POST(request(cookie,code))).status).toBe(200);
  });

  it("returns 409 for an existing account's Telegram ID and leaves both accounts unchanged",async()=>{
    const {userId,cookie,code}=seed();
    const db=openDb(process.env.DASH_DB!);
    const owner=upsertUserByTgChat(db,{chatId:"777",username:"original"},NOW);
    const response=await POST(request(cookie,code));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({error:"identity_conflict"});
    expect(getUser(db,userId)?.tgChatId).toBeNull();
    expect(getUser(db,owner.id)?.tgUsername).toBe("original");
    db.close();
  });

  it("returns a bounded retry time when a user exhausts verification attempts",async()=>{
    const {cookie,code}=seed();
    for(let i=0;i<10;i++)expect((await POST(request(cookie,"wwtg_"+"A".repeat(32)))).status).toBe(400);
    const limited=await POST(request(cookie,code));
    expect(limited.status).toBe(429);
    const body=await limited.json();
    expect(body.error).toBe("telegram_link_rate_limited");
    expect(body.retryAfterSec).toBeGreaterThan(0);
    expect(body.retryAfterSec).toBeLessThanOrEqual(600);
    expect(Number(limited.headers.get("retry-after"))).toBe(body.retryAfterSec);
  });

  it("rechecks the live session after reading an asynchronous request body",async()=>{
    const {userId,cookie,code}=seed();
    const req=request(cookie,code);
    const realJson=req.json.bind(req);
    Object.defineProperty(req,"json",{value:async()=>{
      const body=await realJson();
      const db=openDb(process.env.DASH_DB!);db.prepare("DELETE FROM sessions WHERE user_id=?").run(userId);db.close();
      return body;
    }});
    expect((await POST(req)).status).toBe(401);
    const db=openDb(process.env.DASH_DB!);
    expect(getUser(db,userId)?.tgChatId).toBeNull();
    expect(db.prepare("SELECT consumed_at FROM telegram_connection_codes").get()).toEqual({consumed_at:null});
    db.close();
  });
});
