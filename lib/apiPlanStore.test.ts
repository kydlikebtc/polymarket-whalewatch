import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  API_PLAN_IDS,
  DEFAULT_API_PLANS,
  legacyPlanFor,
  lowestPlanWith,
  normalizeApiPlans,
} from "./apiPlans";
import {
  activeApiGrant,
  addApiGrant,
  getApiPlans,
  resolveKeyPlan,
  setApiPlans,
  setKeyApiPlan,
} from "./apiPlanStore";
import {
  getApiKeyAccessById,
  issueApiKey,
  listApiKeys,
  verifyApiKey,
} from "./apiKeys";
import {
  confirmManualOrder,
  createBillingOrder,
  getBillingOverview,
  publicBillingOrder,
  refundManualOrder,
  saveBillingProduct,
} from "./billing";
import { openDb, type DB } from "./db";
import { createDevUser, upsertUserByTgChat } from "./users";

const NOW = 1_800_000_000;
const DAY = 86400;

describe("apiPlans defaults and normalize", () => {
  it("five plans in order with the table's defaults", () => {
    expect(API_PLAN_IDS).toEqual([
      "free",
      "hobby",
      "pro",
      "business",
      "enterprise",
    ]);
    expect(DEFAULT_API_PLANS.free).toMatchObject({
      ratePerMin: 30,
      dataDepth: "free",
      realtimeSignals: false,
      stream: false,
      commercial: false,
      attribution: true,
      listPriceUsd: 0,
    });
    expect(DEFAULT_API_PLANS.hobby).toMatchObject({
      ratePerMin: 120,
      dataDepth: "paid",
      realtimeSignals: true,
      stream: false,
      listPriceUsd: 29,
    });
    expect(DEFAULT_API_PLANS.pro).toMatchObject({
      ratePerMin: 300,
      dataDepth: "dev",
      stream: true,
      webhook: true,
      walletIntel: true,
      listPriceUsd: 99,
    });
    expect(DEFAULT_API_PLANS.business).toMatchObject({
      ratePerMin: 1200,
      commercial: true,
      listPriceUsd: 299,
      priceFrom: true,
    });
    expect(DEFAULT_API_PLANS.enterprise.listPriceUsd).toBeNull();
  });

  it("bad values fall back, numbers are clamped, unknown plans ignored", () => {
    const p = normalizeApiPlans({
      free: { ratePerMin: -5, dataDepth: "huge", stream: "yes" },
      hobby: { ratePerMin: 1e9, listPriceUsd: null },
      nope: { ratePerMin: 1 },
    });
    expect(p.free.ratePerMin).toBe(1);
    expect(p.free.dataDepth).toBe("free");
    expect(p.free.stream).toBe(false);
    expect(p.hobby.ratePerMin).toBe(100_000);
    expect(p.hobby.listPriceUsd).toBeNull();
    expect(Object.keys(p)).toEqual([...API_PLAN_IDS]);
    expect(normalizeApiPlans("garbage")).toEqual(DEFAULT_API_PLANS);
  });

  it("legacy mapping and lowest plan with a capability", () => {
    expect(legacyPlanFor("dev")).toBe("pro");
    expect(legacyPlanFor("paid")).toBe("hobby");
    expect(legacyPlanFor("free")).toBeNull();
    expect(lowestPlanWith(DEFAULT_API_PLANS, (p) => p.stream)).toBe("pro");
    expect(lowestPlanWith(DEFAULT_API_PLANS, (p) => p.commercial)).toBe(
      "business",
    );
  });
});

