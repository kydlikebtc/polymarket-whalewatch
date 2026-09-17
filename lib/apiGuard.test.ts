import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkWriteAccess,
  clientIp,
  guardExpensive,
  isPublicDeployment,
  rateLimit,
  rateLimiterSize,
  resetRateLimiter,
  tokenMatches,
} from "./apiGuard";

function req(headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/test", { headers });
}

describe("isPublicDeployment", () => {
  it("defaults to NODE_ENV=production", () => {
    expect(isPublicDeployment({ NODE_ENV: "production" })).toBe(true);
    expect(isPublicDeployment({ NODE_ENV: "development" })).toBe(false);
    expect(isPublicDeployment({})).toBe(false);
  });

  it("PUBLIC_READONLY explicit truthy wins over dev NODE_ENV", () => {
    for (const v of ["1", "true", "YES", " on "]) {
      expect(
        isPublicDeployment({ NODE_ENV: "development", PUBLIC_READONLY: v }),
      ).toBe(true);
    }
  });

  it("PUBLIC_READONLY explicit falsy wins over production NODE_ENV", () => {
    for (const v of ["0", "false", "no", "off"]) {
      expect(
        isPublicDeployment({ NODE_ENV: "production", PUBLIC_READONLY: v }),
      ).toBe(false);
    }
  });

  it("unrecognized PUBLIC_READONLY falls back to NODE_ENV", () => {
    expect(
      isPublicDeployment({ NODE_ENV: "production", PUBLIC_READONLY: "maybe" }),
    ).toBe(true);
    expect(
      isPublicDeployment({ NODE_ENV: "development", PUBLIC_READONLY: "maybe" }),
    ).toBe(false);
  });
});

describe("tokenMatches", () => {
  it("matches equal tokens and rejects different ones", () => {
    expect(tokenMatches("s3cret", "s3cret")).toBe(true);
    expect(tokenMatches("s3cret", "s3cret2")).toBe(false);
    expect(tokenMatches("wrong", "s3cret")).toBe(false);
  });

  it("never matches when either side is empty", () => {
    expect(tokenMatches("", "")).toBe(false);
    expect(tokenMatches("", "s3cret")).toBe(false);
    expect(tokenMatches("s3cret", "")).toBe(false);
  });
});

describe("checkWriteAccess", () => {
  const PROD = { NODE_ENV: "production", ADMIN_TOKEN: "s3cret" };

  it("always allows outside public deployments (local dev unchanged)", () => {
    const a = checkWriteAccess(req(), { NODE_ENV: "development" });
    expect(a.ok).toBe(true);
  });

  it("fails closed with 403 when public and no ADMIN_TOKEN configured", () => {
    const a = checkWriteAccess(req({ "x-admin-token": "anything" }), {
      NODE_ENV: "production",
    });
    expect(a).toMatchObject({ ok: false, status: 403 });
  });

  it("blank ADMIN_TOKEN counts as unconfigured (whitespace never a valid token)", () => {
    const a = checkWriteAccess(req(), {
      NODE_ENV: "production",
      ADMIN_TOKEN: "   ",
    });
    expect(a).toMatchObject({ ok: false, status: 403 });
  });

  it("401 without or with a wrong x-admin-token header", () => {
    expect(checkWriteAccess(req(), PROD)).toMatchObject({
      ok: false,
      status: 401,
    });
    expect(
      checkWriteAccess(req({ "x-admin-token": "nope" }), PROD),
    ).toMatchObject({ ok: false, status: 401 });
  });

  it("allows with the correct token", () => {
    expect(checkWriteAccess(req({ "x-admin-token": "s3cret" }), PROD)).toEqual({
      ok: true,
      actor: { kind: "admin" },
    });
  });

  // T7:actor 是**纯增量**扩展 —— 既有的 39 处调用点只判断 .ok,加一个字段
  // 不会改变它们的行为。这两条锁住「不变的部分确实没变」。
  it("既有调用点的 if (!access.ok) 判据不受 actor 影响", () => {
    const allowed = checkWriteAccess(req({ "x-admin-token": "s3cret" }), PROD);
    const denied = checkWriteAccess(req({}), PROD);
    expect(allowed.ok).toBe(true);
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.status).toBe(401);
  });

  it("⚠️ 提权红线:ADMIN_TOKEN 是 admin 的唯一来源", () => {
    // 本模块不看 cookie,也就不可能从会话里变出 admin。用户身份的解析在
    // lib/actor.ts,那里对 session 只发 kind:"user"。
    const withCookie = checkWriteAccess(
      req({ cookie: "ww_session=whatever" }),
      PROD,
    );
    expect(withCookie.ok).toBe(false);
  });
});

describe("clientIp", () => {
  it("prefers cf-connecting-ip, then first x-forwarded-for hop", () => {
    expect(clientIp(req({ "cf-connecting-ip": "1.2.3.4" }))).toBe("1.2.3.4");
    expect(clientIp(req({ "x-forwarded-for": "5.6.7.8, 9.9.9.9" }))).toBe(
      "5.6.7.8",
    );
    expect(clientIp(req())).toBe("unattributed");
  });
});

