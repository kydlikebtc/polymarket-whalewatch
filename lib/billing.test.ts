import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { getUser, grantPlan, upsertUserByTgChat } from "./users";
import { initializeBillingSchema } from "./billingSchema";
import {
  confirmManualOrder, createBillingOrder, createRedeemCode,
  getBillingOverview, listMembershipGrants, recordBillingPayment,
  recordBillingRefund, redeemCode, reconcileBillingMembership,
  saveBillingProduct,
} from "./billing";

const NOW = 1_800_000_000;
const DAY = 86_400;
let db: DB;
let userId: number;
const product = {
  id: "member-month", name: "Membership", plan: "paid" as const,
  durationDays: 30, amountMinor: 1500, currency: "usd", currencyDecimals: 2,
  active: true, manualEnabled: true, manualInstructions: "Contact the operator for payment instructions.",
  stripePriceId: null, billingMode: "prepaid" as const,
};

beforeEach(() => {
  vi.stubEnv("BILLING_MANUAL_ENABLED", "1");
  db = openDb(":memory:");
  userId = upsertUserByTgChat(db, { chatId: "one" }, NOW).id;
  initializeBillingSchema(db);
  saveBillingProduct(db, product, NOW);
});
afterEach(() => { db.close(); vi.unstubAllEnvs(); });
const order = (requestId = "unique-order-request-1", owner = userId) =>
  createBillingOrder(db, { userId: owner, productId: product.id, provider: "manual", requestId }, NOW);
const confirm = (orderId: string, transactionId = "bank-transaction-one", now = NOW) =>
  confirmManualOrder(db, { orderId, transactionId, amountMinor: 1500, currency: "usd", note: "private receipt" }, now);