describe("apiPlanStore", () => {
  let db: DB;
  beforeEach(() => {
    db = openDb(":memory:");
  });
  afterEach(() => {
    db.close();
    vi.unstubAllEnvs();
  });

  it("config stores only through normalize and writes history once per change", () => {
    expect(getApiPlans(db)).toEqual(DEFAULT_API_PLANS);
    const next = setApiPlans(db, { hobby: { ratePerMin: 150 } }, NOW);
    expect(next.hobby.ratePerMin).toBe(150);
    expect(next.hobby.dataDepth).toBe("paid");
    setApiPlans(db, { hobby: { ratePerMin: 150 } }, NOW + 1);
    const hist = db
      .prepare(
        "SELECT COUNT(*) AS n FROM config_history WHERE key = 'api_plans'",
      )
      .get() as { n: number };
    expect(hist.n).toBe(1);
    expect(getApiPlans(db).hobby.ratePerMin).toBe(150);
  });

  it("prepaid grants stack on the same plan; the highest active plan wins", () => {
    const u = upsertUserByTgChat(db, { chatId: "c1" }, NOW).id;
    addApiGrant(db, {
      userId: u,
      apiPlan: "hobby",
      sourceType: "payment",
      sourceKey: "a",
      startsAt: null,
      endsAt: null,
      durationSec: 30 * DAY,
      at: NOW,
    });
    addApiGrant(db, {
      userId: u,
      apiPlan: "hobby",
      sourceType: "payment",
      sourceKey: "b",
      startsAt: null,
      endsAt: null,
      durationSec: 30 * DAY,
      at: NOW + DAY,
    });
    const rows = db
      .prepare(
        "SELECT starts_at, ends_at FROM billing_api_grants ORDER BY starts_at",
      )
      .all() as { starts_at: number; ends_at: number }[];
    expect(rows[1].starts_at).toBe(NOW + 30 * DAY);
    expect(rows[1].ends_at).toBe(NOW + 60 * DAY);
    // 同一来源键重放不写第二条。
    addApiGrant(db, {
      userId: u,
      apiPlan: "hobby",
      sourceType: "payment",
      sourceKey: "b",
      startsAt: null,
      endsAt: null,
      durationSec: 30 * DAY,
      at: NOW + DAY,
    });
    expect(
      (
        db.prepare("SELECT COUNT(*) AS n FROM billing_api_grants").get() as {
          n: number;
        }
      ).n,
    ).toBe(2);
    addApiGrant(db, {
      userId: u,
      apiPlan: "pro",
      sourceType: "payment",
      sourceKey: "c",
      startsAt: NOW,
      endsAt: NOW + 10 * DAY,
      durationSec: null,
      at: NOW,
    });
    expect(activeApiGrant(db, u, NOW + DAY)?.apiPlan).toBe("pro");
    expect(activeApiGrant(db, u, NOW + 11 * DAY)?.apiPlan).toBe("hobby");
    expect(activeApiGrant(db, u, NOW + 61 * DAY)).toBeNull();
  });

  it("legacy keys are byte-for-byte unchanged: no apiPlan field anywhere", () => {
    const dev = createDevUser(db, "consumer", NOW);
    const k = issueApiKey(
      db,
      { label: "old", tier: "realtime", ownerUserId: dev.id },
      NOW,
    );
    expect(verifyApiKey(db, k.key, NOW)).toEqual({
      id: k.id,
      label: "old",
      tier: "realtime",
      busTypes: null,
    });
    expect(listApiKeys(db)[0]).not.toHaveProperty("apiPlan");
    expect(
      resolveKeyPlan(db, { apiPlan: null, ownerUserId: dev.id }, NOW),
    ).toBeNull();
  });

  it("a key with a plan set on it carries the plan; free plan forces delayed", () => {
    const dev = createDevUser(db, "consumer", NOW);
    const k = issueApiKey(
      db,
      {
        label: "biz",
        tier: "realtime",
        ownerUserId: dev.id,
        apiPlan: "business",
      },
      NOW,
    );
    const info = getApiKeyAccessById(db, k.id, NOW);
    expect(info?.tier).toBe("realtime");
    expect(info?.apiPlan).toMatchObject({
      id: "business",
      source: "key",
      until: null,
    });
    expect(listApiKeys(db)[0].apiPlan).toBe("business");
    expect(setKeyApiPlan(db, k.id, "free")).toBe(true);
    expect(getApiKeyAccessById(db, k.id, NOW)?.tier).toBe("delayed");
    expect(setKeyApiPlan(db, k.id, null)).toBe(true);
    expect(getApiKeyAccessById(db, k.id, NOW)).not.toHaveProperty("apiPlan");
  });

  it("a free member who bought an API plan has a valid key until the grant ends", () => {
    const u = upsertUserByTgChat(db, { chatId: "buyer" }, NOW).id;
    const k = issueApiKey(
      db,
      { label: "mine", tier: "realtime", ownerUserId: u },
      NOW,
    );
    // 免费会员、没买 API:老规则下无效。
    expect(getApiKeyAccessById(db, k.id, NOW)).toBeNull();
    addApiGrant(db, {
      userId: u,
      apiPlan: "hobby",
      sourceType: "payment",
      sourceKey: "p1",
      startsAt: null,
      endsAt: null,
      durationSec: 30 * DAY,
      at: NOW,
    });
    const info = getApiKeyAccessById(db, k.id, NOW + DAY);
    expect(info?.apiPlan).toMatchObject({
      id: "hobby",
      source: "grant",
      until: NOW + 30 * DAY,
    });
    expect(info?.tier).toBe("realtime");
    expect(getApiKeyAccessById(db, k.id, NOW + 31 * DAY)).toBeNull();
  });

  it("a self-claimed Free key follows what its owner bought, and goes back to Free after", () => {
    const u = upsertUserByTgChat(db, { chatId: "upgrader" }, NOW).id;
    const k = issueApiKey(
      db,
      { label: "free", tier: "delayed", ownerUserId: u, apiPlan: "free" },
      NOW,
    );
    expect(getApiKeyAccessById(db, k.id, NOW)).toMatchObject({
      tier: "delayed",
      apiPlan: { id: "free", source: "key", until: null },
    });
    addApiGrant(db, {
      userId: u,
      apiPlan: "hobby",
      sourceType: "payment",
      sourceKey: "p1",
      startsAt: null,
      endsAt: null,
      durationSec: 30 * DAY,
      at: NOW,
    });
    expect(getApiKeyAccessById(db, k.id, NOW + DAY)).toMatchObject({
      tier: "realtime",
      apiPlan: { id: "hobby", source: "grant", until: NOW + 30 * DAY },
    });
    expect(getApiKeyAccessById(db, k.id, NOW + 31 * DAY)).toMatchObject({
      tier: "delayed",
      apiPlan: { id: "free", source: "key" },
    });
  });

  it("a delayed key without a plan stays delayed when its owner buys one", () => {
    const u = upsertUserByTgChat(db, { chatId: "chose-delayed" }, NOW).id;
    const k = issueApiKey(
      db,
      { label: "mine", tier: "delayed", ownerUserId: u },
      NOW,
    );
    addApiGrant(db, {
      userId: u,
      apiPlan: "hobby",
      sourceType: "payment",
      sourceKey: "p1",
      startsAt: null,
      endsAt: null,
      durationSec: 30 * DAY,
      at: NOW,
    });
    expect(getApiKeyAccessById(db, k.id, NOW)?.tier).toBe("delayed");
  });

  it("billing: an API product payment writes an API grant, not a membership grant; full refund revokes it", () => {
    vi.stubEnv("BILLING_MANUAL_ENABLED", "1");
    const u = upsertUserByTgChat(db, { chatId: "payer" }, NOW).id;
    saveBillingProduct(
      db,
      {
        id: "api-pro",
        name: "API Pro",
        plan: "paid",
        durationDays: 30,
        amountMinor: 9900,
        currency: "usd",
        currencyDecimals: 2,
        active: true,
        manualEnabled: true,
        manualInstructions: "Pay the operator.",
        stripePriceId: null,
        billingMode: "prepaid",
        kind: "api",
        apiPlan: "pro",
      },
      NOW,
    );
    saveBillingProduct(
      db,
      {
        id: "member",
        name: "Member",
        plan: "paid",
        durationDays: 30,
        amountMinor: 1500,
        currency: "usd",
        currencyDecimals: 2,
        active: true,
        manualEnabled: true,
        manualInstructions: "Pay the operator.",
        stripePriceId: null,
        billingMode: "prepaid",
      },
      NOW,
    );
    // 会员页只列会员商品,字段和以前一样。
    const overview = getBillingOverview(db, u, NOW);
    expect(overview.products.map((p) => p.id)).toEqual(["member"]);
    expect(overview.products[0]).not.toHaveProperty("kind");
    const o = createBillingOrder(
      db,
      {
        userId: u,
        productId: "api-pro",
        provider: "manual",
        requestId: "req-api-pro-0001",
      },
      NOW,
    );
    expect(publicBillingOrder(o)).toMatchObject({ apiPlan: "pro" });
    confirmManualOrder(
      db,
      {
        orderId: o.id,
        transactionId: "tx-api-1",
        amountMinor: 9900,
        currency: "usd",
      },
      NOW,
    );
    expect(activeApiGrant(db, u, NOW + 1)?.apiPlan).toBe("pro");
    const members = db
      .prepare(
        "SELECT COUNT(*) AS n FROM billing_membership_grants WHERE owner_user_id = ?",
      )
      .get(u) as { n: number };
    expect(members.n).toBe(0);
    refundManualOrder(
      db,
      { orderId: o.id, refundId: "rf-api-1", amountMinor: 9900 },
      NOW + 10,
    );
    expect(activeApiGrant(db, u, NOW + 11)).toBeNull();
  });

  it("API products need an API plan; membership products take none", () => {
    const base = {
      id: "x",
      name: "X",
      plan: "paid" as const,
      durationDays: 30,
      amountMinor: 100,
      currency: "usd",
      currencyDecimals: 2,
      active: false,
      manualEnabled: false,
      manualInstructions: null,
      stripePriceId: null,
      billingMode: "prepaid" as const,
    };
    expect(() => saveBillingProduct(db, { ...base, kind: "api" }, NOW)).toThrow(
      /API plan/,
    );
    expect(() =>
      saveBillingProduct(db, { ...base, apiPlan: "pro" }, NOW),
    ).toThrow(/take no API plan/);
  });
});
