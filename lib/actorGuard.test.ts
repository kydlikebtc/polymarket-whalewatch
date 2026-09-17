import { beforeEach, describe, it, expect } from "vitest";
import { openDb } from "./db";
import { issueSession } from "./sessions";
import { grantPlan, upsertUserByTgChat } from "./users";
import { setEntitlements } from "./planEntitlements";
import { subjectFor } from "./actorGuard";
import { guardExpensive, resetRateLimiter } from "./apiGuard";

const NOW = 1_800_000_000;
const PUB = { NODE_ENV: "production", ADMIN_TOKEN: "secret" };
const LIMITS = { perIp: 120, global: 400, cost: 3 };

const reqWith = (headers: Record<string, string>) =>
  new Request("http://localhost/api/x", { headers });

describe("subjectFor · 限流主体(M6)", () => {
  it("匿名 → ip: 键,上限 perIp × anon 倍率(出厂 0.5)向下取整", () => {
    const db = openDb(":memory:");
    const s = subjectFor(
      reqWith({ "x-forwarded-for": "9.9.9.9" }),
      db,
      LIMITS,
      NOW,
      PUB,
    );
    expect(s).toEqual({ key: "ip:9.9.9.9", limit: 60 });
  });

  it("登录用户 → user:<id> 键,上限按其档位倍率;伪造 cookie 落回 ip 桶", () => {
    const db = openDb(":memory:");
    const u = upsertUserByTgChat(db, { chatId: "1" }, NOW);
    const raw = issueSession(db, u.id, NOW);
    expect(
      subjectFor(
        reqWith({ cookie: `ww_session=${raw}` }),
        db,
        LIMITS,
        NOW,
        PUB,
      ),
    ).toEqual({
      key: `user:${u.id}`,
      limit: 120,
    });
    grantPlan(db, { id: u.id, plan: "paid", days: 30 }, NOW);
    expect(
      subjectFor(reqWith({ cookie: `ww_session=${raw}` }), db, LIMITS, NOW, PUB)
        .limit,
    ).toBe(240);
    expect(
      subjectFor(
        reqWith({ cookie: "ww_session=forged", "x-forwarded-for": "3.3.3.3" }),
        db,
        LIMITS,
        NOW,
        PUB,
      ),
    ).toEqual({ key: "ip:3.3.3.3", limit: 60 });
  });

  it("倍率改配置即生效;上限至少为 1", () => {
    const db = openDb(":memory:");
    setEntitlements(db, { anon: { budgetMultiplier: 0.1 } }, NOW);
    expect(
      subjectFor(reqWith({}), db, { perIp: 5, global: 10 }, NOW, PUB).limit,
    ).toBe(1);
  });

  it("F1:plan 列仍是 paid 但 planUntil 已过期 —— 按 free 倍率算上限,不是 paid 的倍率", () => {
    // 到期扫描挂在引擎清理槽里、异常被吞掉;一旦它没跑起来,plan 列会继续
    // 显示 paid,resolveActor 给出的 Actor.plan 也照单全收。subjectFor 必须
    // 自己再核一次 planUntil,fail closed 到 free 的预算倍率(出厂 1 倍),
    // 而不是沿用过期的 paid 倍率(出厂 2 倍)。
    const db = openDb(":memory:");
    const u = upsertUserByTgChat(db, { chatId: "1" }, NOW);
    const past = NOW - 60 * 86_400;
    grantPlan(db, { id: u.id, plan: "paid", days: 1 }, past); // until = past+86400,早于 NOW
    const raw = issueSession(db, u.id, NOW);
    const s = subjectFor(
      reqWith({ cookie: `ww_session=${raw}` }),
      db,
      LIMITS,
      NOW,
      PUB,
    );
    expect(s).toEqual({ key: `user:${u.id}`, limit: 120 }); // free 倍率 1 → 120,不是 paid 倍率 2 → 240
  });

  it("admin → 无穷上限(global 仍兜底)", () => {
    const db = openDb(":memory:");
    const s = subjectFor(
      reqWith({ "x-admin-token": "secret" }),
      db,
      LIMITS,
      NOW,
      PUB,
    );
    expect(s.key).toBe("admin");
    expect(s.limit).toBe(Number.POSITIVE_INFINITY);
  });
});

describe("subjectFor + guardExpensive · 两个真实登录用户各自独立计费(M6 fix-1)", () => {
  beforeEach(() => resetRateLimiter());

  // 头条主张的直接证明:不是从"匿名→ip 桶"和"登录→user 桶"两条分别验证过的
  // 事实里推出来的,而是真的建两个有真实 session 的用户,让 A 把自己的主体
  // 预算刷穿,看 B 是否还能过 —— 同时证明两人仍在共同消耗同一个 global 天花板
  // (含 A 被拒的那一次:guardExpensive 的"两层都无条件计费"对身份维度同样成立)。
  it("A 刷穿自己的主体预算不影响 B;两人的调用仍共同计入 global 层", () => {
    const db = openDb(":memory:");
    const a = upsertUserByTgChat(db, { chatId: "user-a" }, NOW);
    const b = upsertUserByTgChat(db, { chatId: "user-b" }, NOW);
    const rawA = issueSession(db, a.id, NOW);
    const rawB = issueSession(db, b.id, NOW);
    const reqA = reqWith({ cookie: `ww_session=${rawA}` });
    const reqB = reqWith({ cookie: `ww_session=${rawB}` });
    // 两人都是刚登录的 free 档(倍率出厂 1),perIp=2 → 各自主体上限恰好 2,
    // global=4 小到能在两人身上都各打一次 429,数字选得便于手算验证。
    const SMALL_LIMITS = { perIp: 2, global: 4 };
    const subA = subjectFor(reqA, db, SMALL_LIMITS, NOW, PUB);
    const subB = subjectFor(reqB, db, SMALL_LIMITS, NOW, PUB);
    expect(subA).toEqual({ key: `user:${a.id}`, limit: 2 });
    expect(subB).toEqual({ key: `user:${b.id}`, limit: 2 });

    // A 用满自己的 2 份配额;第 3 次被主体层拒 —— global 层此时累计到 3
    // (含这一次被拒的调用:两层都无条件计费,没有短路)。
    expect(guardExpensive(reqA, "t", SMALL_LIMITS, {}, PUB, subA)).toBeNull();
    expect(guardExpensive(reqA, "t", SMALL_LIMITS, {}, PUB, subA)).toBeNull();
    expect(guardExpensive(reqA, "t", SMALL_LIMITS, {}, PUB, subA)?.status).toBe(
      429,
    );

    // B 是独立的桶:A 耗尽自己的主体预算,完全不影响 B 的第一次调用 ——
    // 这正是本轮要补的头条证明。此时 global 层累计到 4,刚好打满(仍放行)。
    expect(guardExpensive(reqB, "t", SMALL_LIMITS, {}, PUB, subB)).toBeNull();

    // B 自己的主体预算还有余量(2 份里只用了 1 份,第 2 次本该放行),但
    // global 层已经被 A(含被拒的那次)与 B 的第一次共同耗尽到 4 —— 第二次
    // 因 global 层被拒,证明两个不同用户真的在共用同一个 global 天花板。
    expect(guardExpensive(reqB, "t", SMALL_LIMITS, {}, PUB, subB)?.status).toBe(
      429,
    );
  });
});