describe("billing source ledger", () => {
  it("keeps configured purchases disabled until operator enables the provider", () => {
    vi.stubEnv("BILLING_MANUAL_ENABLED", "");
    expect(() => order()).toThrow(/disabled/i);
    expect(getUser(db, userId)?.plan).toBe("free");
  });
  it("pending orders never grant membership; replayed requests return the same order", () => {
    const first = order();
    expect(order().id).toBe(first.id);
    expect(getUser(db, userId)?.plan).toBe("free");
    expect(db.prepare("SELECT COUNT(*) AS n FROM billing_orders").get()).toEqual({ n: 1 });
  });
  it("reuses one pending purchase across new request IDs and remembers each retry alias", () => {
    const first=order();
    for(let n=0;n<25;n++)expect(order(`repeated-click-${n}`).id).toBe(first.id);
    expect(db.prepare("SELECT COUNT(*) AS n FROM billing_orders WHERE status='pending'").get()).toEqual({n:1});
    confirm(first.id);
    expect(order("repeated-click-20").id).toBe(first.id);
    expect(order("repeated-click-20").status).toBe("paid");
  });
  it("expires unused local orders after 48 hours and allows a fresh purchase", () => {
    const first=order();
    const fresh=createBillingOrder(db,{userId,productId:product.id,provider:"manual",requestId:"fresh-after-expiry"},NOW+48*3600);
    expect(fresh.id).not.toBe(first.id);
    expect(db.prepare("SELECT status FROM billing_orders WHERE id=?").get(first.id)).toEqual({status:"expired"});
    expect(getUser(db,userId)?.plan).toBe("free");
  });
  it("validates confirmed amount/currency before granting and snapshots product terms", () => {
    const first = order();
    saveBillingProduct(db, { ...product, durationDays: 365, amountMinor: 9900 }, NOW);
    expect(() => confirmManualOrder(db, { orderId: first.id, transactionId: "tx-wrong", amountMinor: 1, currency: "usd" }, NOW)).toThrow(/amount/i);
    confirm(first.id);
    expect(getUser(db, userId)).toMatchObject({ plan: "paid", planUntil: NOW + 30 * DAY });
  });
  it("deduplicates the same transaction and prevents its use for another order", () => {
    const first = order();
    confirm(first.id);
    confirm(first.id);
    const second = order("unique-order-request-2");
    expect(() => confirm(second.id)).toThrow(/transaction/i);
    expect(getUser(db, userId)?.planUntil).toBe(NOW + 30 * DAY);
    expect(listMembershipGrants(db, userId)).toHaveLength(1);
  });
  it("renews prepaid time and removes only the refunded purchase's contribution", () => {
    const first = order();
    confirm(first.id);
    const second = order("unique-order-request-2");
    confirm(second.id, "tx-two", NOW + DAY);
    expect(getUser(db, userId)?.planUntil).toBe(NOW + 60 * DAY);
    recordBillingRefund(db, { provider: "manual", transactionId: "bank-transaction-one", refundId: "refund-one", amountMinor: 1500 }, NOW + 2 * DAY);
    expect(getUser(db, userId)?.planUntil).toBe(NOW + 31 * DAY);
    recordBillingRefund(db, { provider: "manual", transactionId: "bank-transaction-one", refundId: "refund-one", amountMinor: 1500 }, NOW + 3 * DAY);
    expect(getUser(db, userId)?.planUntil).toBe(NOW + 31 * DAY);
  });
  it("partial refunds retain access until full cumulative refund and reject over-refunds", () => {
    const first = order(); confirm(first.id);
    recordBillingRefund(db, { provider: "manual", transactionId: "bank-transaction-one", refundId: "part-one", amountMinor: 500 }, NOW);
    expect(getUser(db, userId)?.planUntil).toBe(NOW + 30 * DAY);
    expect(() => recordBillingRefund(db, { provider: "manual", transactionId: "bank-transaction-one", refundId: "too-much", amountMinor: 1500 }, NOW)).toThrow(/refund/i);
    recordBillingRefund(db, { provider: "manual", transactionId: "bank-transaction-one", refundId: "part-two", amountMinor: 1000 }, NOW);
    expect(getUser(db, userId)?.plan).toBe("free");
  });
  it("migrates existing finite and permanent memberships once without shrinking them", () => {
    grantPlan(db, { id: userId, plan: "paid", days: 10 }, NOW);
    initializeBillingSchema(db);
    reconcileBillingMembership(db, userId, NOW);
    initializeBillingSchema(db);
    const first = order(); confirm(first.id);
    recordBillingRefund(db, { provider: "manual", transactionId: "bank-transaction-one", refundId: "r1", amountMinor: 1500 }, NOW);
    expect(getUser(db, userId)).toMatchObject({ plan: "paid", planUntil: NOW + 10 * DAY });
    const permanent = upsertUserByTgChat(db, { chatId: "permanent" }, NOW);
    grantPlan(db, { id: permanent.id, plan: "dev", days: null }, NOW);
    initializeBillingSchema(db);
    reconcileBillingMembership(db, permanent.id, NOW);
    expect(getUser(db, permanent.id)).toMatchObject({ plan: "dev", planUntil: null });
  });
  it("captures later legacy manual extensions without retaining a refunded purchase", () => {
    const first = order(); confirm(first.id);
    grantPlan(db, { id: userId, plan: "paid", days: 5, note: "private manual gift" }, NOW + DAY);
    recordBillingRefund(db, { provider: "manual", transactionId: "bank-transaction-one", refundId: "r1", amountMinor: 1500 }, NOW + 2 * DAY);
    expect(getUser(db, userId)).toMatchObject({ plan: "paid", planUntil: NOW + 6 * DAY });
    expect(listMembershipGrants(db, userId).some(g => g.sourceType === "manual")).toBe(true);
  });
  it("does not resurrect a manually removed membership when an old webhook repeats", () => {
    const first = order(); confirm(first.id);
    grantPlan(db, { id: userId, plan: "free", days: null }, NOW + DAY);
    confirm(first.id, "bank-transaction-one", NOW + 2 * DAY);
    reconcileBillingMembership(db, userId, NOW + 2 * DAY);
    expect(getUser(db, userId)?.plan).toBe("free");
  });
  it("leaves suspended accounts suspended after payment", () => {
    const first = order();
    db.prepare("UPDATE users SET status='suspended' WHERE id=?").run(userId);
    confirm(first.id);
    expect(getUser(db, userId)).toMatchObject({ plan: "paid", status: "suspended" });
  });
});

