import { createHmac } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { initializeBillingSchema } from "./billingSchema";
import { createBillingOrder, getBillingOrder, getBillingOverview, listMembershipGrants, saveBillingProduct } from "./billing";
import { cancelBillingOrder,createStripeCheckout, createStripePortal, handleStripeWebhook, verifyStripeSignature } from "./billingProviders";
import { getUser, upsertUserByTgChat } from "./users";

const NOW = 1_800_000_000;
const END = NOW + 2_592_000;
const env = {
  STRIPE_SECRET_KEY:"sk_test_fixture", STRIPE_WEBHOOK_SECRET:"whsec_fixture",
  STRIPE_ACCOUNT_ID:"acct_fixture", STRIPE_LIVE_MODE:"0", PUBLIC_URL:"https://members.example.com",
};
let db:DB;
let userId:number;
let orderId:string;
const signature = (raw:string, at=NOW) => `t=${at},v1=${createHmac("sha256",env.STRIPE_WEBHOOK_SECRET).update(`${at}.${raw}`).digest("hex")}`;
function event(id:string,type:string,object:Record<string,unknown>) {
  return JSON.stringify({ id,object:"event",type,created:NOW,livemode:false,data:{object} });
}
function seed(mode:"prepaid"|"subscription" = "subscription") {
  saveBillingProduct(db,{ id:"member",name:"Member",plan:"paid",durationDays:30,amountMinor:2000,currency:"usd",currencyDecimals:2,
    active:true,manualEnabled:false,manualInstructions:null,stripePriceId:"price_member",billingMode:mode },NOW);
  const order = createBillingOrder(db,{ userId,productId:"member",provider:"stripe",requestId:"stripe-request-one" },NOW);
  orderId = order.id;
}
const invoice = (id="in_one",start=NOW,end=END) => ({
  id,object:"invoice",status:"paid",paid:true,amount_paid:2000,amount_due:2000,currency:"usd",
  subscription:"sub_one",customer:"cus_one",payment_intent:"pi_one",
  lines:{has_more:false,data:[{ id:"il_one",type:"subscription",proration:false,quantity:1,amount:2000,
    price:{id:"price_member"},period:{start,end},subscription:"sub_one" }]},
});
const subscription = () => ({ id:"sub_one",object:"subscription",status:"active",customer:"cus_one",
  metadata:{billing_order_id:orderId},items:{data:[{price:{id:"price_member"}}]} });
function fixtureFetch(extra:Record<string,unknown> = {}, captured?:{body?:URLSearchParams;key?:string}) {
  return async (input:RequestInfo|URL, init?:RequestInit) => {
    const url = new URL(String(input));
    const p = url.pathname;
    const fixture:Record<string,unknown> = {
      "/v1/account":{id:"acct_fixture"},
      "/v1/prices/price_member":{id:"price_member",active:true,unit_amount:2000,currency:"usd",type:"recurring"},
      "/v1/checkout/sessions":{id:"cs_one",url:"https://checkout.stripe.com/c/pay/cs_one"},
      "/v1/invoices/in_one":invoice(),
      "/v1/subscriptions/sub_one":subscription(),
      ...extra,
    };
    if (p === "/v1/checkout/sessions" && captured) {
      captured.body = new URLSearchParams(String(init?.body));
      captured.key = new Headers(init?.headers).get("Idempotency-Key") ?? undefined;
    }
    if (!(p in fixture)) throw new Error(`Unexpected provider path ${p}`);
    return Response.json(fixture[p]);
  };
}
beforeEach(() => {
  Object.entries(env).forEach(([k,v]) => vi.stubEnv(k,v));
  db = openDb(":memory:"); userId = upsertUserByTgChat(db,{chatId:"one"},NOW).id;
  initializeBillingSchema(db);
});
afterEach(() => { db.close();vi.unstubAllEnvs(); });

