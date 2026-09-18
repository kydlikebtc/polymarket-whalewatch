import { describe, it, expect } from "vitest";
import { openDb, type DB } from "./db";
import {
  createDevUser,
  expirePlans,
  getUser,
  grantPlan,
  isDeliverable,
  listGrants,
  listUsers,
  setPlan,
  setStatus,
  upsertUserByTgChat,
} from "./users";

const NOW = 1_800_000_000;

const hasTable = (db: DB, name: string) =>
  db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?")
    .get(name) !== undefined;

const hasIndex = (db: DB, name: string) =>
  db
    .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name = ?")
    .get(name) !== undefined;

const insertUser = (
  db: DB,
  over: { chatId?: string | null; label?: string | null } = {},
) =>
  db
    .prepare(
      "INSERT INTO users (tg_chat_id, label, created_at) VALUES (?, ?, ?)",
    )
    .run(
      over.chatId === undefined ? "100" : over.chatId,
      over.label ?? null,
      1_800_000_000,
    );

describe("用户体系建表", () => {
  it("三张表齐全", () => {
    const db = openDb(":memory:");
    expect(hasTable(db, "users")).toBe(true);
    expect(hasTable(db, "sessions")).toBe(true);
    expect(hasTable(db, "tg_link_codes")).toBe(true);
  });

  it("sessions 两个索引都建出来了", () => {
    const db = openDb(":memory:");
    expect(hasIndex(db, "idx_sessions_user")).toBe(true);
    expect(hasIndex(db, "idx_sessions_expires")).toBe(true);
  });

  it("users.plan / status 的默认值是 free / active", () => {
    const db = openDb(":memory:");
    insertUser(db);
    const row = db.prepare("SELECT plan, status FROM users").get() as {
      plan: string;
      status: string;
    };
    expect(row.plan).toBe("free");
    expect(row.status).toBe("active");
  });

  it("同一个 tg_chat_id 不能注册两次", () => {
    const db = openDb(":memory:");
    insertUser(db, { chatId: "100" });
    expect(() => insertUser(db, { chatId: "100" })).toThrow();
  });

  // 设计 §3.1:dev 用户由 admin 创建、没有 Telegram,所以 tg_chat_id 必须可空。
  // SQLite 的 UNIQUE 不把 NULL 之间视作相等,于是多个 dev 用户天然共存 ——
  // 这条断言锁住的正是「可空」与「UNIQUE」能同时成立,少了它,后来者很容易
  // 顺手把列改成 NOT NULL 而不知道 dev 用户会因此建不出来。
  it("tg_chat_id 可空,且多个无 Telegram 的 dev 用户能共存", () => {
    const db = openDb(":memory:");
    insertUser(db, { chatId: null, label: "mm-mobile" });
    insertUser(db, { chatId: null, label: "另一个消费者" });
    const n = db.prepare("SELECT COUNT(*) AS n FROM users").get() as {
      n: number;
    };
    expect(n.n).toBe(2);
  });

  it("tg_link_codes.tg_chat_id 非空 —— 签发那一刻归属就已确定", () => {
    const db = openDb(":memory:");
    // 设计 §4.1:不存在「已签发但未认领」的中间态,会话固定攻击因而无处落脚。
    //
    // 匹配 /NOT NULL/ 而不是裸 toThrow():表根本不存在时 prepare 也会抛,
    // 裸断言会把「表被删了」误判成「约束生效」。
    expect(() =>
      db
        .prepare(
          "INSERT INTO tg_link_codes (code, tg_chat_id, created_at) VALUES (?, ?, ?)",
        )
        .run("abc", null, 1_800_000_000),
    ).toThrow(/NOT NULL/);
  });
});

