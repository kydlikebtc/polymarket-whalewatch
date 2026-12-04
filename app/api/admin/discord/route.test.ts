import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../../../../lib/db";
import { resetRateLimiter } from "../../../../lib/apiGuard";
import { setDiscordSettings } from "../../../../lib/discordConfig";
import { GET, POST } from "./route";

const GUILD="123456789012345678", APP="223456789012345678", MEMBER="323456789012345678";
const PUBLIC="423456789012345678", PRIVATE="523456789012345678", BLOCKED="623456789012345678", CATEGORY="723456789012345678";
let dir: string;
beforeEach(() => {
  dir=mkdtempSync(join(tmpdir(),"discord-admin-"));
  vi.stubEnv("DASH_DB",join(dir,"data.sqlite"));
  vi.stubEnv("PUBLIC_READONLY","1"); vi.stubEnv("ADMIN_TOKEN","admin-test");
  vi.stubEnv("DISCORD_APPLICATION_ID",APP); vi.stubEnv("DISCORD_GUILD_ID",GUILD);
  vi.stubEnv("DISCORD_BOT_TOKEN","secret-bot-test"); vi.stubEnv("PUBLIC_URL","https://example.com");
  vi.stubEnv("DISCORD_PUBLIC_KEY",""); vi.stubEnv("DISCORD_CLIENT_SECRET","");
  const db=openDb(process.env.DASH_DB); setDiscordSettings(db,{memberRoleId:MEMBER}); db.close();
  resetRateLimiter();
  vi.stubGlobal("fetch",async (url: string | URL | Request) => {
    const path=String(url).replace("https://discord.com/api/v10","");
    if(path===`/guilds/${GUILD}`)return Response.json({id:GUILD,name:"WhaleWatch"});
    if(path===`/guilds/${GUILD}/roles`)return Response.json([{id:GUILD,permissions:"84992"},{id:MEMBER,permissions:"0"}]);
    if(path===`/guilds/${GUILD}/members/${APP}`)return Response.json({user:{id:APP},roles:[]});
    if(path===`/guilds/${GUILD}/channels`)return Response.json([
      {id:CATEGORY,guild_id:GUILD,name:"信号",type:4,position:0},
      {id:PUBLIC,guild_id:GUILD,name:"公开信号",type:0,parent_id:CATEGORY,position:1,permission_overwrites:[]},
      {id:PRIVATE,guild_id:GUILD,name:"会员信号",type:0,parent_id:CATEGORY,position:2,permission_overwrites:[{id:GUILD,type:0,allow:"0",deny:"1024"},{id:MEMBER,type:0,allow:"1024",deny:"0"},{id:APP,type:1,allow:"84992",deny:"0"}]},
      {id:BLOCKED,guild_id:GUILD,name:"不可发送",type:0,parent_id:CATEGORY,position:3,permission_overwrites:[{id:APP,type:1,allow:"0",deny:"2048"}]},
      {id:"823456789012345678",guild_id:GUILD,name:"语音",type:2,position:4},
    ]);
    throw new Error("Unexpected Discord request");
  });
});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();rmSync(dir,{recursive:true,force:true});});
const request=(body?:unknown,admin=true)=>new Request("https://example.com/api/admin/discord",{method:body?"POST":"GET",headers:{...(admin?{"x-admin-token":"admin-test"}:{}),"content-type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});

it("keeps Bot channel discovery and configuration admin-only",async()=>{
  expect((await POST(request({action:"channels"},false))).status).toBe(403);
  expect((await GET(request(undefined,false))).status).toBe(403);
});
it("makes outbound push ready without OAuth secret or an interactions public key",async()=>{
  const response=await GET(request()); const body=await response.json();
  expect(body.status).toMatchObject({pushConfigured:true,pushMissing:[]});
  expect(JSON.stringify(body)).not.toContain("secret-bot-test");
  expect((await POST(request({action:"settings",enabled:true}))).status).toBe(200);
});
it("lists real text channels with categories, effective bot send permission and supported audiences",async()=>{
  const response=await POST(request({action:"channels"})); expect(response.status).toBe(200);
  const body=await response.json(); expect(body.guildName).toBe("WhaleWatch");
  expect(body.channels).toHaveLength(3);
  expect(body.channels.find((c:any)=>c.id===PRIVATE)).toMatchObject({name:"会员信号",categoryName:"信号",canSend:true,audiences:["public","member"]});
  expect(body.channels.find((c:any)=>c.id===PUBLIC)).toMatchObject({audiences:["public"]});
  expect(body.channels.find((c:any)=>c.id===BLOCKED)).toMatchObject({canSend:false});
});
it("refuses saving a channel that exposes member content or denies the Bot posting permission",async()=>{
  for(const [channelId,audience] of [[PUBLIC,"member"],[BLOCKED,"public"],["923456789012345678","public"]]) {
    const result=await POST(request({action:"upsert-target",label:"unsafe",guildId:GUILD,channelId,audience}));
    expect(result.status).toBe(400);
  }
  const db=openDb(process.env.DASH_DB);
  expect(db.prepare("SELECT COUNT(*) AS n FROM discord_targets").get()).toEqual({n:0}); db.close();
});
it("saves a protected destination and can pause it even when Discord is unreachable",async()=>{
  const result=await POST(request({action:"upsert-target",label:"会员大单",guildId:GUILD,channelId:PRIVATE,audience:"member"}));
  expect(result.status).toBe(200); const {id}=await result.json();
  vi.stubGlobal("fetch",()=>Promise.reject(new Error("offline")));
  expect((await POST(request({action:"upsert-target",id,label:"会员大单",guildId:GUILD,channelId:PRIVATE,audience:"member",paused:true}))).status).toBe(200);
  const db=openDb(process.env.DASH_DB); expect(db.prepare("SELECT paused FROM discord_targets WHERE id=?").get(id)).toEqual({paused:1}); db.close();
});
it("leaves the order shadow tier out of the route strategy picker because it never pushes",async()=>{
  const body=await (await GET(request())).json();
  expect(body.strategies).toHaveLength(25);
  expect(body.strategies.map((s:{name:string})=>s.name)).not.toContain("巨鲸（合单影子）");
});
