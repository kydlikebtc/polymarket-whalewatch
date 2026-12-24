import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetRateLimiter } from "./apiGuard";
import { issueApiKey } from "./apiKeys";
import { chargePlanBucket, planRateLimited } from "./apiPlanGate";
import { setApiPlans, setKeyApiPlan, type KeyPlan } from "./apiPlanStore";
import { DEFAULT_API_PLANS, type ApiPlanId } from "./apiPlans";
import { countApiCall, flushApiUsageForTest } from "./apiUsage";
import { readApiCustomers, readMyUsage } from "./apiUsageView";
import { gateContract, gateData } from "./contractAccess";
import { openDb, type DB } from "./db";
import { checkFeedAccess, feedDenied } from "./feedAuth";
import { ensureDevUser, grantPlan, upsertUserByTgChat } from "./users";
import { listActiveWebhooks, registerWebhook } from "./webhookDelivery";

// T22(Y30):有套餐的 key 的总桶、429 / 403 正文、能力、数据深度、Webhook;老 key 一样不变。

const PUBLIC = { PUBLIC_READONLY: "true" };
let db: DB;

beforeEach(() => {
  db = openDb(":memory:");
  resetRateLimiter();
});
afterEach(() => {
  // 计量是进程里的全局表:每个用例结束把它清进这个用例的库,下一个用例从空表开始。
  flushApiUsageForTest(db);
  db.close();
  resetRateLimiter();
});

const nowSec = () => Math.floor(Date.now() / 1000);

/** 一把老 key(dev 用户名下,realtime)。 */
function legacyKey() {
  return issueApiKey(db, {
    label: "legacy",
    tier: "realtime",
    ownerUserId: ensureDevUser(db, "legacy-owner", 1000).id,
  });
}

/** 一把有套餐的 key:主人是免费的 Telegram 用户(只买 API、没有会员)。 */
function planKey(plan: ApiPlanId) {
  const owner = upsertUserByTgChat(db, { chatId: `tg-${plan}` }, 1000);
  const k = issueApiKey(db, {
    label: `k-${plan}`,
    tier: "realtime",
    ownerUserId: owner.id,
  });
  setKeyApiPlan(db, k.id, plan);
  return { ...k, ownerId: owner.id };
}

const req = (token: string, path = "/api/signals") =>
  new Request(`http://localhost${path}`, {
    headers: { "x-feed-token": token },
  });

describe("所有免费 key 合用的桶", () => {
  const plans = DEFAULT_API_PLANS;
  const kp = (id: ApiPlanId): KeyPlan => ({
    id,
    source: "key",
    until: null,
    plan: plans[id],
  });
  const T = 1_800_000_000_000;

  it("二十把跑满以后,下一把免费的 429 并说明是合用的满了;付费的不受影响", async () => {
    for (let k = 1; k <= 20; k++)
      for (let i = 0; i < 30; i++)
        expect(chargePlanBucket(k, kp("free"), 1, T).ok).toBe(true);
    const r = chargePlanBucket(21, kp("free"), 1, T);
    expect(r).toMatchObject({ ok: false, pool: true });
    if (r.ok) return;
    const res = planRateLimited(kp("free"), r);
    expect(res.status).toBe(429);
    expect((await res.json()).error).toContain("all Free keys together");
    expect(chargePlanBucket(22, kp("hobby"), 1, T).ok).toBe(true);
    expect(chargePlanBucket(21, kp("free"), 1, T + 61_000).ok).toBe(true);
  });

  it("一把失控的 key 只花掉自己那 30 次,不占合用的", () => {
    for (let i = 0; i < 2000; i++) chargePlanBucket(1, kp("free"), 1, T);
    const over = chargePlanBucket(1, kp("free"), 1, T);
    expect(over).toMatchObject({ ok: false });
    expect(over).not.toHaveProperty("pool");
    for (let k = 2; k <= 20; k++)
      for (let i = 0; i < 30; i++)
        expect(chargePlanBucket(k, kp("free"), 1, T).ok).toBe(true);
  });
});

