import { createHmac, timingSafeEqual } from "crypto";
import type { DB } from "./db";
import {
  BillingError, closeUnpaidBillingOrder,getBillingOrder, getBillingProviderStatus, publicBillingOrder,
  recordBillingPayment, recordBillingRefund, type BillingOrder, type PaymentFact, type RefundFact,
} from "./billing";
import { getUser } from "./users";

type Json = Record<string, unknown>;
type Dependencies = { fetchFn?:typeof fetch;nowSec?:number;env?:NodeJS.ProcessEnv };
const object = (v:unknown):Json => v && typeof v === "object" && !Array.isArray(v) ? v as Json : {};
const list = (v:unknown):Json[] => Array.isArray(v) ? v.map(object) : [];
const id = (v:unknown):string => typeof v === "string" ? v : typeof object(v).id === "string" ? String(object(v).id) : "";
function providerId(v:unknown,prefix:string) {
  const value = id(v);
  if (!new RegExp(`^${prefix}_[A-Za-z0-9_]+$`).test(value)) throw new BillingError("Invalid provider object id");
  return value;
}
function options(deps:Dependencies) {
  const env = deps.env ?? process.env;
  if (!getBillingProviderStatus(env).stripe.enabled) throw new BillingError("Stripe disabled or unconfigured",503);
  return { env,fetchFn:deps.fetchFn ?? fetch,nowSec:deps.nowSec ?? Math.floor(Date.now()/1000) };
}
/** No SDK dependency. Version-pinned REST is kept behind one authenticated adapter. */
async function stripeRequest(path:string,o:ReturnType<typeof options>,body?:URLSearchParams,idempotencyKey?:string):Promise<Json> {
  let response:Response;
  try {
    response = await o.fetchFn(`https://api.stripe.com/v1/${path}`,{
      method:body ? "POST" : "GET",
      headers:{Authorization:`Bearer ${o.env.STRIPE_SECRET_KEY}`,"Stripe-Version":"2025-02-24.acacia",
        ...(body ? {"Content-Type":"application/x-www-form-urlencoded"} : {}),
        ...(idempotencyKey ? {"Idempotency-Key":idempotencyKey} : {})},
      body:body?.toString(),signal:AbortSignal.timeout(8000),
    });
  } catch { throw new BillingError("Payment provider temporarily unavailable",502); }
  if (!response.ok) throw new BillingError("Payment provider rejected the request",502);
  const raw = await response.text();
  if (raw.length > 1_000_000) throw new BillingError("Payment provider response too large",502);
  try { return object(JSON.parse(raw)); }
  catch { throw new BillingError("Invalid payment provider response",502); }
}
async function checkAccount(o:ReturnType<typeof options>) {
  const account = await stripeRequest("account",o);
  if (account.id !== o.env.STRIPE_ACCOUNT_ID) throw new BillingError("Stripe merchant account mismatch",503);
}
function assertOrder(db:DB,orderId:unknown,mode?:BillingOrder["billing_mode"]) {
  const order = typeof orderId === "string" ? getBillingOrder(db,orderId) : null;
  if (!order || order.provider !== "stripe" || (mode && order.billing_mode !== mode)) throw new BillingError("Stripe order not found",404);
  return order;
}
function bindObjects(db:DB,order:BillingOrder,refs:{sessionId?:string;subscriptionId?:string;customerId?:string}) {
  const current = getBillingOrder(db,order.id)!;
  for (const [key,value] of [["checkout_session_id",refs.sessionId],["subscription_id",refs.subscriptionId],["customer_id",refs.customerId]] as const) {
    if (value && current[key] && current[key] !== value) throw new BillingError("Stripe object ownership mismatch",409);
    if (value) db.prepare(`UPDATE billing_orders SET ${key}=? WHERE id=?`).run(value,order.id);
  }
}
function verifyCheckoutOwner(session:Json,order:BillingOrder) {
  const sessionId=providerId(session.id,"cs");
  if(object(session.metadata).billing_order_id !== order.id || session.client_reference_id !== order.id ||
    session.mode !== (order.billing_mode === "subscription" ? "subscription" : "payment") ||
    (order.checkout_session_id && order.checkout_session_id !== sessionId)) {
    throw new BillingError("Checkout ownership mismatch",409);
  }
  return sessionId;
}
async function findOrderCheckout(order:BillingOrder,o:ReturnType<typeof options>):Promise<Json> {
  if(order.checkout_session_id) {
    const session=await stripeRequest(`checkout/sessions/${providerId(order.checkout_session_id,"cs")}`,o);
    verifyCheckoutOwner(session,order);
    return session;
  }
  // A timed-out creation can have succeeded remotely. Search only the known
  // attempt interval, matching both server-written ownership identifiers.
  let cursor:string|undefined;
  let found:Json|undefined;
  for(let page=0;page<5;page++) {
    const query=new URLSearchParams({limit:"100","created[gte]":String(Math.max(0,(order.checkout_started_at ?? order.created_at)-60))});
    if(cursor)query.set("starting_after",cursor);
    const result=await stripeRequest(`checkout/sessions?${query}`,o);
    const sessions=list(result.data);
    for(const session of sessions) {
      if(object(session.metadata).billing_order_id !== order.id || session.client_reference_id !== order.id)continue;
      verifyCheckoutOwner(session,order);
      if(found && found.id !== session.id)throw new BillingError("Multiple Checkouts require operator review",409);
      found=session;
    }
    if(result.has_more !== true) {
      if(found)return found;
      throw new BillingError("Uncertain Checkout could not be confirmed; retry or request operator review",409);
    }
    cursor=providerId(sessions.at(-1)?.id,"cs");
  }
  throw new BillingError("Checkout recovery requires operator review",409);
}