describe("Stripe boundary", () => {
  it("checks raw-body signatures, timestamp tolerance and all v1 rotation signatures", () => {
    const raw = event("evt_one","unhandled",{id:"obj"});
    expect(verifyStripeSignature(raw,signature(raw),env.STRIPE_WEBHOOK_SECRET,NOW)).toBe(true);
    expect(verifyStripeSignature(raw,`t=${NOW},v1=${"0".repeat(64)},${signature(raw).split(",")[1]}`,env.STRIPE_WEBHOOK_SECRET,NOW)).toBe(true);
    expect(verifyStripeSignature(raw+" ",signature(raw),env.STRIPE_WEBHOOK_SECRET,NOW)).toBe(false);
    expect(verifyStripeSignature(raw,signature(raw,NOW-301),env.STRIPE_WEBHOOK_SECRET,NOW)).toBe(false);
    expect(verifyStripeSignature(raw,signature(raw,NOW+301),env.STRIPE_WEBHOOK_SECRET,NOW)).toBe(false);
  });
  it("creates a server-owned Checkout with exact terms and a stable idempotency key", async () => {
    seed(); const captured:{body?:URLSearchParams;key?:string} = {};
    const result = await createStripeCheckout(db,orderId,userId,{nowSec:NOW,fetchFn:fixtureFetch({},captured)});
    expect(result.checkoutUrl).toBe("https://checkout.stripe.com/c/pay/cs_one");
    expect(captured.body?.get("line_items[0][price]")).toBe("price_member");
    expect(captured.body?.get("subscription_data[metadata][billing_order_id]")).toBe(orderId);
    expect(captured.body?.get("client_reference_id")).toBe(orderId);
    expect(captured.key).toContain(orderId);
    expect(getUser(db,userId)?.plan).toBe("free");
    const again = await createStripeCheckout(db,orderId,userId,{nowSec:NOW,fetchFn:async()=>{throw Error("should use saved Checkout");}});
    expect(again.checkoutUrl).toBe(result.checkoutUrl);
  });
  it("opens a Billing Portal for the current owner's verified customer only", async () => {
    seed();
    db.prepare("UPDATE billing_orders SET customer_id='cus_one',subscription_id='sub_one' WHERE id=?").run(orderId);
    let postedCustomer:string|null=null;
    const fetchFn:typeof fetch=async (input,init)=>{
      if (String(input).endsWith("/v1/account")) return Response.json({id:"acct_fixture"});
      expect(String(input)).toBe("https://api.stripe.com/v1/billing_portal/sessions");
      const form=new URLSearchParams(String(init?.body));
      postedCustomer=form.get("customer");
      expect(form.get("return_url")).toBe("https://members.example.com/me");
      return Response.json({id:"bps_one",customer:"cus_one",url:"https://billing.stripe.com/p/session/one"});
    };
    const portal=await createStripePortal(db,userId,undefined,{fetchFn,nowSec:NOW});
    expect(portal.portalUrl).toBe("https://billing.stripe.com/p/session/one");
    expect(postedCustomer).toBe("cus_one");
    await expect(createStripePortal(db,userId+1,orderId,{fetchFn,nowSec:NOW})).rejects.toThrow(/not found/i);
    expect(getUser(db,userId)?.plan).toBe("free");
  });
  it("blocks another user's order and mismatched merchant or configured price", async () => {
    seed();
    await expect(createStripeCheckout(db,orderId,userId+1,{nowSec:NOW,fetchFn:fixtureFetch()})).rejects.toThrow(/Order not found/);
    await expect(createStripeCheckout(db,orderId,userId,{nowSec:NOW,fetchFn:fixtureFetch({"/v1/account":{id:"acct_other"}})})).rejects.toThrow(/account/i);
    await expect(createStripeCheckout(db,orderId,userId,{nowSec:NOW,fetchFn:fixtureFetch({"/v1/prices/price_member":{id:"price_member",active:true,unit_amount:1,currency:"usd",type:"recurring"}})})).rejects.toThrow(/price/i);
    expect(getUser(db,userId)?.plan).toBe("free");
  });
  it("does not create a second Checkout after the provider idempotency retention window", async () => {
    seed();
    const failAfterCreate = fixtureFetch({"/v1/checkout/sessions":{id:"cs_uncertain",url:null}});
    await expect(createStripeCheckout(db,orderId,userId,{nowSec:NOW,fetchFn:failAfterCreate})).rejects.toThrow(/Checkout URL/);
    await expect(createStripeCheckout(db,orderId,userId,{nowSec:NOW+86_400,fetchFn:fixtureFetch()})).rejects.toThrow(/review/i);
    expect(getBillingOrder(db,orderId)?.checkout_session_id).toBeNull();
  });
  it("expires a verified open unpaid Checkout before canceling the local order",async()=>{
    seed();
    db.prepare("UPDATE billing_orders SET checkout_session_id='cs_one',checkout_started_at=? WHERE id=?").run(NOW,orderId);
    const session={id:"cs_one",metadata:{billing_order_id:orderId},client_reference_id:orderId,mode:"subscription",status:"open",payment_status:"unpaid"};
    const canceled=await cancelBillingOrder(db,orderId,userId,{nowSec:NOW,fetchFn:fixtureFetch({
      "/v1/checkout/sessions/cs_one":session,
      "/v1/checkout/sessions/cs_one/expire":{...session,status:"expired"},
    })});
    expect(canceled.order.status).toBe("canceled");
    expect(getUser(db,userId)?.plan).toBe("free");
  });
  it("refuses cancellation when Stripe reports complete, processing or paid",async()=>{
    seed();
    db.prepare("UPDATE billing_orders SET checkout_session_id='cs_one',checkout_started_at=? WHERE id=?").run(NOW,orderId);
    const session={id:"cs_one",metadata:{billing_order_id:orderId},client_reference_id:orderId,mode:"subscription",status:"complete",payment_status:"unpaid"};
    await expect(cancelBillingOrder(db,orderId,userId,{nowSec:NOW,fetchFn:fixtureFetch({"/v1/checkout/sessions/cs_one":session})})).rejects.toThrow(/paid|processing|complete/i);
    expect(getBillingOrder(db,orderId)?.status).toBe("pending");
  });
  it("recovers a lost Checkout response by order metadata before safe cancellation",async()=>{
    seed();
    db.prepare("UPDATE billing_orders SET checkout_started_at=? WHERE id=?").run(NOW,orderId);
    const session={id:"cs_lost",metadata:{billing_order_id:orderId},client_reference_id:orderId,mode:"subscription",status:"expired",payment_status:"unpaid"};
    const result=await cancelBillingOrder(db,orderId,userId,{nowSec:NOW+86400,fetchFn:fixtureFetch({
      "/v1/checkout/sessions":{has_more:false,data:[session]},
    })});
    expect(result.order.status).toBe("expired");
    expect(getBillingOrder(db,orderId)?.checkout_session_id).toBe("cs_lost");
  });
  it("leaves uncertain Stripe creation pending when no matching session can be confirmed",async()=>{
    seed();
    db.prepare("UPDATE billing_orders SET checkout_started_at=? WHERE id=?").run(NOW,orderId);
    await expect(cancelBillingOrder(db,orderId,userId,{nowSec:NOW,fetchFn:fixtureFetch({
      "/v1/checkout/sessions":{has_more:false,data:[]},
    })})).rejects.toThrow(/review|uncertain/i);
    expect(getBillingOrder(db,orderId)?.status).toBe("pending");
  });
  it("retains pending facts when payment wins a race with provider expiration",async()=>{
    seed();
    db.prepare("UPDATE billing_orders SET checkout_session_id='cs_one',checkout_started_at=? WHERE id=?").run(NOW,orderId);
    const base={id:"cs_one",metadata:{billing_order_id:orderId},client_reference_id:orderId,mode:"subscription"};
    let reads=0;
    const fetchFn:typeof fetch=async(input)=>{
      const path=new URL(String(input)).pathname;
      if(path==="/v1/account")return Response.json({id:"acct_fixture"});
      if(path.endsWith("/expire"))return Response.json({error:"already completed"},{status:400});
      if(path==="/v1/checkout/sessions/cs_one")return Response.json({...base,status:++reads===1?"open":"complete",payment_status:reads===1?"unpaid":"paid"});
      throw new Error(`Unexpected provider path ${path}`);
    };
    await expect(cancelBillingOrder(db,orderId,userId,{fetchFn,nowSec:NOW})).rejects.toThrow(/paid|processing/i);
    expect(getBillingOrder(db,orderId)?.status).toBe("pending");
  });
  it("uses a verified expired-session webhook to release an unpaid order",async()=>{
    seed();
    const raw=event("evt_expired","checkout.session.expired",{id:"cs_one"});
    await handleStripeWebhook(db,raw,signature(raw),{nowSec:NOW,fetchFn:fixtureFetch({
      "/v1/checkout/sessions/cs_one":{id:"cs_one",metadata:{billing_order_id:orderId},client_reference_id:orderId,mode:"subscription",status:"expired",payment_status:"unpaid"},
    })});
    expect(getBillingOrder(db,orderId)?.status).toBe("expired");
    expect(getUser(db,userId)?.plan).toBe("free");
  });
  it("rejects forged callbacks and wrong live mode before creating payment facts", async () => {
    seed(); const raw=event("evt_one","invoice.paid",{id:"in_one"});
    await expect(handleStripeWebhook(db,raw,"t=1,v1=bad",{nowSec:NOW,fetchFn:fixtureFetch()})).rejects.toThrow(/signature/i);
    const live=raw.replace('"livemode":false','"livemode":true');
    await expect(handleStripeWebhook(db,live,signature(live),{nowSec:NOW,fetchFn:fixtureFetch()})).rejects.toThrow(/mode/i);
    expect(getUser(db,userId)?.plan).toBe("free");
  });
  it("processes invoice before Checkout, deduplicates event and invoice identities", async () => {
    seed(); const raw=event("evt_one","invoice.paid",{id:"in_one"});
    await handleStripeWebhook(db,raw,signature(raw),{nowSec:NOW,fetchFn:fixtureFetch()});
    await handleStripeWebhook(db,raw,signature(raw),{nowSec:NOW,fetchFn:async()=>{throw Error("no provider call for duplicate event");}});
    const duplicate=event("evt_two","invoice.payment_succeeded",{id:"in_one"});
    await handleStripeWebhook(db,duplicate,signature(duplicate),{nowSec:NOW,fetchFn:fixtureFetch()});
    expect(getUser(db,userId)?.planUntil).toBe(END);
    expect(listMembershipGrants(db,userId)).toHaveLength(1);
    expect(getBillingOrder(db,orderId)?.subscription_id).toBe("sub_one");
  });
  it("records refunds arriving before payment and does not resurrect refunded invoices", async () => {
    seed();
    const raw=event("evt_refund","refund.created",{id:"re_one"});
    const fetchFn=fixtureFetch({"/v1/refunds/re_one":{id:"re_one",status:"succeeded",amount:2000,currency:"usd",charge:"ch_one"},
      "/v1/charges/ch_one":{id:"ch_one",invoice:"in_one",payment_intent:"pi_one",amount:2000,currency:"usd"}});
    await handleStripeWebhook(db,raw,signature(raw),{nowSec:NOW,fetchFn});
    const paid=event("evt_paid","invoice.paid",{id:"in_one"});
    await handleStripeWebhook(db,paid,signature(paid),{nowSec:NOW,fetchFn});
    expect(getUser(db,userId)?.plan).toBe("free");
    expect(getBillingOrder(db,orderId)?.status).toBe("refunded");
    expect(listMembershipGrants(db,userId)[0].revokedAt).toBe(NOW);
  });
  it("cancellation and failed renewals retain the already paid period", async () => {
    seed(); const paid=event("evt_paid","invoice.paid",{id:"in_one"});
    await handleStripeWebhook(db,paid,signature(paid),{nowSec:NOW,fetchFn:fixtureFetch()});
    const failed=event("evt_failed","invoice.payment_failed",{id:"in_one"});
    await handleStripeWebhook(db,failed,signature(failed),{nowSec:NOW,fetchFn:fixtureFetch({
      "/v1/invoices/in_one":{...invoice(),paid:false,status:"open"},
      "/v1/subscriptions/sub_one":{...subscription(),status:"past_due"},
    })});
    expect(getBillingOverview(db,userId,NOW).subscriptions[0].status).toBe("past_due");
    const canceled=event("evt_canceled","customer.subscription.deleted",{id:"sub_one"});
    await handleStripeWebhook(db,canceled,signature(canceled),{nowSec:NOW,fetchFn:fixtureFetch({
      "/v1/subscriptions/sub_one":{...subscription(),status:"canceled",cancel_at_period_end:true},
    })});
    expect(getBillingOverview(db,userId,NOW).subscriptions[0]).toMatchObject({status:"canceled",cancelAtPeriodEnd:true,paidUntil:END});
    const older=event("evt_older","customer.subscription.updated",{id:"sub_one"}).replace(`"created":${NOW}`,`"created":${NOW-10}`);
    await handleStripeWebhook(db,older,signature(older),{nowSec:NOW,fetchFn:fixtureFetch()});
    expect(getBillingOverview(db,userId,NOW).subscriptions[0].status).toBe("canceled");
    expect(getUser(db,userId)?.planUntil).toBe(END);
  });
  it("validates subscription invoice amount, price and period before recording the event", async () => {
    seed(); const raw=event("evt_one","invoice.paid",{id:"in_one"});
    const invalid={...invoice(),amount_paid:1};
    await expect(handleStripeWebhook(db,raw,signature(raw),{nowSec:NOW,fetchFn:fixtureFetch({"/v1/invoices/in_one":invalid})})).rejects.toThrow(/amount/i);
    expect(db.prepare("SELECT COUNT(*) AS n FROM billing_events").get()).toEqual({n:0});
    expect(getUser(db,userId)?.plan).toBe("free");
  });
  it("ignores unrelated merchant invoices instead of granting or endlessly retrying them", async () => {
    seed(); const raw=event("evt_unrelated","invoice.paid",{id:"in_one"});
    const result=await handleStripeWebhook(db,raw,signature(raw),{nowSec:NOW,fetchFn:fixtureFetch({
      "/v1/subscriptions/sub_one":{...subscription(),metadata:{}},
    })});
    expect(result.ok).toBe(true);
    expect(getUser(db,userId)?.plan).toBe("free");
    expect(db.prepare("SELECT status FROM billing_events WHERE event_id='evt_unrelated'").get()).toEqual({status:"ignored"});
  });
  it("only confirmed payment-mode Checkout grants prepaid membership", async () => {
    seed("prepaid");
    const session={id:"cs_one",metadata:{billing_order_id:orderId},client_reference_id:orderId,mode:"payment",
      status:"complete",payment_status:"paid",amount_total:2000,currency:"usd",payment_intent:"pi_one",customer:"cus_one"};
    const intent={id:"pi_one",status:"succeeded",amount_received:2000,currency:"usd",metadata:{billing_order_id:orderId}};
    const raw=event("evt_checkout","checkout.session.completed",{id:"cs_one"});
    await handleStripeWebhook(db,raw,signature(raw),{nowSec:NOW,fetchFn:fixtureFetch({
      "/v1/checkout/sessions/cs_one":session,"/v1/payment_intents/pi_one":intent,
      "/v1/checkout/sessions/cs_one/line_items":{has_more:false,data:[{price:{id:"price_member"},quantity:1}]},
    })});
    expect(getUser(db,userId)?.planUntil).toBe(END);
  });
});