describe("rateLimit", () => {
  beforeEach(() => resetRateLimiter());

  it("allows up to the limit within a window, then blocks", () => {
    const t0 = 1_000_000;
    expect(rateLimit("k", 3, 60_000, t0)).toBe(true);
    expect(rateLimit("k", 3, 60_000, t0 + 1)).toBe(true);
    expect(rateLimit("k", 3, 60_000, t0 + 2)).toBe(true);
    expect(rateLimit("k", 3, 60_000, t0 + 3)).toBe(false);
  });

  it("resets after the window elapses", () => {
    const t0 = 1_000_000;
    expect(rateLimit("k", 1, 60_000, t0)).toBe(true);
    expect(rateLimit("k", 1, 60_000, t0 + 1)).toBe(false);
    expect(rateLimit("k", 1, 60_000, t0 + 60_000)).toBe(true);
  });

  it("isolates keys", () => {
    const t0 = 1_000_000;
    expect(rateLimit("a", 1, 60_000, t0)).toBe(true);
    expect(rateLimit("a", 1, 60_000, t0 + 1)).toBe(false);
    expect(rateLimit("b", 1, 60_000, t0 + 1)).toBe(true);
  });

  it("charges `cost` against the window, including on the first call", () => {
    const t0 = 1_000_000;
    // A single oversized call can exhaust the budget outright.
    expect(rateLimit("k", 10, 60_000, t0, 11)).toBe(false);
    // And costs accumulate rather than counting one-per-request.
    expect(rateLimit("j", 10, 60_000, t0, 6)).toBe(true);
    expect(rateLimit("j", 10, 60_000, t0 + 1, 4)).toBe(true);
    expect(rateLimit("j", 10, 60_000, t0 + 2, 1)).toBe(false);
  });

  it("enforces a HARD bucket cap under an all-fresh key flood", () => {
    const t0 = 1_000_000;
    // Nothing is expired, so the sweep can free nothing — the map must still
    // stop growing (this is what made MAX_BUCKETS a no-op before).
    for (let i = 0; i < 6000; i++) rateLimit(`ip-${i}`, 5, 60_000, t0 + i);
    expect(rateLimiterSize()).toBeLessThanOrEqual(4096);
  });

  it("reclaims capacity for new keys once the window rolls over", () => {
    const t0 = 1_000_000;
    for (let i = 0; i < 5000; i++) rateLimit(`ip-${i}`, 5, 60_000, t0);
    // A later call past the window: the sweep frees the expired keys, so a
    // fresh key is tracked again (the cap must not be a permanent lockout).
    expect(rateLimit("newcomer", 1, 60_000, t0 + 61_000)).toBe(true);
    expect(rateLimit("newcomer", 1, 60_000, t0 + 61_001)).toBe(false);
  });
});

