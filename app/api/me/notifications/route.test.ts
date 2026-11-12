import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb, type DB } from "../../../../lib/db";
import { issueSession, SESSION_COOKIE } from "../../../../lib/sessions";
import { upsertUserByTgChat } from "../../../../lib/users";
import { GET, POST } from "./route";
let directory:string,db:DB,session:string,otherSession:string;
beforeEach(()=>{
  directory=mkdtempSync(join(tmpdir(),"notification-route-"));
  vi.stubEnv("DASH_DB",join(directory,"test.sqlite"));vi.stubEnv("PUBLIC_URL","");
  db=openDb(process.env.DASH_DB);const now=Math.floor(Date.now()/1000);
  const user=upsertUserByTgChat(db,{chatId:"101"},now);const other=upsertUserByTgChat(db,{chatId:"102"},now);
  session=issueSession(db,user.id,now);otherSession=issueSession(db,other.id,now);
});
afterEach(()=>{db.close();rmSync(directory,{recursive:true,force:true});vi.unstubAllEnvs();});
function req(body?:unknown,token=session,origin?:string){return new Request("https://test.example/api/me/notifications",{method:body?"POST":"GET",headers:{"content-type":"application/json",cookie:`${SESSION_COOKIE}=${token}`,...(origin?{origin}:{})},body:body?JSON.stringify(body):undefined});}
describe("personal notification API",()=>{
  it("rejects anonymous and cross-site writes, and ignores nominated user IDs",async()=>{
    expect((await GET(req(undefined,""))).status).toBe(401);
    const body={action:"save",userId:999,rule:{name:"Mine",kinds:["consensus"],channels:["inbox"]}};
    expect((await POST(req(body,session,"https://other.example"))).status).toBe(403);
    expect((await POST(req(body))).status).toBe(200);
    expect((await (await GET(req())).json()).rules).toHaveLength(1);
    expect((await (await GET(req(undefined,otherSession))).json()).rules).toHaveLength(0);
  });
  it("never edits or deletes another user's rule",async()=>{
    const created=await (await POST(req({action:"save",rule:{name:"Mine",kinds:["large"],channels:["inbox"]}}))).json();
    expect((await POST(req({action:"delete",id:created.rule.id},otherSession))).status).toBe(404);
    expect((await POST(req({action:"save",rule:{...created.rule,name:"Other"}},otherSession))).status).toBe(400);
    expect((await (await GET(req())).json()).rules[0].name).toBe("Mine");
  });
  it("lists the market alert kinds and explains what a price-cross rule is missing",async()=>{
    const listed=await (await GET(req())).json();
    expect(listed.kinds).toEqual(expect.arrayContaining(["price_cross","price_move","volume_surge","oi_change"]));
    const missing=await POST(req({action:"save",rule:{name:"C",kinds:["price_cross"],crossCents:60,channels:["inbox"]}}));
    expect(missing.status).toBe(400);
    expect((await missing.json()).error).toBe("价格穿越要填市场 ID（0x 开头的 64 位十六进制）");
    const saved=await (await POST(req({action:"save",rule:{name:"C",kinds:["price_cross"],conditionId:"0x"+"C".repeat(64),crossCents:60,channels:["inbox"]}}))).json();
    expect(saved.rule).toMatchObject({conditionId:"0x"+"c".repeat(64),crossCents:60,crossOutcome:0,crossDirection:"either"});
  });
});