export async function cancelBillingOrder(db:DB,orderId:string,userId:number,deps:Dependencies={}) {
  const at=deps.nowSec ?? Math.floor(Date.now()/1000);
  const order=getBillingOrder(db,orderId);
  const user=getUser(db,userId);
  if(!order || order.owner_user_id !== userId || !user || user.status !== "active")throw new BillingError("Order not found",404);
  if(order.status === "canceled" || order.status === "expired")return {order:publicBillingOrder(order)};
  if(order.status !== "pending")throw new BillingError("A paid order cannot be canceled",409);
  if(order.provider === "manual" || (order.checkout_started_at == null && !order.checkout_session_id)) {
    return {order:publicBillingOrder(closeUnpaidBillingOrder(db,orderId,userId,order.expires_at<=at ? "expired" : "canceled",false,at))};
  }
  const o=options(deps);
  await checkAccount(o);
  let session=await findOrderCheckout(order,o);
  const sessionId=verifyCheckoutOwner(session,order);
  const alreadyExpired=session.status === "expired";
  if(session.status === "open" && session.payment_status === "unpaid") {
    try {
      session=await stripeRequest(`checkout/sessions/${sessionId}/expire`,o,new URLSearchParams(),`billing:expire:${order.id}`);
    } catch {
      // A payment or previous expiration may have won the race. Re-read the
      // provider result; never turn an API error into a local cancellation.
      session=await stripeRequest(`checkout/sessions/${sessionId}`,o);
    }
  }
  verifyCheckoutOwner(session,order);
  if(session.status !== "expired" || session.payment_status !== "unpaid") {
    throw new BillingError("Checkout is paid or processing; cancellation cannot discard its payment",409);
  }
  const closed=db.transaction(()=>{
    bindObjects(db,order,{sessionId});
    return closeUnpaidBillingOrder(db,order.id,userId,alreadyExpired || order.expires_at<=at ? "expired" : "canceled",true,at);
  }).immediate();
  return {order:publicBillingOrder(closed)};
}
export async function createStripeCheckout(db:DB,orderId:string,userId:number,deps:Dependencies={}) {
  const o = options(deps);
  const order = getBillingOrder(db,orderId);
  if (!order || order.owner_user_id !== userId || order.provider !== "stripe") throw new BillingError("Order not found",404);
  if (order.status !== "pending") throw new BillingError("Order is already completed",409);
  if (order.checkout_url && o.nowSec < (order.checkout_started_at ?? order.created_at)+86400) return { order:publicBillingOrder(order),checkoutUrl:order.checkout_url };
  // Stripe may discard an idempotency key after 24h. An uncertain old request
  // must be reconciled in the merchant dashboard instead of creating another session.
  if (order.checkout_started_at != null && o.nowSec-order.checkout_started_at >= 23*3600) {
    await checkAccount(o);
    const recovered=await findOrderCheckout(order,o);
    const sessionId=verifyCheckoutOwner(recovered,order);
    if(recovered.status === "expired" && recovered.payment_status === "unpaid") {
      db.transaction(()=>{
        bindObjects(db,order,{sessionId});
        closeUnpaidBillingOrder(db,order.id,userId,"expired",true,o.nowSec);
      }).immediate();
      throw new BillingError("Checkout expired; start a new purchase",409);
    }
    if(recovered.status !== "open" || recovered.payment_status !== "unpaid") {
      throw new BillingError("Checkout is paid or processing; await payment confirmation",409);
    }
    let recoveredUrl:URL;
    try{recoveredUrl=new URL(String(recovered.url));}catch{throw new BillingError("Checkout recovery requires operator review",409);}
    if(recoveredUrl.protocol!=="https:" || recoveredUrl.hostname!=="checkout.stripe.com" || recoveredUrl.username || recoveredUrl.password)throw new BillingError("Invalid Checkout URL",502);
    db.transaction(()=>{
      bindObjects(db,order,{sessionId});
      db.prepare("UPDATE billing_orders SET checkout_url=? WHERE id=? AND status='pending'").run(recoveredUrl.toString(),order.id);
    }).immediate();
    return {order:publicBillingOrder(getBillingOrder(db,order.id)!),checkoutUrl:recoveredUrl.toString()};
  }
  await checkAccount(o);
  const price = await stripeRequest(`prices/${providerId(order.stripe_price_id,"price")}`,o);
  if (price.id !== order.stripe_price_id || price.active !== true || price.unit_amount !== order.amount_minor ||
    price.currency !== order.currency || price.type !== (order.billing_mode === "subscription" ? "recurring" : "one_time")) {
    throw new BillingError("Configured Stripe price does not match the order",409);
  }
  const returnUrl = new URL("/me",o.env.PUBLIC_URL);
  returnUrl.searchParams.set("billing","return");
  const cancelUrl = new URL("/me",o.env.PUBLIC_URL);
  cancelUrl.searchParams.set("billing","canceled");
  const form = new URLSearchParams({
    mode:order.billing_mode === "subscription" ? "subscription" : "payment",
    client_reference_id:order.id,"metadata[billing_order_id]":order.id,
    "line_items[0][price]":order.stripe_price_id!,"line_items[0][quantity]":"1",
    success_url:returnUrl.toString(),cancel_url:cancelUrl.toString(),
  });
  form.set(`${order.billing_mode === "subscription" ? "subscription_data" : "payment_intent_data"}[metadata][billing_order_id]`,order.id);
  const startedAt=db.transaction(()=>{
    const current=getBillingOrder(db,order.id)!;
    if(current.status !== "pending")throw new BillingError("Order is already completed",409);
    if(current.expires_at<=o.nowSec+1800 && current.checkout_started_at==null) {
      throw new BillingError("Order is too old for Checkout; cancel it and start a new purchase",409);
    }
    db.prepare("UPDATE billing_orders SET checkout_started_at=COALESCE(checkout_started_at,?) WHERE id=?").run(o.nowSec,order.id);
    return current.checkout_started_at ?? o.nowSec;
  }).immediate();
  form.set("expires_at",String(Math.min(startedAt+86400,order.expires_at)));
  const session = await stripeRequest("checkout/sessions",o,form,`billing:checkout:${order.id}`);
  const sessionId = providerId(session.id,"cs");
  let url:URL;
  try { url=new URL(String(session.url)); } catch { throw new BillingError("Invalid Checkout URL",502); }
  if (url.protocol !== "https:" || url.hostname !== "checkout.stripe.com" || url.username || url.password) throw new BillingError("Invalid Checkout URL",502);
  db.transaction(() => {
    if(getBillingOrder(db,order.id)?.status !== "pending")throw new BillingError("Order is already completed",409);
    bindObjects(db,order,{sessionId});
    db.prepare("UPDATE billing_orders SET checkout_url=? WHERE id=?").run(url.toString(),order.id);
  }).immediate();
  return { order:publicBillingOrder(getBillingOrder(db,order.id)!),checkoutUrl:url.toString() };
}