describe("guardExpensive", () => {
  beforeEach(() => resetRateLimiter());
  const env = { NODE_ENV: "production" };
  const LIM = { perIp: 2, global: 1000 };

  it("no-op outside public deployments regardless of volume", () => {
    for (let i = 0; i < 100; i++) {
      expect(
        guardExpensive(
          req(),
          "r",
          { perIp: 1, global: 1 },
          { ages: {} },
          { NODE_ENV: "development" },
        ),
      ).toBeNull();
    }
  });

  it("returns a 429 with the route's error envelope once the limit trips", async () => {
    const r = req({ "cf-connecting-ip": "1.2.3.4" });
    expect(
      guardExpensive(r, "wallet-stats", LIM, { stats: {} }, env),
    ).toBeNull();
    expect(
      guardExpensive(r, "wallet-stats", LIM, { stats: {} }, env),
    ).toBeNull();
    const blocked = guardExpensive(r, "wallet-stats", LIM, { stats: {} }, env);
    expect(blocked).not.toBeNull();
    expect(blocked!.status).toBe(429);
    const body = (await blocked!.json()) as { stats: object; error: string };
    expect(body.stats).toEqual({});
    expect(body.error).toContain("rate limited");
  });

  it("different IPs do not share a bucket; different routes do not share a bucket", () => {
    const one = { perIp: 1, global: 1000 };
    const a = req({ "cf-connecting-ip": "1.1.1.1" });
    const b = req({ "cf-connecting-ip": "2.2.2.2" });
    expect(guardExpensive(a, "r", one, {}, env)).toBeNull();
    expect(guardExpensive(a, "r", one, {}, env)).not.toBeNull();
    expect(guardExpensive(b, "r", one, {}, env)).toBeNull();
    expect(guardExpensive(a, "r2", one, {}, env)).toBeNull();
  });

  it("the global ceiling holds even when every request forges a fresh IP", () => {
    // The whole point of the second tier: cf-connecting-ip / x-forwarded-for
    // are client-settable whenever the origin port is reachable directly, so a
    // per-IP-only limiter mints a new bucket per request and never fires.
    const limits = { perIp: 100, global: 20 };
    let allowed = 0;
    for (let i = 0; i < 200; i++) {
      const spoofed = req({ "cf-connecting-ip": `10.0.0.${i}` });
      if (guardExpensive(spoofed, "wallet-profile", limits, {}, env) === null) {
        allowed += 1;
      }
    }
    expect(allowed).toBe(20);
  });

  it("charges the global tier even for requests the per-IP tier already rejected", () => {
    const limits = { perIp: 1, global: 3 };
    const a = req({ "cf-connecting-ip": "1.1.1.1" });
    expect(guardExpensive(a, "r", limits, {}, env)).toBeNull(); // global 1
    expect(guardExpensive(a, "r", limits, {}, env)).not.toBeNull(); // global 2
    expect(guardExpensive(a, "r", limits, {}, env)).not.toBeNull(); // global 3
    // A different IP now finds the global budget already spent by the
    // rejected calls — no short-circuit means the ceiling can't be probed for
    // free by an IP that is already over its own quota.
    const b = req({ "cf-connecting-ip": "2.2.2.2" });
    expect(guardExpensive(b, "r", limits, {}, env)).not.toBeNull();
  });

  it("batch cost is charged, so one oversized request exhausts the budget", () => {
    const limits = { perIp: 100, global: 1000, cost: 101 };
    const a = req({ "cf-connecting-ip": "1.1.1.1" });
    expect(guardExpensive(a, "wallet-age", limits, {}, env)).not.toBeNull();
  });

  it("routes sharing a budget name share the ceiling", () => {
    // /api/wallet-stats, /api/wallet/[address] AND /api/selftest/[address]
    // all drive the same getWalletStats fanout, so all three pass the same
    // route name — none of them can be used to walk around the other two's
    // limit.
    const limits = { perIp: 2, global: 1000 };
    const a = req({ "cf-connecting-ip": "1.1.1.1" });
    expect(guardExpensive(a, "wallet-profile", limits, {}, env)).toBeNull();
    expect(guardExpensive(a, "wallet-profile", limits, {}, env)).toBeNull();
    expect(guardExpensive(a, "wallet-profile", limits, {}, env)).not.toBeNull();
  });

  it("M1:429 日志截断超长 subject 并剥掉不可打印字符,不把客户端字符串原样写进运维日志", () => {
    // subject 在匿名时直接来自 cf-connecting-ip / x-forwarded-for(clientIp
    // 只做 trim() 与逗号切分,长度与内容都不设限)。此前 clientIp 只进限流
    // 键、从不进日志;subjectFor 把它接上日志之后,一个精心构造的超长或
    // 含控制字符的头会被原样打进运维日志。
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    // Header 值受 ByteString(Latin1)限制,用可表达为单字节的控制字符
    // (\x07 响铃、\x1b ESC)模拟"内容不设限"的那一半,长度用重复 A 模拟
    // "长度不设限"的那一半。
    const hostile = "A".repeat(200) + "\x07\x1bBAD";
    const r = req({ "x-forwarded-for": hostile });
    // perIp: 0 → 第一次调用就必然 429,触发日志。
    guardExpensive(r, "m1-log-test", { perIp: 0, global: 10 }, {}, env);
    const call = spy.mock.calls.find((c) =>
      String(c[0]).includes("[apiGuard] 429"),
    );
    expect(call).toBeDefined();
    const line = String(call![0]);
    expect(line).not.toContain(hostile);
    expect(line.length).toBeLessThan(300);
    // eslint-disable-next-line no-control-regex -- 正是要断言日志行里没有控制字符
    expect(/[\x00-\x1f]/.test(line)).toBe(false);
    spy.mockRestore();
  });
});

describe("guardExpensive · 主体覆盖(M6)", () => {
  const PUB = { NODE_ENV: "production" } as const;
  beforeEach(() => resetRateLimiter());

  it("不传主体时按 IP 计,行为不变", () => {
    const r = req({ "x-forwarded-for": "1.1.1.1" });
    expect(
      guardExpensive(r, "t", { perIp: 1, global: 10 }, {}, PUB),
    ).toBeNull();
    expect(
      guardExpensive(r, "t", { perIp: 1, global: 10 }, {}, PUB)?.status,
    ).toBe(429);
  });

  it("传主体时 per-IP 层换成主体键与主体上限;不同 IP 同一主体共用一个桶", () => {
    const a = req({ "x-forwarded-for": "1.1.1.1" });
    const b = req({ "x-forwarded-for": "2.2.2.2" });
    const sub = { key: "user:7", limit: 1 };
    expect(
      guardExpensive(a, "t", { perIp: 100, global: 10 }, {}, PUB, sub),
    ).toBeNull();
    expect(
      guardExpensive(b, "t", { perIp: 100, global: 10 }, {}, PUB, sub)?.status,
    ).toBe(429);
  });

  it("主体上限无穷时 per 层放行,但 global 层照样计费", () => {
    const r = req();
    const sub = { key: "admin", limit: Number.POSITIVE_INFINITY };
    expect(
      guardExpensive(r, "t", { perIp: 1, global: 1 }, {}, PUB, sub),
    ).toBeNull();
    expect(
      guardExpensive(r, "t", { perIp: 1, global: 1 }, {}, PUB, sub)?.status,
    ).toBe(429);
  });
});
