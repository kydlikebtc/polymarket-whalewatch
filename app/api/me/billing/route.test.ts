import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { openDb, type DB } from "../../../../lib/db";
import { initializeBillingSchema } from "../../../../lib/billingSchema";
import { createBillingOrder, createRedeemCode, saveBillingProduct } from "../../../../lib/billing";
import { issueSession, SESSION_COOKIE } from "../../../../lib/sessions";
import { getUser, upsertUserByTgChat } from "../../../../lib/users";
import { GET, POST } from "./route";
import { GET as adminGet, POST as adminPost } from "../../admin/billing/route";
import { POST as webhookPost } from "../../billing/stripe/webhook/route";

let dir:string;
let db:DB;
let session:string;
let userId:number;
let otherId:number;
const NOW=Math.floor(Date.now()/1000);
beforeEach(() => {
  dir=mkdtempSync(join(tmpdir(),"billing-route-"));
  vi.stubEnv("DASH_DB",join(dir,"test.sqlite"));
  vi.stubEnv("PUBLIC_READONLY","1"); vi.stubEnv("ADMIN_TOKEN","billing-test-admin");
  vi.stubEnv("BILLING_MANUAL_ENABLED","1");
  vi.stubEnv("STRIPE_SECRET_KEY",""); vi.stubEnv("STRIPE_WEBHOOK_SECRET","");
  db=openDb(process.env.DASH_DB);
  userId=upsertUserByTgChat(db,{chatId:"one"},NOW).id;
  otherId=upsertUserByTgChat(db,{chatId:"two"},NOW).id;
  session=issueSession(db,userId,NOW);
  initializeBillingSchema(db);
  saveBillingProduct(db,{id:"member",name:"Member",plan:"paid",durationDays:30,amountMinor:2000,currency:"usd",currencyDecimals:2,
    active:true,manualEnabled:true,manualInstructions:"Operator instructions",stripePriceId:null,billingMode:"prepaid"},NOW);
});
afterEach(() => {db.close();rmSync(dir,{recursive:true,force:true});vi.unstubAllEnvs();vi.unstubAllGlobals();});
function request(path:string,body?:unknown,admin=false,withSession=true,origin?:string) {
  return new Request(`https://members.example.com${path}`,{
    method:body ? "POST" : "GET",
    headers:{"content-type":"application/json",...(withSession ? {cookie:`${SESSION_COOKIE}=${session}`} : {}),
      ...(admin ? {"x-admin-token":"billing-test-admin"} : {}),...(origin ? {origin} : {})},
    body:body ? JSON.stringify(body) : undefined,
  });
}
describe("billing route authorization",() => {
  it("requires a user session for self routes and admin credentials for admin routes",async () => {
    expect((await GET(request("/api/me/billing",undefined,false,false))).status).toBe(401);
    expect((await adminGet(request("/api/admin/billing"))).status).toBe(401);
    expect((await adminPost(request("/api/admin/billing",{action:"createCode",plan:"paid",durationDays:1,maxUses:1,expiresAt:null}))).status).toBe(401);
  });
  it("cannot self-confirm a payment or nominate a different owner",async () => {
    expect((await POST(request("/api/me/billing",{action:"confirmOrder",orderId:"other"}))).status).toBe(400);
    expect((await POST(request("/api/me/billing",{action:"order",productId:"member",provider:"manual",requestId:"request-owner-one",userId:otherId}))).status).toBe(400);
    expect(getUser(db,userId)?.plan).toBe("free");
    expect(getUser(db,otherId)?.plan).toBe("free");
  });
  it("creates an owned pending order, then an admin confirmation changes real membership",async () => {
    const response=await POST(request("/api/me/billing",{action:"order",productId:"member",provider:"manual",requestId:"request-owner-one"}));
    expect(response.status).toBe(200);
    const body=await response.json();
    expect(body.order.status).toBe("pending");
    expect(getUser(db,userId)?.plan).toBe("free");
    const confirmed=await adminPost(request("/api/admin/billing",{action:"confirmOrder",orderId:body.order.id,transactionId:"bank-confirmed-one",amountMinor:2000,currency:"usd",note:"secret-receipt-note"},true));
    expect(confirmed.status).toBe(200);
    expect(getUser(db,userId)?.plan).toBe("paid");
    const view=await (await GET(request("/api/me/billing"))).json();
    expect(view.orders).toHaveLength(1);
    expect(JSON.stringify(view)).not.toContain("secret-receipt-note");
    expect(JSON.stringify(view)).not.toContain("bank-confirmed-one");
    const admin=await (await adminGet(request("/api/admin/billing",undefined,true))).json();
    expect(admin.payments[0]).toMatchObject({transactionId:"bank-confirmed-one",note:"secret-receipt-note",amountMinor:2000});
    expect(admin.grants[0]).toMatchObject({ownerUserId:userId,sourceType:"payment"});
    const repeated=await POST(request("/api/me/billing",{action:"order",productId:"member",provider:"manual",requestId:"request-owner-one"}));
    expect((await repeated.json()).order.status).toBe("paid");
  });
  it("self view excludes another user's orders and redemption applies only to the session",async () => {
    createBillingOrder(db,{userId:otherId,productId:"member",provider:"manual",requestId:"other-request-one"},NOW);
    const code=createRedeemCode(db,{plan:"paid",durationDays:7,maxUses:1,expiresAt:null},NOW).code;
    expect((await POST(request("/api/me/billing",{action:"redeem",code}))).status).toBe(200);
    expect(getUser(db,userId)?.plan).toBe("paid");
    expect(getUser(db,otherId)?.plan).toBe("free");
    const view=await (await GET(request("/api/me/billing"))).json();
    expect(view.orders).toHaveLength(0);
  });
  it("rejects cross-origin writes and suspended users without redeeming the code",async () => {
    const code=createRedeemCode(db,{plan:"paid",durationDays:7,maxUses:1,expiresAt:null},NOW).code;
    expect((await POST(request("/api/me/billing",{action:"redeem",code},false,true,"https://attacker.example"))).status).toBe(403);
    db.prepare("UPDATE users SET status='suspended' WHERE id=?").run(userId);
    expect((await POST(request("/api/me/billing",{action:"redeem",code}))).status).toBe(401);
    expect(db.prepare("SELECT uses FROM billing_redeem_codes").get()).toEqual({uses:0});
  });
  it("does not expose provider secrets and cleanly disables an unconfigured webhook",async () => {
    const view=await (await adminGet(request("/api/admin/billing",undefined,true))).json();
    expect(view.providers.stripe.enabled).toBe(false);
    expect(JSON.stringify(view)).not.toContain("STRIPE_SECRET_KEY");
    const response=await webhookPost(new Request("https://members.example.com/api/billing/stripe/webhook",{method:"POST",body:"{}"}));
    expect(response.status).toBe(503);
    expect(getUser(db,userId)?.plan).toBe("free");
  });
  it("requires session ownership for Portal sessions and does not accept client customer IDs",async () => {
    const env={STRIPE_SECRET_KEY:"sk_test_fixture",STRIPE_WEBHOOK_SECRET:"whsec_fixture",STRIPE_ACCOUNT_ID:"acct_fixture",
      STRIPE_LIVE_MODE:"0",PUBLIC_URL:"https://members.example.com"};
    Object.entries(env).forEach(([key,value])=>vi.stubEnv(key,value));
    saveBillingProduct(db,{id:"stripe-member",name:"Stripe member",plan:"paid",durationDays:30,amountMinor:2000,currency:"usd",currencyDecimals:2,
      active:true,manualEnabled:false,manualInstructions:null,stripePriceId:"price_member",billingMode:"subscription"},NOW);
    const own=createBillingOrder(db,{userId,productId:"stripe-member",provider:"stripe",requestId:"own-stripe-order"},NOW);
    const other=createBillingOrder(db,{userId:otherId,productId:"stripe-member",provider:"stripe",requestId:"other-stripe-order"},NOW);
    db.prepare("UPDATE billing_orders SET customer_id='cus_own',subscription_id='sub_own' WHERE id=?").run(own.id);
    db.prepare("UPDATE billing_orders SET customer_id='cus_other',subscription_id='sub_other' WHERE id=?").run(other.id);
    vi.stubGlobal("fetch",async(input:RequestInfo|URL,init?:RequestInit)=>{
      if(String(input).endsWith("/v1/account"))return Response.json({id:"acct_fixture"});
      expect(new URLSearchParams(String(init?.body)).get("customer")).toBe("cus_own");
      return Response.json({id:"bps_own",customer:"cus_own",url:"https://billing.stripe.com/p/session/own"});
    });
    expect((await POST(request("/api/me/billing",{action:"portal"},false,false))).status).toBe(401);
    expect((await POST(request("/api/me/billing",{action:"portal",orderId:other.id}))).status).toBe(404);
    expect((await POST(request("/api/me/billing",{action:"portal",customerId:"cus_other"}))).status).toBe(400);
    const response=await POST(request("/api/me/billing",{action:"portal",orderId:own.id}));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ok:true,portalUrl:"https://billing.stripe.com/p/session/own"});
    expect(getUser(db,userId)?.plan).toBe("free");
    vi.stubEnv("STRIPE_SECRET_KEY","");
    expect((await POST(request("/api/me/billing",{action:"portal"}))).status).toBe(503);
  });
  it("cancels only the current user's pending order and retains terminal order facts",async()=>{
    const own=createBillingOrder(db,{userId,productId:"member",provider:"manual",requestId:"own-pending-order"},NOW);
    const other=createBillingOrder(db,{userId:otherId,productId:"member",provider:"manual",requestId:"other-pending-order"},NOW);
    expect((await POST(request("/api/me/billing",{action:"cancelOrder",orderId:other.id}))).status).toBe(404);
    const response=await POST(request("/api/me/billing",{action:"cancelOrder",orderId:own.id}));
    expect(response.status).toBe(200);
    expect((await response.json()).order.status).toBe("canceled");
    expect((await POST(request("/api/me/billing",{action:"cancelOrder",orderId:own.id}))).status).toBe(200);
    expect(db.prepare("SELECT COUNT(*) AS n FROM billing_orders").get()).toEqual({n:2});
    const paid=createBillingOrder(db,{userId,productId:"member",provider:"manual",requestId:"own-next-purchase"},NOW);
    await adminPost(request("/api/admin/billing",{action:"confirmOrder",orderId:paid.id,transactionId:"paid-tx-one",amountMinor:2000,currency:"usd"},true));
    expect((await POST(request("/api/me/billing",{action:"cancelOrder",orderId:paid.id}))).status).toBe(409);
    expect(getUser(db,userId)?.plan).toBe("paid");
  });
  it("accepts a public-origin request through an internal reverse-proxy URL",async()=>{
    vi.stubEnv("PUBLIC_URL","https://members.example.com");
    const code=createRedeemCode(db,{plan:"paid",durationDays:7,maxUses:1,expiresAt:null},NOW).code;
    const req=new Request("http://localhost:3000/api/me/billing",{method:"POST",headers:{
      "content-type":"application/json",origin:"https://members.example.com","sec-fetch-site":"same-origin",cookie:`${SESSION_COOKIE}=${session}`,
    },body:JSON.stringify({action:"redeem",code})});
    expect((await POST(req)).status).toBe(200);
    expect(getUser(db,userId)?.plan).toBe("paid");
  });
});