describe("atomic redemption and public ownership projection", () => {
  it("allows one user to claim a code only once, without consuming another use", () => {
    const issued = createRedeemCode(db, { plan: "paid", durationDays: 7, maxUses: 2, expiresAt: NOW + DAY, note: "private gift" }, NOW);
    redeemCode(db, userId, issued.code, NOW);
    expect(() => redeemCode(db, userId, issued.code, NOW)).toThrow(/already/i);
    const other = upsertUserByTgChat(db, { chatId: "other" }, NOW).id;
    redeemCode(db, other, issued.code, NOW);
    expect(getUser(db, userId)?.planUntil).toBe(NOW + 7 * DAY);
    expect(getUser(db, other)?.planUntil).toBe(NOW + 7 * DAY);
    expect(db.prepare("SELECT uses FROM billing_redeem_codes WHERE id=?").get(issued.id)).toEqual({ uses: 2 });
    expect(JSON.stringify(db.prepare("SELECT * FROM billing_redeem_codes").all())).not.toContain(issued.code);
  });
  it("claims the last available code use atomically and rejects expiry at the boundary", () => {
    const issued = createRedeemCode(db, { plan: "paid", durationDays: 7, maxUses: 1, expiresAt: NOW + 10 }, NOW);
    const other = upsertUserByTgChat(db, { chatId: "other" }, NOW).id;
    expect(() => redeemCode(db, other, issued.code, NOW + 10)).toThrow(/expired/i);
    redeemCode(db, userId, issued.code, NOW);
    expect(() => redeemCode(db, other, issued.code, NOW)).toThrow(/used|exhausted/i);
    expect(getUser(db, other)?.plan).toBe("free");
  });
  it("rolls back code usage and grants if recording the redemption fails", () => {
    const issued = createRedeemCode(db, { plan: "paid", durationDays: 7, maxUses: 1, expiresAt: null }, NOW);
    db.exec("CREATE TRIGGER fail_redemption BEFORE INSERT ON billing_redemptions BEGIN SELECT RAISE(ABORT,'disk fixture'); END");
    expect(() => redeemCode(db, userId, issued.code, NOW)).toThrow(/disk fixture/);
    expect(db.prepare("SELECT uses FROM billing_redeem_codes WHERE id=?").get(issued.id)).toEqual({ uses: 0 });
    expect(getUser(db, userId)?.plan).toBe("free");
    db.exec("DROP TRIGGER fail_redemption");
    redeemCode(db, userId, issued.code, NOW);
    expect(getUser(db, userId)?.planUntil).toBe(NOW + 7 * DAY);
  });
  it("lists only the owner's orders and never returns receipts, admin notes, or hashes", () => {
    const first = order(); confirm(first.id);
    const other = upsertUserByTgChat(db, { chatId: "other" }, NOW).id;
    order("unique-other-order-1", other);
    const view = getBillingOverview(db, userId, NOW);
    expect(view.orders).toHaveLength(1);
    expect(view.orders[0].id).toBe(first.id);
    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain("private receipt");
    expect(serialized).not.toContain("bank-transaction-one");
    expect(serialized).not.toContain("code_hash");
  });
});

describe("confirmed recurring invoice facts", () => {
  function stripeOrder() {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fixture");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_fixture");
    vi.stubEnv("STRIPE_ACCOUNT_ID", "acct_fixture");
    vi.stubEnv("STRIPE_LIVE_MODE", "0");
    vi.stubEnv("PUBLIC_URL", "https://members.example.com");
    saveBillingProduct(db, { ...product, manualEnabled: false, stripePriceId: "price_fixture", billingMode: "subscription" }, NOW);
    return createBillingOrder(db, { userId, productId: product.id, provider: "stripe", requestId: "subscription-order-one" }, NOW);
  }
  it("uses confirmed periods; duplicate invoices and out-of-order older invoices never extend again", () => {
    const o = stripeOrder();
    const fact = { orderId: o.id, provider: "stripe" as const, transactionId: "in_new", amountMinor: 1500, currency: "usd", periodStart: NOW + 30 * DAY, periodEnd: NOW + 60 * DAY };
    recordBillingPayment(db, fact, NOW + 31 * DAY);
    recordBillingPayment(db, fact, NOW + 31 * DAY);
    recordBillingPayment(db, { ...fact, transactionId: "in_old", periodStart: NOW, periodEnd: NOW + 30 * DAY }, NOW + 31 * DAY);
    expect(getUser(db, userId)?.planUntil).toBe(NOW + 60 * DAY);
    expect(listMembershipGrants(db, userId)).toHaveLength(2);
    recordBillingRefund(db, { provider: "stripe", transactionId: "in_old", refundId: "re_old", amountMinor: 1500 }, NOW + 31 * DAY);
    expect(getUser(db, userId)?.planUntil).toBe(NOW + 60 * DAY);
  });
  it("does not activate future paid periods early or bridge gaps", () => {
    const o = stripeOrder();
    recordBillingPayment(db, { orderId: o.id, provider: "stripe", transactionId: "in_future", amountMinor: 1500, currency: "usd", periodStart: NOW + DAY, periodEnd: NOW + 31 * DAY }, NOW);
    expect(getUser(db, userId)?.plan).toBe("free");
    reconcileBillingMembership(db, userId, NOW + DAY);
    expect(getUser(db, userId)?.planUntil).toBe(NOW + 31 * DAY);
  });
  it("does not add subscription duration when two invoices refer to the same period", () => {
    const o = stripeOrder();
    const first = { orderId:o.id,provider:"stripe" as const,transactionId:"in_first",amountMinor:1500,currency:"usd",periodStart:NOW,periodEnd:NOW+30*DAY };
    recordBillingPayment(db,first,NOW);
    recordBillingPayment(db,{...first,transactionId:"in_reissued"},NOW);
    expect(getUser(db,userId)?.planUntil).toBe(NOW+30*DAY);
    recordBillingRefund(db,{provider:"stripe",transactionId:"in_first",refundId:"re_first",amountMinor:1500},NOW);
    expect(getUser(db,userId)?.planUntil).toBe(NOW+30*DAY);
    recordBillingRefund(db,{provider:"stripe",transactionId:"in_reissued",refundId:"re_reissued",amountMinor:1500},NOW);
    expect(getUser(db,userId)?.plan).toBe("free");
  });
});
