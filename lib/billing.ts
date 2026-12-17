import { createHash, randomBytes, randomUUID } from "crypto";
import { z } from "zod";
import type { DB } from "./db";
import { getUser, type Plan } from "./users";
import { effectiveTierFor } from "./planEntitlements";
import { initializeBillingSchema } from "./billingSchema";
import { API_PLAN_IDS, type ApiPlanId } from "./apiPlans";
import { addApiGrant, getApiBusinessOpen } from "./apiPlanStore";

export class BillingError extends Error {
  constructor(message: string, public readonly status = 400) { super(message); }
}
const now = () => Math.floor(Date.now() / 1000);
export const BILLING_ORDER_TTL_SEC=48*3600;
const positiveMoney = z.number().int().min(1).max(1_000_000_000_000);
const safeId = z.string().min(1).max(200).regex(/^[A-Za-z0-9_:.\/-]+$/);
export const BillingProductInput = z.object({
  id: z.string().min(1).max(64).regex(/^[a-z0-9][a-z0-9_-]*$/),
  name: z.string().trim().min(1).max(100), plan: z.enum(["paid", "dev"]),
  durationDays: z.number().int().min(1).max(3650), amountMinor: positiveMoney,
  currency: z.string().regex(/^[a-z]{3,6}$/), currencyDecimals: z.number().int().min(0).max(8),
  active: z.boolean(), manualEnabled: z.boolean(),
  manualInstructions: z.string().trim().max(2000).nullable(),
  stripePriceId: z.string().regex(/^price_[A-Za-z0-9_]+$/).nullable(),
  billingMode: z.enum(["prepaid", "subscription"]),
  // API 套餐商品(Y30 / T21):kind=api 时付款写 billing_api_grants,不碰会员授予;plan 那一列照旧必填(表里非空),
  // 对 API 商品没有意义。老的调用方不带这两个字段,按会员商品处理。
  kind: z.enum(["membership", "api"]).default("membership"),
  apiPlan: z.enum(API_PLAN_IDS).nullable().default(null),
}).strict();
export type BillingProduct = z.infer<typeof BillingProductInput>;
export type BillingProductInputShape = z.input<typeof BillingProductInput>;
type ProductRow = {
  id: string; name: string; plan: "paid" | "dev"; duration_days: number;
  amount_minor: number; currency: string; currency_decimals: number;
  active: number; manual_enabled: number; manual_instructions: string | null;
  stripe_price_id: string | null; billing_mode: "prepaid" | "subscription";
  kind: "membership" | "api"; api_plan: ApiPlanId | null;
};
export type BillingOrder = {
  id: string; owner_user_id: number; request_id: string; product_id: string; product_name: string;
  plan: "paid" | "dev"; duration_days: number; amount_minor: number; currency: string;
  currency_decimals: number; provider: "manual" | "stripe";
  billing_mode: "prepaid" | "subscription"; stripe_price_id: string | null;
  manual_instructions: string | null; status: string; checkout_session_id: string | null;
  checkout_url: string | null; checkout_started_at: number | null; subscription_id: string | null; customer_id: string | null;
  created_at: number; expires_at:number; paid_at: number | null;
  /** API 套餐商品的订单才有(Y30 / T21);会员订单是 null。 */
  api_plan?: ApiPlanId | null;
};
type Grant = {
  id: string; owner_user_id: number; plan: "paid" | "dev"; source_type: string;
  source_key: string; starts_at: number; ends_at: number | null; duration_sec: number | null;
  created_at: number; revoked_at: number | null;
};
type State = { projected_plan: string; projected_until: number | null; last_plan_grant_id: number };
type LegacyGrant = { id: number; action: string; from_plan: string; to_plan: string; until_ts: number | null; created_at: number };