describe("checkFeedAccess 套餐总桶", () => {
  it("老 key:没有 apiPlan 字段,不进总桶(打 200 次也不 429)", () => {
    const k = legacyKey();
    for (let i = 0; i < 200; i++) {
      const a = checkFeedAccess(req(k.key), db, PUBLIC);
      expect(a.ok).toBe(true);
      if (a.ok) expect("apiPlan" in a).toBe(false);
    }
  });

  it("有套餐的 key:第 ratePerMin+1 次 429,正文四个字段 + Retry-After", async () => {
    setApiPlans(db, { hobby: { ratePerMin: 3 } } as never, nowSec());
    const k = planKey("hobby");
    for (let i = 0; i < 3; i++) {
      const a = checkFeedAccess(req(k.key), db, PUBLIC);
      expect(a.ok && a.apiPlan?.id).toBe("hobby");
    }
    const a = checkFeedAccess(req(k.key), db, PUBLIC);
    expect(a.ok).toBe(false);
    if (a.ok) throw new Error("unreachable");
    const res = feedDenied(a);
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(
      ["error", "limitPerMin", "plan", "retryAfterSec"].sort(),
    );
    expect(body).toMatchObject({ plan: "hobby", limitPerMin: 3 });
    expect(body.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(body.retryAfterSec).toBeLessThanOrEqual(60);
    expect(res.headers.get("retry-after")).toBe(String(body.retryAfterSec));
  });

  it("总桶跨接口共用:信号和数据接口扣同一个桶", async () => {
    setApiPlans(db, { pro: { ratePerMin: 2 } } as never, nowSec());
    const k = planKey("pro");
    expect(checkFeedAccess(req(k.key), db, PUBLIC).ok).toBe(true);
    expect(gateData(req(k.key, "/api/data/site"), db, PUBLIC).ok).toBe(true);
    const g = gateData(req(k.key, "/api/data/site"), db, PUBLIC);
    expect(g.ok).toBe(false);
    if (g.ok) throw new Error("unreachable");
    expect(g.response.status).toBe(429);
    expect((await g.response.json()).plan).toBe("pro");
  });

  it("本地开发不扣桶", () => {
    setApiPlans(db, { free: { ratePerMin: 1 } } as never, nowSec());
    const k = planKey("free");
    for (let i = 0; i < 5; i++) {
      expect(checkFeedAccess(req(k.key), db, {}).ok).toBe(true);
    }
  });
});

describe("能力与 403 正文", () => {
  it("Free:信号是延迟档;要实时的接口回 403 { error, plan, requiredPlan: hobby }", async () => {
    const k = planKey("free");
    const a = checkFeedAccess(req(k.key), db, PUBLIC);
    expect(a.ok && a.tier).toBe("delayed");
    const g = gateContract(req(k.key), db, { what: "the board" }, PUBLIC);
    expect(g.ok).toBe(false);
    if (g.ok) throw new Error("unreachable");
    expect(g.response.status).toBe(403);
    const body = await g.response.json();
    expect(Object.keys(body).sort()).toEqual(
      ["error", "plan", "requiredPlan"].sort(),
    );
    expect(body).toMatchObject({ plan: "free", requiredPlan: "hobby" });
  });

  it("Hobby:实时流 403 要 Pro;Pro 放行", async () => {
    const h = planKey("hobby");
    const g = gateContract(
      req(h.key, "/api/stream"),
      db,
      { what: "the live stream", capability: "stream" },
      PUBLIC,
    );
    expect(g.ok).toBe(false);
    if (g.ok) throw new Error("unreachable");
    expect(await g.response.json()).toMatchObject({
      plan: "hobby",
      requiredPlan: "pro",
    });
    const p = planKey("pro");
    const ok = gateContract(
      req(p.key, "/api/stream"),
      db,
      { what: "the live stream", capability: "stream" },
      PUBLIC,
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.access.apiPlan?.plan.streamConnections).toBe(2);
  });

  it("Free 撞要能力的实时接口:requiredPlan 是两样都有的最低套餐(钱包情报 → Pro,不是 Hobby)", async () => {
    const f = planKey("free");
    const g = gateContract(
      req(f.key, "/api/wallets/intel"),
      db,
      { what: "wallet intel", capability: "walletIntel" },
      PUBLIC,
    );
    expect(g.ok).toBe(false);
    if (g.ok) throw new Error("unreachable");
    expect(g.response.status).toBe(403);
    const body = await g.response.json();
    expect(body).toMatchObject({ plan: "free", requiredPlan: "pro" });
    expect(body.error).toContain("wallet intel");
    expect(body.error).toContain("Pro");
  });

  it("老 key 的 403 正文照旧只有 error(延迟档 key 撞实时接口)", async () => {
    const owner = ensureDevUser(db, "legacy-owner", 1000).id;
    const k = issueApiKey(db, {
      label: "dl",
      tier: "delayed",
      ownerUserId: owner,
    });
    const g = gateContract(req(k.key), db, { what: "the board" }, PUBLIC);
    expect(g.ok).toBe(false);
    if (g.ok) throw new Error("unreachable");
    expect(await g.response.json()).toEqual({
      error: "the board requires the realtime tier",
    });
  });

  it("老 key 的实时流不看套餐能力", () => {
    const k = legacyKey();
    const g = gateContract(
      req(k.key, "/api/stream"),
      db,
      { what: "the live stream", capability: "stream" },
      PUBLIC,
    );
    expect(g.ok).toBe(true);
  });
});

describe("数据接口深度", () => {
  it("有套餐的 key 按套餐给深度;老 key 按主人会员", () => {
    for (const [plan, depth] of [
      ["free", "free"],
      ["hobby", "paid"],
      ["pro", "dev"],
    ] as const) {
      const k = planKey(plan);
      const g = gateData(req(k.key, "/api/data/site"), db, PUBLIC);
      expect(g.ok && g.caller.plan).toBe(depth);
    }
    const legacy = legacyKey();
    const g = gateData(req(legacy.key, "/api/data/site"), db, PUBLIC);
    expect(g.ok && g.caller.plan).toBe("dev");
  });
});

describe("Webhook 按套餐", () => {
  it("套餐不含 Webhook 的 key 投递时跳过(登记不删);含的照投,不看会员", () => {
    const now = nowSec();
    const h = planKey("hobby");
    const p = planKey("pro");
    registerWebhook(db, {
      apiKeyId: h.id,
      url: "https://a.example/h",
      secret: "x".repeat(16),
    });
    registerWebhook(db, {
      apiKeyId: p.id,
      url: "https://b.example/h",
      secret: "x".repeat(16),
    });
    const urls = listActiveWebhooks(db, now).map((w) => w.url);
    expect(urls).toEqual(["https://b.example/h"]);
    expect(
      (
        db.prepare("SELECT COUNT(*) AS n FROM webhook_endpoints").get() as {
          n: number;
        }
      ).n,
    ).toBe(2);
    const rows = readApiCustomers(db, now);
    const hRow = rows.find((r) => r.id === h.id)!;
    expect(hRow).toMatchObject({ webhooks: 1, webhookBlockedByPlan: true });
    expect(rows.find((r) => r.id === p.id)).toMatchObject({
      webhooks: 1,
      webhookBlockedByPlan: false,
    });
  });
});

describe("用量面板读数", () => {
  it("readMyUsage:本人的 key、30 天按组、套餐来源;readApiCustomers 按调用数排", () => {
    const now = nowSec();
    const p = planKey("pro");
    const legacy = legacyKey();
    countApiCall(p.id, "/api/signals", () => db, now);
    countApiCall(p.id, "/api/data/site", () => db, now);
    countApiCall(p.id, "/api/data/site", () => db, now);
    countApiCall(legacy.id, "/api/signals", () => db, now);
    flushApiUsageForTest(db);
    const mine = readMyUsage(db, p.ownerId, now);
    expect(mine.days).toHaveLength(30);
    const today = mine.days[29];
    expect(today.total).toBe(3);
    expect(today.groups).toMatchObject({ signals: 1, data: 2 });
    expect(mine.keys).toEqual([
      {
        id: p.id,
        label: "k-pro",
        plan: {
          id: "pro",
          source: "key",
          until: null,
          ratePerMin: 300,
          commercial: false,
        },
        lastUsedAt: null,
        calls30d: 3,
      },
    ]);
    const all = readApiCustomers(db, now);
    expect(all.map((r) => r.id)).toEqual([p.id, legacy.id]);
    // 老 key(dev 会员)按会员折算成 Pro,没有总桶。
    expect(all[1].plan).toMatchObject({
      id: "pro",
      source: "member",
      ratePerMin: null,
    });
  });

  it("老 key 的主人是付费会员:按会员折算成 Hobby", () => {
    const owner = upsertUserByTgChat(db, { chatId: "tg-free" }, 1000);
    grantPlan(db, { id: owner.id, plan: "paid", days: null }, 1000);
    const k = issueApiKey(db, {
      label: "paid-key",
      tier: "realtime",
      ownerUserId: owner.id,
    });
    expect(readMyUsage(db, owner.id, nowSec()).keys[0].plan).toMatchObject({
      id: "hobby",
      source: "member",
    });
    expect(k.id).toBeGreaterThan(0);
  });
});