describe("TG 登录即注册", () => {
  it("首次登录建行,plan 为 free", () => {
    const db = openDb(":memory:");
    const u = upsertUserByTgChat(db, { chatId: "100", username: "alice" }, NOW);
    expect(u.plan).toBe("free");
    expect(u.status).toBe("active");
    expect(u.tgChatId).toBe("100");
    expect(u.tgUsername).toBe("alice");
    expect(u.lastLoginAt).toBe(NOW);
  });

  it("再次登录更新 username 与 last_login_at,不建新行", () => {
    const db = openDb(":memory:");
    const first = upsertUserByTgChat(db, { chatId: "100" }, NOW);
    const again = upsertUserByTgChat(
      db,
      { chatId: "100", username: "改了名" },
      NOW + 100,
    );
    expect(again.id).toBe(first.id);
    expect(again.tgUsername).toBe("改了名");
    expect(again.lastLoginAt).toBe(NOW + 100);
    expect(listUsers(db)).toHaveLength(1);
  });

  // T9 提权红线。登录路径是全系统唯一的自助入口,它**永远只能产出 free**:
  // 一旦它能写 plan,任何人只要能登录就能给自己升级。
  it("已是 paid 的用户再次登录不被降级", () => {
    const db = openDb(":memory:");
    const u = upsertUserByTgChat(db, { chatId: "100" }, NOW);
    setPlan(db, u.id, "paid");
    expect(upsertUserByTgChat(db, { chatId: "100" }, NOW + 1).plan).toBe(
      "paid",
    );
  });

  it("已被封禁的用户再次登录不会自动解封", () => {
    const db = openDb(":memory:");
    const u = upsertUserByTgChat(db, { chatId: "100" }, NOW);
    setStatus(db, u.id, "suspended");
    expect(upsertUserByTgChat(db, { chatId: "100" }, NOW + 1).status).toBe(
      "suspended",
    );
  });

  it("dev 用户若绑了 TG,登录也不会把它降成 free", () => {
    const db = openDb(":memory:");
    const dev = createDevUser(db, "mm-mobile", NOW);
    db.prepare("UPDATE users SET tg_chat_id = ? WHERE id = ?").run(
      "555",
      dev.id,
    );
    expect(upsertUserByTgChat(db, { chatId: "555" }, NOW + 1).plan).toBe("dev");
  });
});

describe("dev 用户", () => {
  it("由 admin 创建,plan 为 dev 且没有 Telegram", () => {
    const db = openDb(":memory:");
    const u = createDevUser(db, "mm-mobile", NOW);
    expect(u.plan).toBe("dev");
    expect(u.tgChatId).toBeNull();
    expect(u.label).toBe("mm-mobile");
  });

  it("多个无 Telegram 的 dev 用户能共存", () => {
    const db = openDb(":memory:");
    createDevUser(db, "mm-mobile", NOW);
    createDevUser(db, "另一个消费者", NOW);
    expect(listUsers(db)).toHaveLength(2);
  });
});

describe("plan 与 status 变更", () => {
  it("setPlan / setStatus 改得动,且改的是指定那一行", () => {
    const db = openDb(":memory:");
    const a = upsertUserByTgChat(db, { chatId: "1" }, NOW);
    const b = upsertUserByTgChat(db, { chatId: "2" }, NOW);

    expect(setPlan(db, a.id, "paid")).toBe(true);
    expect(setStatus(db, a.id, "suspended")).toBe(true);

    expect(getUser(db, a.id)?.plan).toBe("paid");
    expect(getUser(db, b.id)?.plan).toBe("free");
    expect(getUser(db, b.id)?.status).toBe("active");
  });

  it("改不存在的用户返回 false", () => {
    const db = openDb(":memory:");
    expect(setPlan(db, 999, "paid")).toBe(false);
    expect(setStatus(db, 999, "suspended")).toBe(false);
  });

  it("库里出现非法 plan 时降级读作 free —— 按最小权限兜底", () => {
    // 手工改库/未来加档回滚都可能留下未知值。未知值必须落到权限最小的一档,
    // 否则一个拼错的字符串就等于免费发货。
    const db = openDb(":memory:");
    const u = upsertUserByTgChat(db, { chatId: "1" }, NOW);
    db.prepare("UPDATE users SET plan = 'pro_typo' WHERE id = ?").run(u.id);
    expect(getUser(db, u.id)?.plan).toBe("free");
    expect(isDeliverable(db, u.id)).toBe(false);
  });
});