export function getBillingProviderStatus(env: NodeJS.ProcessEnv = process.env) {
  let validUrl = false;
  try {
    const url = new URL(env.PUBLIC_URL || "");
    validUrl = url.protocol === "https:" && !url.username && !url.password;
  } catch { /* Missing or invalid configuration disables payment. */ }
  return {
    manual: { enabled: env.BILLING_MANUAL_ENABLED === "1" },
    stripe: { enabled: Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET &&
      /^acct_[A-Za-z0-9_]+$/.test(env.STRIPE_ACCOUNT_ID || "") &&
      ["0", "1"].includes(env.STRIPE_LIVE_MODE || "") && validUrl) },
  };
}
function audit(db: DB, action: string, objectId: string, userId: number | null, note: string | null, at: number) {
  db.prepare("INSERT INTO billing_audit(action,owner_user_id,object_id,note,created_at) VALUES (?,?,?,?,?)")
    .run(action, userId, objectId, note, at);
}
function productFromRow(r: ProductRow): BillingProduct {
  return { id: r.id, name: r.name, plan: r.plan, durationDays: r.duration_days,
    amountMinor: r.amount_minor, currency: r.currency, currencyDecimals: r.currency_decimals,
    active: !!r.active, manualEnabled: !!r.manual_enabled, manualInstructions: r.manual_instructions,
    stripePriceId: r.stripe_price_id, billingMode: r.billing_mode,
    kind: r.kind === "api" ? "api" : "membership", apiPlan: r.kind === "api" ? r.api_plan : null };
}
export function listBillingProducts(db: DB) {
  return (db.prepare("SELECT * FROM billing_products ORDER BY created_at,id").all() as ProductRow[]).map(productFromRow);
}
export function saveBillingProduct(db: DB, input: BillingProductInputShape, at = now()) {
  const p = BillingProductInput.parse(input);
  if (p.kind === "api" && !p.apiPlan) throw new BillingError("API products need an API plan");
  if (p.kind === "membership" && p.apiPlan) throw new BillingError("Membership products take no API plan");
  if (p.manualEnabled && (p.billingMode !== "prepaid" || !p.manualInstructions)) {
    throw new BillingError("Manual prepaid products require public payment instructions");
  }
  db.transaction(() => {
    db.prepare(`INSERT INTO billing_products
      (id,name,plan,duration_days,amount_minor,currency,currency_decimals,active,manual_enabled,
       manual_instructions,stripe_price_id,billing_mode,created_at,updated_at,kind,api_plan)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      name=excluded.name,plan=excluded.plan,duration_days=excluded.duration_days,
      amount_minor=excluded.amount_minor,currency=excluded.currency,currency_decimals=excluded.currency_decimals,
      active=excluded.active,manual_enabled=excluded.manual_enabled,manual_instructions=excluded.manual_instructions,
      stripe_price_id=excluded.stripe_price_id,billing_mode=excluded.billing_mode,updated_at=excluded.updated_at,
      kind=excluded.kind,api_plan=excluded.api_plan`)
      .run(p.id,p.name,p.plan,p.durationDays,p.amountMinor,p.currency,p.currencyDecimals,+p.active,
        +p.manualEnabled,p.manualInstructions,p.stripePriceId,p.billingMode,at,at,p.kind,p.apiPlan);
    audit(db, "product_saved", p.id, null, null, at);
  }).immediate();
  return p;
}
export function getBillingOrder(db: DB, id: string): BillingOrder | null {
  return db.prepare("SELECT * FROM billing_orders WHERE id=?").get(id) as BillingOrder | undefined ?? null;
}
export function publicBillingOrder(o: BillingOrder) {
  return { id: o.id, productId: o.product_id, productName: o.product_name,
    plan: o.plan, durationDays: o.duration_days, provider: o.provider, billingMode: o.billing_mode,
    status: o.status, amountMinor: o.amount_minor, currency: o.currency,
    currencyDecimals: o.currency_decimals, createdAt: o.created_at,expiresAt:o.expires_at,cancelable:o.status === "pending", paidAt: o.paid_at,
    manualInstructions: o.provider === "manual" ? o.manual_instructions : null,
    // 只在 API 套餐订单上出现:会员订单的返回逐字节不变。
    ...(o.api_plan ? { apiPlan: o.api_plan } : {}) };
}
export function createBillingOrder(db: DB, input: {
  userId: number; productId: string; provider: "manual" | "stripe"; requestId: string;
}, at = now()): BillingOrder {
  const parsed = z.object({ userId: z.number().int().positive(), productId: z.string().max(64),
    provider: z.enum(["manual", "stripe"]), requestId: z.string().min(12).max(100).regex(/^[A-Za-z0-9_-]+$/) }).parse(input);
  return db.transaction(() => {
    const user = getUser(db, parsed.userId);
    if (!user || user.status !== "active") throw new BillingError("Active account required", 403);
    expireUnusedBillingOrders(db,parsed.userId,at);
    const existing = db.prepare(`SELECT o.* FROM billing_orders o JOIN billing_order_requests r ON r.order_id=o.id
      WHERE r.owner_user_id=? AND r.request_id=?`)
      .get(parsed.userId, parsed.requestId) as BillingOrder | undefined;
    if (existing) {
      if (existing.product_id !== parsed.productId || existing.provider !== parsed.provider) {
        throw new BillingError("Request id already belongs to a different order", 409);
      }
      return existing;
    }
    const p = db.prepare("SELECT * FROM billing_products WHERE id=? AND active=1").get(parsed.productId) as ProductRow | undefined;
    if (!p) throw new BillingError("Product unavailable", 404);
    // 可商用的 Business 套餐跟着条款闸(T23,api_business_open 默认关):关着时只能「联系我们」。
    if (p.kind === "api" && p.api_plan === "business" && !getApiBusinessOpen(db)) {
      throw new BillingError("The Business plan is not on sale yet — contact us", 403);
    }
    const status = getBillingProviderStatus();
    if (!status[parsed.provider].enabled || (parsed.provider === "manual" ? !p.manual_enabled : !p.stripe_price_id)) {
      throw new BillingError("Payment provider disabled or unconfigured", 503);
    }
    const reusable=db.prepare(`SELECT * FROM billing_orders WHERE owner_user_id=? AND product_id=?
      AND provider=? AND status='pending' ORDER BY created_at DESC,rowid DESC LIMIT 1`)
      .get(parsed.userId,parsed.productId,parsed.provider) as BillingOrder | undefined;
    if(reusable) {
      db.prepare("INSERT INTO billing_order_requests VALUES (?,?,?)").run(parsed.userId,parsed.requestId,reusable.id);
      return reusable;
    }
    const pending = (db.prepare("SELECT COUNT(*) AS n FROM billing_orders WHERE owner_user_id=? AND status='pending'").get(parsed.userId) as { n: number }).n;
    if (pending >= 20) throw new BillingError("Too many pending orders", 429);
    const id = randomUUID();
    db.prepare(`INSERT INTO billing_orders
      (id,owner_user_id,request_id,product_id,product_name,plan,duration_days,amount_minor,
       currency,currency_decimals,provider,billing_mode,stripe_price_id,manual_instructions,created_at,expires_at,api_plan)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,parsed.userId,parsed.requestId,p.id,p.name,p.plan,
        p.duration_days,p.amount_minor,p.currency,p.currency_decimals,parsed.provider,p.billing_mode,
        p.stripe_price_id,p.manual_instructions,at,at+BILLING_ORDER_TTL_SEC,p.kind === "api" ? p.api_plan : null);
    db.prepare("INSERT INTO billing_order_requests VALUES (?,?,?)").run(parsed.userId,parsed.requestId,id);
    audit(db,"order_created",id,parsed.userId,null,at);
    return getBillingOrder(db, id)!;
  }).immediate();
}

/** Only local/unsubmitted orders can expire without consulting the payment provider. */
export function expireUnusedBillingOrders(db:DB,userId:number,at=now()) {
  return db.transaction(()=>{
    const rows=db.prepare(`SELECT id FROM billing_orders WHERE owner_user_id=? AND status='pending' AND expires_at<=?
      AND (provider='manual' OR (checkout_started_at IS NULL AND checkout_session_id IS NULL))`)
      .all(userId,at) as {id:string}[];
    for(const row of rows) {
      db.prepare("UPDATE billing_orders SET status='expired',checkout_url=NULL WHERE id=?").run(row.id);
      audit(db,"order_expired",row.id,userId,null,at);
    }
    return rows.length;
  }).immediate();
}
/** Stripe callers must supply confirmed provider expiry; no order or payment facts are deleted. */
export function closeUnpaidBillingOrder(db:DB,orderId:string,userId:number,status:"canceled"|"expired",providerConfirmed=false,at=now()) {
  return db.transaction(()=>{
    const order=getBillingOrder(db,orderId);
    if(!order || order.owner_user_id !== userId)throw new BillingError("Order not found",404);
    if(order.status === "canceled" || order.status === "expired")return order;
    if(order.status !== "pending" || db.prepare("SELECT 1 FROM billing_payments WHERE order_id=?").get(orderId)) {
      throw new BillingError("A paid order cannot be canceled",409);
    }
    if(order.provider === "stripe" && (order.checkout_started_at != null || order.checkout_session_id) && !providerConfirmed) {
      throw new BillingError("Uncertain Stripe order requires provider review",409);
    }
    db.prepare("UPDATE billing_orders SET status=?,checkout_url=NULL WHERE id=?").run(status,orderId);
    audit(db,`order_${status}`,orderId,userId,null,at);
    return getBillingOrder(db,orderId)!;
  }).immediate();
}

function addGrant(db: DB, g: {
  userId: number; plan: "paid" | "dev"; sourceType: string; sourceKey: string;
  startsAt: number; endsAt?: number | null; durationSec?: number; createdAt: number;
}) {
  db.prepare(`INSERT INTO billing_membership_grants
    (id,owner_user_id,plan,source_type,source_key,starts_at,ends_at,duration_sec,created_at)
    VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(source_key) DO NOTHING`)
    .run(randomUUID(),g.userId,g.plan,g.sourceType,g.sourceKey,g.startsAt,g.endsAt ?? null,g.durationSec ?? null,g.createdAt);
}
function importLegacyChanges(db: DB, userId: number, at: number) {
  if (!db.prepare("SELECT 1 FROM billing_membership_state WHERE owner_user_id=?").get(userId)) initializeBillingSchema(db);
  const s = db.prepare("SELECT * FROM billing_membership_state WHERE owner_user_id=?").get(userId) as State | undefined;
  const user = getUser(db, userId);
  if (!s || !user) throw new BillingError("User not found", 404);
  const rows = db.prepare("SELECT * FROM plan_grants WHERE owner_user_id=? AND id>? ORDER BY id")
    .all(userId,s.last_plan_grant_id) as LegacyGrant[];
  let plan = s.projected_plan;
  let until = s.projected_until;
  for (const r of rows) {
    if (r.action !== "expire") {
      if (r.to_plan === "free") {
        db.prepare("UPDATE billing_membership_grants SET revoked_at=?,revoke_reason='manual_reset' WHERE owner_user_id=? AND revoked_at IS NULL").run(r.created_at,userId);
      } else if (r.to_plan === "paid" || r.to_plan === "dev") {
        const extending = plan === r.to_plan && until != null && until > r.created_at && r.until_ts != null && r.until_ts >= until;
        if (extending) {
          const delta = r.until_ts! - until!;
          if (delta > 0) addGrant(db, { userId, plan:r.to_plan,sourceType:"manual",sourceKey:`manual:${r.id}`,
            startsAt:r.created_at,durationSec:delta,createdAt:r.created_at });
        } else {
          // Explicit replacement (including permanent grants) retains the legacy admin semantics.
          db.prepare("UPDATE billing_membership_grants SET revoked_at=?,revoke_reason='manual_replace' WHERE owner_user_id=? AND revoked_at IS NULL").run(r.created_at,userId);
          addGrant(db,{ userId,plan:r.to_plan,sourceType:"manual",sourceKey:`manual:${r.id}`,
            startsAt:r.created_at,endsAt:r.until_ts,createdAt:r.created_at });
        }
      }
    }
    plan = r.to_plan;
    until = r.to_plan === "free" ? null : r.until_ts;
  }
  // Unknown direct SQL writes are preserved as explicit replacements, not silently overwritten.
  if (user.plan !== plan || user.planUntil !== until) {
    db.prepare("UPDATE billing_membership_grants SET revoked_at=?,revoke_reason='external_replace' WHERE owner_user_id=? AND revoked_at IS NULL").run(at,userId);
    if (user.plan !== "free") addGrant(db,{ userId,plan:user.plan,sourceType:"manual",sourceKey:`external:${randomUUID()}`,
      startsAt:at,endsAt:user.planUntil,createdAt:at });
  }
  db.prepare("UPDATE billing_membership_state SET projected_plan=?,projected_until=?,last_plan_grant_id=? WHERE owner_user_id=?")
    .run(user.plan,user.planUntil,rows.at(-1)?.id ?? s.last_plan_grant_id,userId);
}
type Interval = { start: number; end: number };
function mergeIntervals(intervals: Interval[]): Interval[] {
  const merged: Interval[] = [];
  for (const item of intervals.sort((a,b) => a.start-b.start)) {
    const tail = merged.at(-1);
    if (tail && item.start <= tail.end) tail.end = Math.max(tail.end,item.end);
    else merged.push({ ...item });
  }
  return merged;
}
function computeMembership(db: DB, userId: number, at: number): { plan: Plan; until: number | null } {
  const grants = db.prepare("SELECT * FROM billing_membership_grants WHERE owner_user_id=? AND revoked_at IS NULL ORDER BY created_at,rowid").all(userId) as Grant[];
  for (const plan of ["dev","paid"] as const) {
    const own = grants.filter(g => g.plan === plan);
    let intervals = mergeIntervals(own.filter(g => g.duration_sec == null).map(g => ({ start:g.starts_at,end:g.ends_at ?? Infinity })));
    for (const g of own.filter(g => g.duration_sec != null)) {
      const current = intervals.find(i => i.start <= g.starts_at && i.end >= g.starts_at);
      const end = (current?.end ?? g.starts_at) + g.duration_sec!;
      intervals = mergeIntervals([...intervals,{ start:g.starts_at,end }]);
    }
    const active = intervals.find(i => i.start <= at && i.end > at);
    if (active) return { plan,until:active.end === Infinity ? null : active.end };
  }
  return { plan:"free",until:null };
}
export function reconcileBillingMembership(db: DB, userId: number, at = now()) {
  return db.transaction(() => {
    importLegacyChanges(db,userId,at);
    const next = computeMembership(db,userId,at);
    const previous = getUser(db,userId)!;
    if (previous.plan !== next.plan || previous.planUntil !== next.until) {
      db.prepare("UPDATE users SET plan=?,plan_until=? WHERE id=?").run(next.plan,next.until,userId);
      const entry = db.prepare(`INSERT INTO plan_grants(owner_user_id,action,from_plan,to_plan,until_ts,note,created_at)
        VALUES (?,?,?,?,?,'billing source reconciliation',?)`).run(userId,next.plan === "free" ? "expire" : "grant",previous.plan,next.plan,next.until,at);
      db.prepare("UPDATE billing_membership_state SET projected_plan=?,projected_until=?,last_plan_grant_id=? WHERE owner_user_id=?")
        .run(next.plan,next.until,Number(entry.lastInsertRowid),userId);
    }
    return getUser(db,userId)!;
  }).immediate();
}
export function reconcileBillingMemberships(db: DB, at = now()) {
  const users = db.prepare("SELECT owner_user_id FROM billing_membership_state").all() as { owner_user_id:number }[];
  for (const u of users) reconcileBillingMembership(db,u.owner_user_id,at);
  return users.length;
}
export function listMembershipGrants(db: DB, userId: number) {
  return (db.prepare("SELECT * FROM billing_membership_grants WHERE owner_user_id=? ORDER BY created_at DESC,rowid DESC").all(userId) as Grant[])
    .map(g => ({ id:g.id,plan:g.plan,sourceType:g.source_type,startsAt:g.starts_at,
      endsAt:g.ends_at,durationDays:g.duration_sec == null ? null : g.duration_sec / 86400,
      createdAt:g.created_at,revokedAt:g.revoked_at }));
}

export type PaymentFact = {
  orderId: string; provider: "manual" | "stripe"; transactionId: string;
  amountMinor: number; currency: string; periodStart?: number; periodEnd?: number; note?: string;
};
export function recordBillingPayment(db: DB, input: PaymentFact, at = now()) {
  safeId.parse(input.transactionId); positiveMoney.parse(input.amountMinor);
  return db.transaction(() => {
    const o = getBillingOrder(db,input.orderId);
    if (!o) throw new BillingError("Order not found",404);
    if (o.provider !== input.provider) throw new BillingError("Payment provider mismatch");
    if (o.amount_minor !== input.amountMinor || o.currency !== input.currency) throw new BillingError("Payment amount or currency mismatch");
    importLegacyChanges(db,o.owner_user_id,at);
    const old = db.prepare("SELECT * FROM billing_payments WHERE provider=? AND transaction_id=?").get(input.provider,input.transactionId) as { id:string;order_id:string;period_start:number|null;period_end:number|null } | undefined;
    if (old) {
      if (old.order_id !== o.id || old.period_start !== (input.periodStart ?? null) || old.period_end !== (input.periodEnd ?? null)) throw new BillingError("Transaction already belongs to different payment facts",409);
      reconcileBillingMembership(db,o.owner_user_id,at);
      return getBillingOrder(db,o.id)!;
    }
    if (o.billing_mode === "prepaid" && db.prepare("SELECT 1 FROM billing_payments WHERE order_id=?").get(o.id)) {
      throw new BillingError("Order already has a confirmed transaction",409);
    }
    if (o.billing_mode === "subscription") {
      if (!Number.isSafeInteger(input.periodStart) || !Number.isSafeInteger(input.periodEnd) || input.periodStart! < 0 || input.periodEnd! <= input.periodStart!) throw new BillingError("Confirmed billing period required");
    } else if (input.periodStart != null || input.periodEnd != null) throw new BillingError("Prepaid orders do not accept invoice periods");
    const id = randomUUID();
    db.prepare(`INSERT INTO billing_payments(id,order_id,provider,transaction_id,amount_minor,currency,period_start,period_end,paid_at,note)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(id,o.id,input.provider,input.transactionId,input.amountMinor,input.currency,input.periodStart ?? null,input.periodEnd ?? null,at,input.note ?? null);
    if (o.api_plan) {
      // API 套餐:写 API 授予,不碰会员。
      addApiGrant(db,{ userId:o.owner_user_id,apiPlan:o.api_plan,sourceType:"payment",sourceKey:`payment:${id}`,
        startsAt:input.periodStart ?? null,endsAt:input.periodEnd ?? null,
        durationSec:o.billing_mode === "prepaid" ? o.duration_days * 86400 : null,at });
    } else addGrant(db,{ userId:o.owner_user_id,plan:o.plan,sourceType:"payment",sourceKey:`payment:${id}`,
      startsAt:input.periodStart ?? at,endsAt:input.periodEnd,
      durationSec:o.billing_mode === "prepaid" ? o.duration_days * 86400 : undefined,createdAt:at });
    db.prepare("UPDATE billing_orders SET status='paid',paid_at=COALESCE(paid_at,?) WHERE id=?").run(at,o.id);
    audit(db,"payment_confirmed",id,o.owner_user_id,input.note ?? null,at);
    const refunds = db.prepare("SELECT * FROM billing_refund_facts WHERE provider=? AND transaction_id=? ORDER BY created_at,refund_id").all(input.provider,input.transactionId) as { refund_id:string;amount_minor:number }[];
    for (const r of refunds) recordBillingRefund(db,{ provider:input.provider,transactionId:input.transactionId,refundId:r.refund_id,amountMinor:r.amount_minor },at);
    reconcileBillingMembership(db,o.owner_user_id,at);
    return getBillingOrder(db,o.id)!;
  }).immediate();
}
export function confirmManualOrder(db: DB, input: Omit<PaymentFact,"provider" | "periodStart" | "periodEnd">, at = now()) {
  return recordBillingPayment(db,{ ...input,provider:"manual" },at);
}
export type RefundFact = { provider:"manual"|"stripe";transactionId:string;refundId:string;amountMinor:number;note?:string };
export function recordBillingRefund(db: DB, input: RefundFact, at = now()) {
  safeId.parse(input.refundId); safeId.parse(input.transactionId); positiveMoney.parse(input.amountMinor);
  return db.transaction(() => {
    const existingFact = db.prepare("SELECT * FROM billing_refund_facts WHERE provider=? AND refund_id=?").get(input.provider,input.refundId) as { transaction_id:string;amount_minor:number } | undefined;
    if (existingFact && (existingFact.transaction_id !== input.transactionId || existingFact.amount_minor !== input.amountMinor)) throw new BillingError("Refund id conflict",409);
    const p = db.prepare("SELECT * FROM billing_payments WHERE provider=? AND transaction_id=?").get(input.provider,input.transactionId) as { id:string;order_id:string;amount_minor:number;refunded_minor:number } | undefined;
    if (!p && input.provider === "manual") throw new BillingError("Payment not found",404);
    db.prepare("INSERT OR IGNORE INTO billing_refund_facts VALUES (?,?,?,?,?)").run(input.provider,input.refundId,input.transactionId,input.amountMinor,at);
    if (!p) return { pending:true };
    const o = getBillingOrder(db,p.order_id)!;
    importLegacyChanges(db,o.owner_user_id,at);
    if (db.prepare("SELECT 1 FROM billing_refunds WHERE provider=? AND refund_id=?").get(input.provider,input.refundId)) return { pending:false };
    const total = p.refunded_minor + input.amountMinor;
    if (total > p.amount_minor) throw new BillingError("Refund exceeds the confirmed payment");
    db.prepare("INSERT INTO billing_refunds VALUES (?,?,?,?,?,?,?)").run(randomUUID(),p.id,input.provider,input.refundId,input.amountMinor,input.note ?? null,at);
    db.prepare("UPDATE billing_payments SET refunded_minor=? WHERE id=?").run(total,p.id);
    if (total === p.amount_minor) {
      db.prepare("UPDATE billing_membership_grants SET revoked_at=COALESCE(revoked_at,?),revoke_reason='full_refund' WHERE source_key=?").run(at,`payment:${p.id}`);
      db.prepare("UPDATE billing_api_grants SET revoked_at=COALESCE(revoked_at,?),revoke_reason='full_refund' WHERE source_key=?").run(at,`payment:${p.id}`);
    }
    const sums = db.prepare("SELECT SUM(amount_minor) AS paid,SUM(refunded_minor) AS refunded FROM billing_payments WHERE order_id=?").get(o.id) as { paid:number;refunded:number };
    db.prepare("UPDATE billing_orders SET status=? WHERE id=?").run(sums.paid === sums.refunded ? "refunded" : "partially_refunded",o.id);
    audit(db,"refund_recorded",input.refundId,o.owner_user_id,input.note ?? null,at);
    reconcileBillingMembership(db,o.owner_user_id,at);
    return { pending:false };
  }).immediate();
}
export function refundManualOrder(db: DB, input:{ orderId:string;refundId:string;amountMinor:number;note?:string }, at = now()) {
  const p = db.prepare("SELECT transaction_id FROM billing_payments WHERE order_id=? AND provider='manual'").get(input.orderId) as { transaction_id:string } | undefined;
  if (!p) throw new BillingError("Confirmed manual payment not found",404);
  return recordBillingRefund(db,{ ...input,provider:"manual",transactionId:p.transaction_id },at);
}
export const RedeemCodeInput = z.object({ plan:z.enum(["paid","dev"]),durationDays:z.number().int().min(1).max(3650),
  maxUses:z.number().int().min(1).max(1000),expiresAt:z.number().int().positive().nullable(),note:z.string().max(500).optional() }).strict();
const codeHash = (code:string) => createHash("sha256").update(code.trim().replace(/-/g,"").toUpperCase()).digest("hex");
export function createRedeemCode(db: DB, input:z.infer<typeof RedeemCodeInput>, at = now()) {
  const p = RedeemCodeInput.parse(input);
  if (p.expiresAt != null && p.expiresAt <= at) throw new BillingError("Code expiry must be in the future");
  const code = randomBytes(20).toString("hex").toUpperCase();
  const id = randomUUID();
  db.transaction(() => {
    db.prepare(`INSERT INTO billing_redeem_codes(id,code_hash,code_hint,plan,duration_days,max_uses,expires_at,note,created_at)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(id,codeHash(code),code.slice(-6),p.plan,p.durationDays,p.maxUses,p.expiresAt,p.note ?? null,at);
    audit(db,"code_created",id,null,p.note ?? null,at);
  }).immediate();
  return { id,code };
}
export function redeemCode(db: DB, userId:number, code:string, at = now()) {
  if (code.length > 200) throw new BillingError("Invalid code");
  return db.transaction(() => {
    const user = getUser(db,userId);
    if (!user || user.status !== "active") throw new BillingError("Active account required",403);
    const c = db.prepare("SELECT * FROM billing_redeem_codes WHERE code_hash=?").get(codeHash(code)) as { id:string;plan:"paid"|"dev";duration_days:number;max_uses:number;uses:number;expires_at:number|null;revoked_at:number|null } | undefined;
    if (!c || c.revoked_at != null) throw new BillingError("Invalid or revoked code");
    if (c.expires_at != null && c.expires_at <= at) throw new BillingError("Code expired");
    if (db.prepare("SELECT 1 FROM billing_redemptions WHERE code_id=? AND owner_user_id=?").get(c.id,userId)) throw new BillingError("Code already redeemed by this account",409);
    importLegacyChanges(db,userId,at);
    const changed = db.prepare("UPDATE billing_redeem_codes SET uses=uses+1 WHERE id=? AND uses<max_uses AND revoked_at IS NULL").run(c.id).changes;
    if (!changed) throw new BillingError("Code exhausted",409);
    db.prepare("INSERT INTO billing_redemptions VALUES (?,?,?)").run(c.id,userId,at);
    addGrant(db,{ userId,plan:c.plan,sourceType:"redemption",sourceKey:`redemption:${c.id}:${userId}`,startsAt:at,durationSec:c.duration_days*86400,createdAt:at });
    audit(db,"code_redeemed",c.id,userId,null,at);
    reconcileBillingMembership(db,userId,at);
    return { ok:true };
  }).immediate();
}
export function revokeRedeemCode(db: DB,id:string,at = now()) {
  return db.transaction(() => {
    const result = db.prepare("UPDATE billing_redeem_codes SET revoked_at=COALESCE(revoked_at,?) WHERE id=?").run(at,id);
    if (!result.changes) throw new BillingError("Code not found",404);
    audit(db,"code_revoked",id,null,null,at);
    return { ok:true };
  }).immediate();
}
export function revokeMembershipGrant(db: DB,id:string,note?:string,at = now()) {
  return db.transaction(() => {
    const g = db.prepare("SELECT * FROM billing_membership_grants WHERE id=?").get(id) as Grant | undefined;
    if (!g) throw new BillingError("Grant not found",404);
    importLegacyChanges(db,g.owner_user_id,at);
    db.prepare("UPDATE billing_membership_grants SET revoked_at=COALESCE(revoked_at,?),revoke_reason='admin_revoke' WHERE id=?").run(at,id);
    audit(db,"grant_revoked",id,g.owner_user_id,note ?? null,at);
    reconcileBillingMembership(db,g.owner_user_id,at);
    return { ok:true };
  }).immediate();
}
export function getBillingOverview(db: DB,userId:number,at = now()) {
  expireUnusedBillingOrders(db,userId,at);
  const u = reconcileBillingMembership(db,userId,at);
  const providers = getBillingProviderStatus();
  return {
    membership:{ plan:u.plan,effectivePlan:effectiveTierFor(u,at),planUntil:u.planUntil,status:u.status },
    providers,
    // 会员页只列会员商品,字段和以前一样(API 套餐在 /developers 买)。
    products:listBillingProducts(db).filter(p => p.active && p.kind === "membership").map(({stripePriceId,kind:_k,apiPlan:_a,...p}) => ({ ...p,
      manualEnabled:p.manualEnabled && providers.manual.enabled,
      stripeEnabled:Boolean(stripePriceId && providers.stripe.enabled) })),
    orders:(db.prepare("SELECT * FROM billing_orders WHERE owner_user_id=? ORDER BY created_at DESC,rowid DESC LIMIT 100").all(userId) as BillingOrder[]).map(publicBillingOrder),
    grants:listMembershipGrants(db,userId),
    subscriptions:listBillingSubscriptions(db,userId),
  };
}
export function listBillingSubscriptions(db:DB,userId?:number) {
  const rows = db.prepare(`SELECT s.id,s.order_id,s.owner_user_id,s.status,s.cancel_at_period_end,
    (SELECT MAX(p.period_end) FROM billing_payments p WHERE p.order_id=s.order_id
      AND p.refunded_minor<p.amount_minor) AS paid_until
    FROM billing_subscriptions s ${userId == null ? "" : "WHERE s.owner_user_id=?"} ORDER BY s.updated_at DESC LIMIT 100`)
    .all(...(userId == null ? [] : [userId])) as {
      id:string;order_id:string;owner_user_id:number;status:string;cancel_at_period_end:number;paid_until:number|null;
    }[];
  return rows.map(r=>({id:r.id,orderId:r.order_id,status:r.status,
    cancelAtPeriodEnd:!!r.cancel_at_period_end,paidUntil:r.paid_until,
    ...(userId == null ? {ownerUserId:r.owner_user_id} : {})}));
}
export function getAdminBillingOverview(db: DB) {
  return { providers:getBillingProviderStatus(),products:listBillingProducts(db),
    subscriptions:listBillingSubscriptions(db),
    orders:(db.prepare("SELECT * FROM billing_orders ORDER BY created_at DESC,rowid DESC LIMIT 200").all() as BillingOrder[])
      .map(o => ({ ...publicBillingOrder(o),ownerUserId:o.owner_user_id })),
    payments:db.prepare(`SELECT p.id,p.order_id AS orderId,o.owner_user_id AS ownerUserId,
      p.provider,p.transaction_id AS transactionId,p.amount_minor AS amountMinor,p.currency,
      p.period_start AS periodStart,p.period_end AS periodEnd,p.paid_at AS paidAt,
      p.refunded_minor AS refundedMinor,p.note FROM billing_payments p JOIN billing_orders o ON o.id=p.order_id
      ORDER BY p.paid_at DESC,p.rowid DESC LIMIT 200`).all(),
    refunds:db.prepare(`SELECT id,payment_id AS paymentId,provider,refund_id AS refundId,
      amount_minor AS amountMinor,note,created_at AS createdAt FROM billing_refunds
      ORDER BY created_at DESC,rowid DESC LIMIT 200`).all(),
    grants:db.prepare(`SELECT id,owner_user_id AS ownerUserId,plan,source_type AS sourceType,
      starts_at AS startsAt,ends_at AS endsAt,duration_sec / 86400.0 AS durationDays,
      created_at AS createdAt,revoked_at AS revokedAt,revoke_reason AS revokeReason
      FROM billing_membership_grants ORDER BY created_at DESC,rowid DESC LIMIT 200`).all(),
    redeemCodes:db.prepare(`SELECT id,code_hint AS codeHint,plan,duration_days AS durationDays,
      max_uses AS maxUses,uses,expires_at AS expiresAt,revoked_at AS revokedAt,note,created_at AS createdAt
      FROM billing_redeem_codes ORDER BY created_at DESC LIMIT 100`).all(),
    audit:db.prepare("SELECT id,action,owner_user_id AS ownerUserId,object_id AS objectId,note,created_at AS createdAt FROM billing_audit ORDER BY id DESC LIMIT 100").all() };
}
