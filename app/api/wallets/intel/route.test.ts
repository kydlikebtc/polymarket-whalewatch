import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { contractErrors } from "../../../../scripts/openapi/contractCheck";
import { resetRateLimiter } from "../../../../lib/apiGuard";
import { issueApiKey } from "../../../../lib/apiKeys";
import { setApiPlans, setKeyApiPlan } from "../../../../lib/apiPlanStore";
import type { ApiPlanId } from "../../../../lib/apiPlans";
import { flushApiUsageForTest } from "../../../../lib/apiUsage";
import { openDb } from "../../../../lib/db";
import {
  ensureDevUser,
  grantPlan,
  upsertUserByTgChat,
} from "../../../../lib/users";
import { WALLET_INTEL_LIMITS } from "../../../../lib/walletIntel";
import { POST } from "./route";

// POST /api/wallets/intel(T24,§27):套餐和老 key 的权限、请求体的 400、按地址数计量和限速。
// 公开部署 + 真库 + 真 key;响应逐字段对 /api-docs/openapi.json。

const PATH = "/api/wallets/intel";
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  feedToken: process.env.SIGNAL_FEED_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "wallets-intel-"));
const file = join(dir, "test.sqlite");

beforeAll(() => {
  process.env.DASH_DB = file;
  process.env.PUBLIC_READONLY = "true";
  delete process.env.SIGNAL_FEED_TOKEN;
});
afterAll(() => {
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  if (saved.feedToken == null) delete process.env.SIGNAL_FEED_TOKEN;
  else process.env.SIGNAL_FEED_TOKEN = saved.feedToken;
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => resetRateLimiter());
afterEach(() => {
  // 计量是进程里的全局表:每个用例结束清进库里,下一个用例从空表开始。
  const db = openDb(file);
  try {
    flushApiUsageForTest(db);
  } finally {
    db.close();
  }
});

const addr = (i: number) => `0x${i.toString(16).padStart(40, "0")}`;
let seq = 0;

function withDb<T>(f: (db: ReturnType<typeof openDb>) => T): T {
  const db = openDb(file);
  try {
    return f(db);
  } finally {
    db.close();
  }
}

/** 老 key:主人是 dev 会员(当 Pro)或 paid 会员(当 Hobby)。 */
function legacyKey(owner: "dev" | "paid") {
  return withDb((db) => {
    let ownerUserId: number;
    if (owner === "dev") {
      ownerUserId = ensureDevUser(db, `dev-${++seq}`, 1000).id;
    } else {
      const u = upsertUserByTgChat(db, { chatId: `paid-${++seq}` }, 1000);
      grantPlan(db, { id: u.id, plan: "paid", days: null }, 1000);
      ownerUserId = u.id;
    }
    return issueApiKey(db, {
      label: `legacy-${owner}`,
      tier: "realtime",
      ownerUserId,
    });
  });
}

function planKey(plan: ApiPlanId) {
  return withDb((db) => {
    const u = upsertUserByTgChat(db, { chatId: `plan-${++seq}` }, 1000);
    const k = issueApiKey(db, {
      label: `plan-${plan}`,
      tier: "realtime",
      ownerUserId: u.id,
    });
    setKeyApiPlan(db, k.id, plan);
    return k;
  });
}

const call = async (token: string | null, body: unknown) => {
  const res = await POST(
    new Request(`http://localhost${PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { "x-feed-token": token } : {}),
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
  const json = await res.json();
  expect(contractErrors(PATH, res.status, json)).toEqual([]);
  return { status: res.status, body: json, headers: res.headers };
};

const walletCalls = (keyId: number) =>
  withDb(
    (db) =>
      (
        db
          .prepare(
            "SELECT COALESCE(SUM(calls), 0) AS n FROM api_usage_day WHERE key_id = ? AND route_group = 'wallet'",
          )
          .get(keyId) as { n: number }
      ).n,
  );

describe("POST /api/wallets/intel 的门", () => {
  it("不带 key → 401", async () => {
    legacyKey("dev");
    const r = await call(null, { addresses: [addr(1)] });
    expect(r.status).toBe(401);
  });

  it("老 key:dev 会员可用;paid 会员 403 写明要 Pro", async () => {
    const dev = await call(legacyKey("dev").key, { addresses: [addr(1)] });
    expect(dev.status).toBe(200);

    const paid = await call(legacyKey("paid").key, { addresses: [addr(1)] });
    expect(paid.status).toBe(403);
    expect(paid.body).toMatchObject({ plan: "hobby", requiredPlan: "pro" });
  });

  it("有套餐的 key:Hobby 403(要 Pro),Pro 200;运营者改了套餐表就跟着变", async () => {
    const hobby = await call(planKey("hobby").key, { addresses: [addr(1)] });
    expect(hobby.status).toBe(403);
    expect(hobby.body).toMatchObject({ plan: "hobby", requiredPlan: "pro" });
    expect(
      (await call(planKey("pro").key, { addresses: [addr(1)] })).status,
    ).toBe(200);

    withDb((db) =>
      setApiPlans(db, { hobby: { walletIntel: true } } as never, 1000),
    );
    expect(
      (await call(planKey("hobby").key, { addresses: [addr(1)] })).status,
    ).toBe(200);
    withDb((db) =>
      setApiPlans(db, { hobby: { walletIntel: false } } as never, 1000),
    );
  });

  it("没有 wallet 范围 → 403", async () => {
    const k = withDb((db) =>
      issueApiKey(db, {
        label: "market-only",
        tier: "realtime",
        busTypes: ["market"],
        ownerUserId: ensureDevUser(db, `scoped-${++seq}`, 1000).id,
      }),
    );
    const r = await call(k.key, { addresses: [addr(1)] });
    expect(r.status).toBe(403);
    expect(r.body.error).toBe("scope 'wallet' not granted for this key");
  });
});

describe("请求体", () => {
  it("不是 JSON、形状不对、为空、格式不对、去重后超过 100 → 400,写明是哪一个", async () => {
    const k = legacyKey("dev").key;
    expect((await call(k, "not json")).status).toBe(400);
    expect((await call(k, { wallets: [addr(1)] })).status).toBe(400);
    expect((await call(k, { addresses: [] })).status).toBe(400);
    const bad = await call(k, { addresses: [addr(1), "0xnope"] });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toContain("addresses[1]");
    const many = Array.from({ length: 101 }, (_, i) => addr(i + 1));
    expect((await call(k, { addresses: many })).status).toBe(400);
  });

  it("200:按小写去重,count 是去重后的个数,没见过的 known: false", async () => {
    const k = legacyKey("dev").key;
    const r = await call(k, {
      addresses: [
        addr(10),
        addr(10).toUpperCase().replace("0X", "0x"),
        addr(11),
      ],
    });
    expect(r.status).toBe(200);
    expect(r.body.count).toBe(2);
    expect(r.body.wallets).toEqual([
      { address: addr(10), known: false },
      { address: addr(11), known: false },
    ]);
    expect(r.headers.get("cache-control")).toBeNull();
  });
});

describe("按地址数计量和限速", () => {
  it("计量:n 个地址记 n 次 wallet 组(老 key 和有套餐的 key 都是)", async () => {
    const legacy = legacyKey("dev");
    await call(legacy.key, { addresses: [addr(1), addr(2), addr(3)] });
    const pro = planKey("pro");
    await call(pro.key, {
      addresses: Array.from({ length: 40 }, (_, i) => addr(i + 1)),
    });
    withDb((db) => flushApiUsageForTest(db));
    expect(walletCalls(legacy.id)).toBe(3);
    expect(walletCalls(pro.id)).toBe(40);
  });

  it("有套餐的 key:总桶按地址数扣(Pro 每分钟 300 → 三次 100 个之后 429,正文带套餐)", async () => {
    const k = planKey("pro").key;
    const hundred = Array.from({ length: 100 }, (_, i) => addr(i + 1));
    for (let i = 0; i < 3; i++) {
      expect((await call(k, { addresses: hundred })).status).toBe(200);
    }
    const r = await call(k, { addresses: [addr(1)] });
    expect(r.status).toBe(429);
    expect(r.body).toMatchObject({ plan: "pro", limitPerMin: 300 });
    expect(r.headers.get("retry-after")).toBe(String(r.body.retryAfterSec));
  });

  it("老 key:每分钟按地址数的预算,超了 429 + Retry-After;换一把 key 照常", async () => {
    const k = legacyKey("dev").key;
    const hundred = Array.from({ length: 100 }, (_, i) => addr(i + 1));
    const rounds = WALLET_INTEL_LIMITS.perIp / 100;
    for (let i = 0; i < rounds; i++) {
      expect((await call(k, { addresses: hundred })).status).toBe(200);
    }
    const r = await call(k, { addresses: [addr(1)] });
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBe("60");
    expect(
      (await call(legacyKey("dev").key, { addresses: [addr(1)] })).status,
    ).toBe(200);
  });
});