describe("isDeliverable 真值表", () => {
  const build = (plan: string, status: string) => {
    const db = openDb(":memory:");
    const u = upsertUserByTgChat(db, { chatId: "1" }, NOW);
    db.prepare("UPDATE users SET plan = ?, status = ? WHERE id = ?").run(
      plan,
      status,
      u.id,
    );
    return { db, id: u.id };
  };

  it.each([
    ["free", "active", false],
    ["paid", "active", true],
    ["dev", "active", true],
    ["free", "suspended", false],
    ["paid", "suspended", false],
    ["dev", "suspended", false],
  ])("plan=%s status=%s → %s", (plan, status, expected) => {
    const { db, id } = build(plan as string, status as string);
    expect(isDeliverable(db, id)).toBe(expected);
  });

  it("不存在的用户不可投递", () => {
    const db = openDb(":memory:");
    expect(isDeliverable(db, 999)).toBe(false);
  });
});

describe("档位到期与授予台账建表(2026-09-17)", () => {
  it("users.plan_until 存在且默认 NULL", () => {
    const db = openDb(":memory:");
    insertUser(db);
    const row = db.prepare("SELECT plan_until FROM users").get() as {
      plan_until: number | null;
    };
    expect(row.plan_until).toBeNull();
  });

  it("plan_grants 表与索引存在", () => {
    const db = openDb(":memory:");
    expect(hasTable(db, "plan_grants")).toBe(true);
    expect(hasIndex(db, "idx_plan_grants_owner")).toBe(true);
  });
});

describe("grantPlan · 授予与续费(M2)", () => {
  it("写 plan 与 plan_until,并留一行 grant 台账", () => {
    const db = openDb(":memory:");
    const u = upsertUserByTgChat(db, { chatId: "1" }, NOW);
    const out = grantPlan(
      db,
      { id: u.id, plan: "paid", days: 30, note: "tx#1" },
      NOW,
    );
    expect(out?.plan).toBe("paid");
    expect(out?.planUntil).toBe(NOW + 30 * 86_400);
    const g = listGrants(db, u.id);
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({
      action: "grant",
      fromPlan: "free",
      toPlan: "paid",
      untilTs: NOW + 30 * 86_400,
      note: "tx#1",
    });
  });

  it("同档未到期续费从原到期时刻叠加,不吞掉剩余天数", () => {
    const db = openDb(":memory:");
    const u = upsertUserByTgChat(db, { chatId: "1" }, NOW);
    grantPlan(db, { id: u.id, plan: "paid", days: 30 }, NOW);
    const out = grantPlan(
      db,
      { id: u.id, plan: "paid", days: 30 },
      NOW + 10 * 86_400,
    );
    expect(out?.planUntil).toBe(NOW + 60 * 86_400);
  });

  it("换档从 now 起算;free 强制不带到期", () => {
    const db = openDb(":memory:");
    const u = upsertUserByTgChat(db, { chatId: "1" }, NOW);
    grantPlan(db, { id: u.id, plan: "paid", days: 30 }, NOW);
    const dev = grantPlan(
      db,
      { id: u.id, plan: "dev", days: 10 },
      NOW + 5 * 86_400,
    );
    expect(dev?.planUntil).toBe(NOW + 15 * 86_400);
    const free = grantPlan(
      db,
      { id: u.id, plan: "free", days: 99 },
      NOW + 6 * 86_400,
    );
    expect(free?.plan).toBe("free");
    expect(free?.planUntil).toBeNull();
  });

  it("days=null 表示不到期;未知 id 返 null 且不写台账", () => {
    const db = openDb(":memory:");
    const u = upsertUserByTgChat(db, { chatId: "1" }, NOW);
    expect(
      grantPlan(db, { id: u.id, plan: "dev", days: null }, NOW)?.planUntil,
    ).toBeNull();
    expect(grantPlan(db, { id: 999, plan: "paid", days: 30 }, NOW)).toBeNull();
    expect(listGrants(db, 999)).toHaveLength(0);
  });

  it("setPlan 仍可用,等价于不带到期的授予,且也留台账", () => {
    const db = openDb(":memory:");
    const u = upsertUserByTgChat(db, { chatId: "1" }, NOW);
    expect(setPlan(db, u.id, "paid")).toBe(true);
    expect(getUser(db, u.id)?.planUntil).toBeNull();
    expect(listGrants(db, u.id)).toHaveLength(1);
    expect(setPlan(db, 999, "paid")).toBe(false);
  });

  // 修复(2026-09-17,fix round 1):旧实现里 setPlan 恒以 days:null 转调
  // grantPlan,对一个「同档且未到期」的用户会把 plan_until 静默清成 NULL ——
  // 即「paid 剩 30 天」被 setPlan(db, id, "paid") 白白续成永不到期,方向是
  // 多发权益,违反 fail-closed。这里锚定真实 Date.now(),不用文件顶部的
  // 固定 NOW:setPlan 内部按 Date.now() 取 nowSec、签名不接受注入时间,
  // 用固定的 NOW 常量会让「是否未到期」这条判断在未来某天翻面。
  it("setPlan 对同档未到期的用户保留 plan_until;换档场景仍照旧清空", () => {
    const db = openDb(":memory:");
    const nowSec = Math.floor(Date.now() / 1000);
    const u = upsertUserByTgChat(db, { chatId: "1" }, nowSec);
    grantPlan(db, { id: u.id, plan: "paid", days: 30 }, nowSec);

    expect(setPlan(db, u.id, "paid")).toBe(true);
    expect(getUser(db, u.id)?.planUntil).toBe(nowSec + 30 * 86_400);

    // 保留规则不能过度生效:换档必须仍然清空到期,否则「保留」会变成
    // 「只要调过 setPlan 就永远带着上一档的到期时刻」这种更隐蔽的错误。
    expect(setPlan(db, u.id, "dev")).toBe(true);
    expect(getUser(db, u.id)?.planUntil).toBeNull();
  });
});

