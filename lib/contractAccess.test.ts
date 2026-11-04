import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { guardExpensive, resetRateLimiter } from "./apiGuard";
import { issueApiKey } from "./apiKeys";
import {
  CONTRACT_RETRY_AFTER_SEC,
  gateContract,
  type ContractGateOpts,
} from "./contractAccess";
import { openDb, type DB } from "./db";
import { ensureDevUser } from "./users";

// 2026-11-03 批次对外端点共用的那道门。四步的顺序就是语义:鉴权 → 范围 →
// tier → 限流。这里用显式 env 钉死「公开部署」,不依赖进程环境。

const PUBLIC = { PUBLIC_READONLY: "true" };
let db: DB;

beforeEach(() => {
  db = openDb(":memory:");
  resetRateLimiter();
});
afterEach(() => {
  db.close();
  resetRateLimiter();
});

const key = (tier: "realtime" | "delayed", scopes: string[] | null = null) =>
  issueApiKey(db, {
    label: "测试订户",
    tier,
    busTypes: scopes,
    ownerUserId: ensureDevUser(db, "test-consumer", 1000).id,
  }).key;

const req = (token?: string) =>
  new Request("http://localhost/api/holdings-board", {
    headers: token ? { "x-feed-token": token } : {},
  });

const gate = (
  token: string | undefined,
  opts: Partial<ContractGateOpts> = {},
  env: Record<string, string> = PUBLIC,
) => gateContract(req(token), db, { what: "the board", ...opts }, env);

async function denied(g: ReturnType<typeof gate>) {
  expect(g.ok).toBe(false);
  if (g.ok) throw new Error("unreachable");
  return {
    status: g.response.status,
    body: (await g.response.json()) as { error: string },
    headers: g.response.headers,
  };
}

describe("gateContract", () => {
  it("本地开发(非公开部署):不要 key,按 realtime 放行", () => {
    const g = gate(undefined, { scope: "wallet" }, {});
    expect(g.ok).toBe(true);
    if (g.ok) expect(g.access.tier).toBe("realtime");
  });

  it("公开部署:一把 key 都没发 → 403;发过但没带 → 401;响应体都是 {error}", async () => {
    const closed = await denied(gate(undefined));
    expect(closed.status).toBe(403);
    expect(typeof closed.body.error).toBe("string");

    key("realtime");
    const missing = await denied(gate(undefined));
    expect(missing.status).toBe(401);
    expect(Object.keys(missing.body)).toEqual(["error"]);
  });

  it("延迟档 → 403(快照回不到 30 分钟前,做不到就不给)", async () => {
    const d = await denied(gate(key("delayed")));
    expect(d.status).toBe(403);
    expect(d.body.error).toBe("the board requires the realtime tier");
  });

  it("范围:没授予 → 403;不限范围的 key 放行;零上游的读物不看范围", async () => {
    const strategyOnly = key("realtime", ["strategy"]);
    const d = await denied(gate(strategyOnly, { scope: "wallet" }));
    expect(d.status).toBe(403);
    expect(d.body.error).toBe("scope 'wallet' not granted for this key");

    expect(gate(strategyOnly).ok).toBe(true);
    expect(gate(key("realtime"), { scope: "wallet" }).ok).toBe(true);
    expect(
      gate(key("realtime", ["market"]), { scope: "market" }).ok,
    ).toBe(true);
    // market 不顶 wallet:钱包不是市场。
    expect(gate(key("realtime", ["market"]), { scope: "wallet" }).ok).toBe(
      false,
    );
  });

  it("限流按 key 计:超了 429 + Retry-After;另一把 key 不受连累", async () => {
    const a = key("realtime");
    const b = key("realtime");
    const rateLimit = {
      route: "test-route",
      limits: { perIp: 4, global: 100, cost: 2 },
    };
    expect(gate(a, { rateLimit }).ok).toBe(true);
    expect(gate(a, { rateLimit }).ok).toBe(true);
    const d = await denied(gate(a, { rateLimit }));
    expect(d.status).toBe(429);
    expect(d.headers.get("retry-after")).toBe(
      String(CONTRACT_RETRY_AFTER_SEC),
    );
    expect(d.body.error).toContain("Retry-After");
    expect(gate(b, { rateLimit }).ok).toBe(true);
  });

  it("全站上限与站内同名路由共用一个桶:站内把它用满,对外也 429", async () => {
    const limits = { perIp: 100, global: 3 };
    // 站内的访客(按 IP 计主体)把全站上限吃满。
    for (let i = 0; i < 3; i++) {
      expect(
        guardExpensive(req(), "shared-route", limits, {}, PUBLIC),
      ).toBeNull();
    }
    const d = await denied(
      gate(key("realtime"), { rateLimit: { route: "shared-route", limits } }),
    );
    expect(d.status).toBe(429);
  });

  it("限流排在鉴权之后:被拒的请求不吃预算", async () => {
    const rateLimit = {
      route: "test-route-2",
      limits: { perIp: 1, global: 1 },
    };
    key("realtime");
    for (let i = 0; i < 3; i++) {
      expect((await denied(gate(undefined, { rateLimit }))).status).toBe(401);
    }
    expect(gate(key("realtime"), { rateLimit }).ok).toBe(true);
  });
});
