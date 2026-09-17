import { describe, it, expect } from "vitest";
import { openDb } from "./db";
import { issueSession } from "./sessions";
import { grantPlan, upsertUserByTgChat } from "./users";
import { setEntitlements } from "./planEntitlements";
import { subjectFor } from "./actorGuard";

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