describe("expirePlans · 到期扫描(M3)", () => {
  it("到期行降为 free 并清空到期;写 expire 台账带原到期时刻;二次执行为空", () => {
    const db = openDb(":memory:");
    const a = upsertUserByTgChat(db, { chatId: "1" }, NOW);
    const b = upsertUserByTgChat(db, { chatId: "2" }, NOW);
    const c = createDevUser(db, "mm", NOW);
    grantPlan(db, { id: a.id, plan: "paid", days: 1 }, NOW);
    grantPlan(db, { id: b.id, plan: "paid", days: 30 }, NOW);
    // c 是 dev,不带到期

    const expired = expirePlans(db, NOW + 86_400);
    expect(expired).toEqual([
      { id: a.id, fromPlan: "paid", untilTs: NOW + 86_400 },
    ]);
    expect(getUser(db, a.id)).toMatchObject({ plan: "free", planUntil: null });
    expect(getUser(db, b.id)).toMatchObject({
      plan: "paid",
      planUntil: NOW + 30 * 86_400,
    });
    expect(getUser(db, c.id)).toMatchObject({ plan: "dev", planUntil: null });

    const ga = listGrants(db, a.id);
    expect(ga[0]).toMatchObject({
      action: "expire",
      fromPlan: "paid",
      toPlan: "free",
      untilTs: NOW + 86_400,
      note: null,
    });

    expect(expirePlans(db, NOW + 86_400)).toEqual([]);
  });
});

describe("isDeliverable · 到期双保险(M4)", () => {
  it("到期但扫描未跑的 paid 不投递;不到期的 paid/dev 投递", () => {
    const db = openDb(":memory:");
    const a = upsertUserByTgChat(db, { chatId: "1" }, NOW);
    grantPlan(db, { id: a.id, plan: "paid", days: 1 }, NOW);
    expect(isDeliverable(db, a.id, NOW + 100)).toBe(true);
    expect(isDeliverable(db, a.id, NOW + 86_400)).toBe(false);
    const d = createDevUser(db, "mm", NOW);
    expect(isDeliverable(db, d.id, NOW + 10 * 365 * 86_400)).toBe(true);
  });

  it("登录路径不碰 plan_until(提权红线回归,M10)", () => {
    const db = openDb(":memory:");
    const a = upsertUserByTgChat(db, { chatId: "1" }, NOW);
    grantPlan(db, { id: a.id, plan: "paid", days: 30 }, NOW);
    const again = upsertUserByTgChat(
      db,
      { chatId: "1", username: "x" },
      NOW + 1,
    );
    expect(again).toMatchObject({ plan: "paid", planUntil: NOW + 30 * 86_400 });
  });
});