/** Customer IDs are selected exclusively from this account's verified order bindings. */
export async function createStripePortal(db:DB,userId:number,orderId?:string,deps:Dependencies={}) {
  const o=options(deps);
  const user=getUser(db,userId);
  if (!user || user.status !== "active") throw new BillingError("Stripe subscription not found",404);
  const order=db.prepare(`SELECT * FROM billing_orders WHERE owner_user_id=? AND provider='stripe'
    AND billing_mode='subscription' AND customer_id IS NOT NULL AND subscription_id IS NOT NULL
    ${orderId ? "AND id=?" : ""} ORDER BY created_at DESC,rowid DESC LIMIT 1`)
    .get(userId,...(orderId ? [orderId] : [])) as BillingOrder | undefined;
  if (!order) throw new BillingError("Stripe subscription not found",404);
  const customerId=providerId(order.customer_id,"cus");
  await checkAccount(o);
  const form=new URLSearchParams({customer:customerId,return_url:new URL("/me",o.env.PUBLIC_URL).toString()});
  const session=await stripeRequest("billing_portal/sessions",o,form,`billing:portal:${order.id}:${o.nowSec}`);
  if (session.customer !== customerId) throw new BillingError("Portal customer mismatch",502);
  let url:URL;
  try { url=new URL(String(session.url)); } catch { throw new BillingError("Invalid Billing Portal URL",502); }
  if (url.protocol !== "https:" || url.hostname !== "billing.stripe.com" || url.username || url.password) {
    throw new BillingError("Invalid Billing Portal URL",502);
  }
  return {portalUrl:url.toString()};
}

export function verifyStripeSignature(raw:string,header:string,secret:string,at=Math.floor(Date.now()/1000)):boolean {
  if (!secret || raw.length > 1_000_000 || header.length > 4096) return false;
  const parts = header.split(",").map(v=>v.trim().split("="));
  const timestamps = parts.filter(([k])=>k==="t");
  if (timestamps.length !== 1 || !/^\d+$/.test(timestamps[0][1] || "")) return false;
  const timestamp = Number(timestamps[0][1]);
  if (!Number.isSafeInteger(timestamp) || Math.abs(at-timestamp)>300) return false;
  const expected = createHmac("sha256",secret).update(`${timestamp}.${raw}`).digest();
  return parts.filter(([key])=>key==="v1").some(([,value]) => {
    if (!/^[0-9a-f]{64}$/.test(value || "")) return false;
    const received = Buffer.from(value,"hex");
    return received.length === expected.length && timingSafeEqual(received,expected);
  });
}
function assertAmount(order:BillingOrder,amount:unknown,currency:unknown) {
  if (amount !== order.amount_minor || currency !== order.currency) throw new BillingError("Payment amount or currency mismatch");
}
function assertSinglePrice(lines:Json,expectedPrice:string|null) {
  const rows = list(lines.data);
  const price = id(rows[0]?.price) || id(object(object(rows[0]?.pricing).price_details).price);
  if (lines.has_more === true || rows.length !== 1 || rows[0].quantity !== 1 || price !== expectedPrice) {
    throw new BillingError("Invoice or Checkout price mismatch");
  }
  return rows[0];
}
type Resolved = {
  order?:BillingOrder;payment?:PaymentFact;refund?:RefundFact;
  refs?:{sessionId?:string;subscriptionId?:string;customerId?:string};
  subscription?:{id:string;status:string;cancelAtPeriodEnd:boolean};
  closeOrder?:"expired";
};
async function resolveCheckoutExpiry(db:DB,sessionId:string,o:ReturnType<typeof options>):Promise<Resolved> {
  const session=await stripeRequest(`checkout/sessions/${providerId(sessionId,"cs")}`,o);
  const orderRef=object(session.metadata).billing_order_id;
  if(!orderRef)return {};
  const order=assertOrder(db,orderRef);
  verifyCheckoutOwner(session,order);
  if(session.status !== "expired" || session.payment_status !== "unpaid")return {};
  return {order,refs:{sessionId},closeOrder:"expired"};
}
function subscriptionState(sub:Json) {
  const status=String(sub.status);
  if (!["incomplete","incomplete_expired","trialing","active","past_due","canceled","unpaid","paused"].includes(status)) {
    throw new BillingError("Unknown subscription state",409);
  }
  return {id:providerId(sub.id,"sub"),status,cancelAtPeriodEnd:sub.cancel_at_period_end === true};
}
async function resolveSubscriptionChange(db:DB,objectId:string,eventType:string,o:ReturnType<typeof options>):Promise<Resolved> {
  let subscriptionId:string;
  if (eventType === "invoice.payment_failed") {
    const invoice=await stripeRequest(`invoices/${providerId(objectId,"in")}`,o);
    const ref=invoice.subscription || object(object(invoice.parent).subscription_details).subscription;
    if (!ref) return {};
    subscriptionId=providerId(ref,"sub");
  } else subscriptionId=providerId(objectId,"sub");
  const sub=await stripeRequest(`subscriptions/${subscriptionId}`,o);
  if (sub.id !== subscriptionId) throw new BillingError("Subscription mismatch");
  const orderRef=object(sub.metadata).billing_order_id;
  if (!orderRef) return {};
  const order=assertOrder(db,orderRef,"subscription");
  return {order,subscription:subscriptionState(sub),refs:{subscriptionId,customerId:providerId(sub.customer,"cus")}};
}
async function resolveInvoice(db:DB,invoiceId:string,o:ReturnType<typeof options>):Promise<Resolved> {
  const invoice = await stripeRequest(`invoices/${providerId(invoiceId,"in")}`,o);
  if (invoice.id !== invoiceId || invoice.status !== "paid" || invoice.paid === false) throw new BillingError("Invoice is not confirmed paid",409);
  const subscriptionRef=invoice.subscription || object(object(invoice.parent).subscription_details).subscription;
  if (!subscriptionRef) return {};
  const subscriptionId = providerId(subscriptionRef,"sub");
  const sub = await stripeRequest(`subscriptions/${subscriptionId}`,o);
  if (sub.id !== subscriptionId) throw new BillingError("Subscription mismatch");
  const orderRef=object(sub.metadata).billing_order_id;
  if (!orderRef) return {};
  const order = assertOrder(db,orderRef,"subscription");
  const customerId = providerId(invoice.customer,"cus");
  if (id(sub.customer) !== customerId) throw new BillingError("Invoice customer mismatch");
  if (!["active","past_due","canceled","unpaid","paused"].includes(String(sub.status))) throw new BillingError("Unconfirmed subscription state",409);
  assertAmount(order,invoice.amount_paid,invoice.currency);
  if (invoice.amount_due !== order.amount_minor) throw new BillingError("Invoice amount mismatch");
  const line = assertSinglePrice(object(invoice.lines),order.stripe_price_id);
  if (line.proration === true || object(object(line.parent).subscription_item_details).proration === true) throw new BillingError("Prorated invoices need manual review",409);
  const period = object(line.period);
  if (!Number.isSafeInteger(period.start) || !Number.isSafeInteger(period.end) || Number(period.start)<0 || Number(period.end)<=Number(period.start)) throw new BillingError("Invalid invoice period");
  return {order,subscription:subscriptionState(sub),refs:{subscriptionId,customerId},payment:{orderId:order.id,provider:"stripe",transactionId:invoiceId,
    amountMinor:order.amount_minor,currency:order.currency,periodStart:Number(period.start),periodEnd:Number(period.end)}};
}
async function resolveCheckout(db:DB,sessionId:string,o:ReturnType<typeof options>):Promise<Resolved> {
  const session = await stripeRequest(`checkout/sessions/${providerId(sessionId,"cs")}`,o);
  if (session.id !== sessionId) throw new BillingError("Checkout mismatch");
  const orderRef=object(session.metadata).billing_order_id;
  if (!orderRef) return {};
  const order = assertOrder(db,orderRef);
  if (session.client_reference_id !== order.id) throw new BillingError("Checkout ownership mismatch");
  if (session.mode !== (order.billing_mode === "subscription" ? "subscription" : "payment")) throw new BillingError("Checkout mode mismatch");
  const customerId = session.customer ? providerId(session.customer,"cus") : undefined;
  if (order.billing_mode === "subscription") {
    // Checkout success is only an object link. Only invoice.paid grants a confirmed period.
    const subscriptionId = providerId(session.subscription,"sub");
    return {order,refs:{sessionId,subscriptionId,customerId}};
  }
  if (session.status !== "complete" || session.payment_status !== "paid") return {order,refs:{sessionId,customerId}};
  assertAmount(order,session.amount_total,session.currency);
  const lines = await stripeRequest(`checkout/sessions/${sessionId}/line_items?limit=2`,o);
  assertSinglePrice(lines,order.stripe_price_id);
  const paymentId = providerId(session.payment_intent,"pi");
  const payment = await stripeRequest(`payment_intents/${paymentId}`,o);
  if (payment.id !== paymentId || payment.status !== "succeeded" || object(payment.metadata).billing_order_id !== order.id) throw new BillingError("Unconfirmed payment intent");
  assertAmount(order,payment.amount_received,payment.currency);
  return {order,refs:{sessionId,customerId},payment:{orderId:order.id,provider:"stripe",transactionId:paymentId,amountMinor:order.amount_minor,currency:order.currency}};
}
async function resolveRefund(db:DB,refundId:string,o:ReturnType<typeof options>):Promise<Resolved> {
  const refund = await stripeRequest(`refunds/${providerId(refundId,"re")}`,o);
  if (refund.id !== refundId) throw new BillingError("Refund mismatch");
  if (refund.status !== "succeeded") return {};
  const chargeId = providerId(refund.charge,"ch");
  const charge = await stripeRequest(`charges/${chargeId}`,o);
  if (charge.id !== chargeId || refund.currency !== charge.currency || !Number.isSafeInteger(refund.amount) || Number(refund.amount)<=0) throw new BillingError("Invalid refund facts");
  let order:BillingOrder;
  let transactionId:string;
  if (charge.invoice) {
    transactionId = providerId(charge.invoice,"in");
    const resolved = await resolveInvoice(db,transactionId,o);
    if (!resolved.order) return {};
    order = resolved.order;
  } else {
    transactionId = providerId(charge.payment_intent,"pi");
    const intent = await stripeRequest(`payment_intents/${transactionId}`,o);
    if (!object(intent.metadata).billing_order_id) return {};
    order = assertOrder(db,object(intent.metadata).billing_order_id,"prepaid");
  }
  assertAmount(order,charge.amount,charge.currency);
  return {order,refund:{provider:"stripe",transactionId,refundId,amountMinor:Number(refund.amount)}};
}
/** Fetch authoritative objects before the local transaction; never hold a DB write lock over HTTP. */
export async function handleStripeWebhook(db:DB,raw:string,signature:string,deps:Dependencies={}) {
  const o = options(deps);
  if (!verifyStripeSignature(raw,signature,o.env.STRIPE_WEBHOOK_SECRET!,o.nowSec)) throw new BillingError("Invalid Stripe signature");
  let event:Json;
  try { event=object(JSON.parse(raw)); } catch { throw new BillingError("Invalid Stripe event"); }
  const eventId = providerId(event.id,"evt");
  if (event.livemode !== (o.env.STRIPE_LIVE_MODE === "1")) throw new BillingError("Stripe live mode mismatch");
  if (event.account && event.account !== o.env.STRIPE_ACCOUNT_ID) throw new BillingError("Stripe event account mismatch");
  const eventType = typeof event.type === "string" && event.type.length <=100 ? event.type : "";
  if (!eventType) throw new BillingError("Invalid Stripe event type");
  if (!Number.isSafeInteger(event.created) || Number(event.created)<0) throw new BillingError("Invalid Stripe event creation time");
  if (db.prepare("SELECT 1 FROM billing_events WHERE provider='stripe' AND event_id=?").get(eventId)) return {ok:true,duplicate:true};
  const eventObject = object(object(event.data).object);
  const objectId = id(eventObject.id);
  let resolved:Resolved = {};
  const stateEvents=["customer.subscription.created","customer.subscription.updated","customer.subscription.deleted","invoice.payment_failed"];
  const supported = ["invoice.paid","invoice.payment_succeeded","checkout.session.completed","checkout.session.async_payment_succeeded","checkout.session.expired","refund.created","refund.updated",...stateEvents];
  if (supported.includes(eventType)) {
    await checkAccount(o);
    if (stateEvents.includes(eventType)) resolved=await resolveSubscriptionChange(db,objectId,eventType,o);
    else if(eventType === "checkout.session.expired")resolved=await resolveCheckoutExpiry(db,objectId,o);
    else if (eventType.startsWith("invoice.")) resolved=await resolveInvoice(db,objectId,o);
    else if (eventType.startsWith("checkout.")) resolved=await resolveCheckout(db,objectId,o);
    else resolved=await resolveRefund(db,objectId,o);
  }
  return db.transaction(() => {
    // A second process can finish the same event while our HTTP calls are in progress.
    if (db.prepare("SELECT 1 FROM billing_events WHERE provider='stripe' AND event_id=?").get(eventId)) return {ok:true,duplicate:true};
    if (resolved.order && resolved.refs) bindObjects(db,resolved.order,resolved.refs);
    if(resolved.order && resolved.closeOrder && getBillingOrder(db,resolved.order.id)?.status === "pending") {
      closeUnpaidBillingOrder(db,resolved.order.id,resolved.order.owner_user_id,resolved.closeOrder,true,o.nowSec);
    }
    if (resolved.order && resolved.subscription) {
      const sub=resolved.subscription;
      db.prepare(`INSERT INTO billing_subscriptions VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
        status=excluded.status,cancel_at_period_end=excluded.cancel_at_period_end,
        last_event_created=excluded.last_event_created,updated_at=excluded.updated_at
        WHERE excluded.last_event_created>=billing_subscriptions.last_event_created`)
        .run(sub.id,resolved.order.id,resolved.order.owner_user_id,sub.status,+sub.cancelAtPeriodEnd,Number(event.created),o.nowSec);
    }
    if (resolved.payment) recordBillingPayment(db,resolved.payment,o.nowSec);
    if (resolved.refund) recordBillingRefund(db,resolved.refund,o.nowSec);
    db.prepare("INSERT INTO billing_events VALUES ('stripe',?,?,?,?,?)").run(eventId,eventType,objectId || null,resolved.order ? "processed" : "ignored",o.nowSec);
    return {ok:true,duplicate:false};
  }).immediate();
}
