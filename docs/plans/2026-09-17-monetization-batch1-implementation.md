# 付费基础设施 · 批次 1 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在不改变任何现有用户可见行为的前提下，补齐接支付前缺失的四件基础设施：档位到期与授予台账、按档位的权益配置表、按身份的昂贵路由限流、`/api/follow` 按身份的历史深度投影；并把授予与权益编辑接进 `/manage`。

**Architecture:** 设计已批：`docs/plans/2026-09-17-monetization-design.md`。三档 plan 枚举不动，差异全部进 config 表的 `plan_entitlements`；到期用 `users.plan_until` 列 + 引擎清理槽里的 `expirePlans` 扫描写回 `free`，`isDeliverable` 核对到期作双保险；`lib/apiGuard.ts` 保持无 db，主体解析放新文件 `lib/actorGuard.ts`；策略中心投影链在既有 `toPublicFollowStrategies` 之后追加 `applyHistoryDepth`。批次 1 的出厂配置与今天的常量逐项相等（`free.keyLimit = 0`、`paid.keyLimit = 5`、端点 5），所以上线当天没有任何用户会看到变化。

**Tech Stack:** TypeScript · better-sqlite3（唯一存储，零 migration 框架）· vitest（TDD，`openDb(":memory:")`）· zod（路由请求体）· 复用 `lib/cardSettings.ts`（config 表 + 审计 + 夹取的形状）/ `lib/actor.ts`（身份解析）/ `lib/apiGuard.ts`（两级限流）/ `lib/followPublicView.ts`（投影链）。

**Spec:** `docs/plans/2026-09-17-monetization-design.md`（§5 架构决策、§6 数据模型、§7 安全边界、§9 测试策略 M1-M10）。

## Global Constraints

- **TDD**：先写失败测试 → 实现 → 全绿。单文件 `npx vitest run lib/<file>.test.ts`，收尾 `npm test`。
- **两步类型检查都要跑**：`npm run typecheck`（含 `*.test.ts`）与 `npm run build:webpack`（Turbopack 抓不到非法路由导出）。只跑其一会漏（2026-09-15 `218e90a` 的教训）。
- **Node 内置模块用裸名**（`crypto` 而非 `node:crypto`，`next.config.mjs` 约定）。
- **i18n**：`app/` 下所有用户可见文案必须过 `t("中文原文")`，并在 `lib/i18n/dict/<页>.ts` 加英文；`lib/i18n/coverage.test.ts` 会红。`/manage` 是运营页，沿用既有中文直书、不过 `t()`。
- **同步 `/manage`**：授予与权益编辑没有进 `/manage` 就不算完成（`manage-page-sync-rule`）。
- **同步 `docs/api-access.md`**：本批不新增端点，但 `/api/me/keys` 的行为描述要改（§17）并记 §16 变更记录。
- **命名**：新增外键一律 `owner_user_id`，不用裸 `user_id`（2026-09-15 设计 §3.3）。
- **fail-closed**：权益配置坏值回**最小权限**默认；到期扫描失败不影响告警主链路；不确定时不投递。
- **凭据不回显**：本批不新增凭据，但 `plan_grants.note` 可能含付款凭据，**只在 `/manage` 显示，不进任何 self 路由响应**。
- **日志**：到期、授予、限流主体降级都要有一行可诊断日志（含 user id、档位、时刻）。
- 每个 Task 一个 commit，前缀 `feat:` / `docs:`，正文说明为什么。

**worktree 注意**：本 worktree 没有 `node_modules`。先软链到主检出的真实安装（不要提交它，`.gitignore` 已忽略）：

```bash
[ -e node_modules ] || ln -s "/Users/kyd/polymarket 大额和聪明钱监控/node_modules" node_modules
```

测试用 `node node_modules/vitest/vitest.mjs run <file>`；`better-sqlite3` binding 需对齐本机默认 node，否则整批 `ERR_DLOPEN_FAILED`。验证「按身份限流」「投影剥数组」这类行为必须带 `PUBLIC_READONLY=1`，否则本地恒走 admin 分支看到全量。

---

## 文件结构

| 文件                                                                                                                                                                | 责任                                                                                     | 动作 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ---- |
| `lib/db.ts`                                                                                                                                                         | `users.plan_until` 列、`plan_grants` 表                                                  | 改   |
| `lib/users.ts`                                                                                                                                                      | `grantPlan` / `expirePlans` / `listGrants`；`isDeliverable` 加时间；`setPlan` 变兼容包装 | 改   |
| `lib/planEntitlements.ts`                                                                                                                                           | 档位权益配置表：类型、默认、读写、夹取、`entitlementFor`、`viewerTier`、`quotaVerdict`   | 新   |
| `lib/actorGuard.ts`                                                                                                                                                 | 昂贵路由的限流主体解析 `subjectFor`                                                      | 新   |
| `lib/actor.ts`                                                                                                                                                      | `resolveActor` 加可选 `env` 参数（测试需要）                                             | 改   |
| `lib/apiGuard.ts`                                                                                                                                                   | `guardExpensive` 加可选 `subject`                                                        | 改   |
| `lib/followPublicView.ts`                                                                                                                                           | `applyHistoryDepth`                                                                      | 改   |
| `worker/embeddedEngine.ts`                                                                                                                                          | 清理槽调用 `expirePlans`                                                                 | 改   |
| `worker/planExpiry.test.ts`                                                                                                                                         | 源码扫描守卫：到期扫描确实挂在引擎里                                                     | 新   |
| `app/api/follow/route.ts`                                                                                                                                           | 按 viewer 投影、`viewer` 字段、`Vary`                                                    | 改   |
| `app/api/me/keys/route.ts`、`app/api/me/webhooks/route.ts`                                                                                                          | 配额来自权益表                                                                           | 改   |
| `app/api/admin/users/route.ts`                                                                                                                                      | `grant` 与 `entitlements` 动作；GET 带到期与权益                                         | 改   |
| `app/manage/UsersSection.tsx`                                                                                                                                       | 授予表单、到期列、权益编辑                                                               | 改   |
| `app/manage/entitlementsParity.test.ts`                                                                                                                             | 运营页同步守卫                                                                           | 新   |
| `app/follow/page.tsx`                                                                                                                                               | 深度受限时矩阵与仓位明细不渲染、详情里的深度提示                                         | 改   |
| `app/me/page.tsx`、`app/me/MeView.tsx`                                                                                                                              | 到期日；分区判断改读权益                                                                 | 改   |
| `app/api/wallet/[address]/route.ts`、`app/api/selftest/[address]/route.ts`、`app/api/market/[conditionId]/route.ts`、`app/api/market/[conditionId]/replay/route.ts` | 传限流主体                                                                               | 改   |
| `lib/i18n/dict/follow.ts`、`lib/i18n/dict/account.ts`                                                                                                               | 新文案译文                                                                               | 改   |
| `docs/api-access.md`、`CHANGELOG.md`                                                                                                                                | 契约与变更记录                                                                           | 改   |

---

### Task 1: 建表 —— `users.plan_until` 与 `plan_grants`

**Files:**

- Modify: `lib/db.ts`（搜索 `idx_api_keys_owner` 的 `db.exec` 块，在它之后追加）
- Test: `lib/users.test.ts`（文件末尾追加一个 `describe`）

**Interfaces:**

- Produces: 列 `users.plan_until INTEGER`（NULL = 不到期）；表 `plan_grants(id, owner_user_id, action, from_plan, to_plan, until_ts, note, created_at)`；索引 `idx_plan_grants_owner`。

- [ ] **Step 1: 写失败测试**

在 `lib/users.test.ts` 末尾追加：

```ts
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
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/users.test.ts`
Expected: FAIL，`no such column: plan_until` 与 `plan_grants` 表不存在。

- [ ] **Step 3: 写最小实现**

在 `lib/db.ts` 里 `idx_api_keys_owner` 那个 `db.exec` 块之后插入：

```ts
// 档位到期(2026-09-17,docs/plans/2026-09-17-monetization-design.md §5.2)。
//   NULL = 不到期。free 恒为 NULL;paid/dev 由 grantPlan 写入。到期扫描
//   (lib/users.ts expirePlans)挂在引擎清理槽,把到期行写回 free 并记台账。
try {
  db.prepare("ALTER TABLE users ADD COLUMN plan_until INTEGER").run();
} catch {
  // column already present
}
// 授予台账:只 INSERT,没有 UPDATE/DELETE 路径 —— 对账依据不能被改写。
// 外键命名沿用 owner_user_id(2026-09-15 §3.3:x_accounts.user_id 是 X 平台
// 的 uid,裸 user_id 会让读代码的人误判)。
db.exec(`
    CREATE TABLE IF NOT EXISTS plan_grants (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_user_id INTEGER NOT NULL, action TEXT NOT NULL, from_plan TEXT NOT NULL, to_plan TEXT NOT NULL, until_ts INTEGER, note TEXT, created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_plan_grants_owner ON plan_grants(owner_user_id, id);
  `);
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node node_modules/vitest/vitest.mjs run lib/users.test.ts`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add lib/db.ts lib/users.test.ts
git commit -m "feat: 档位到期列与授予台账建表 —— 付费基础设施批次 1 Task 1"
```

---

### Task 2: `lib/users.ts` —— `grantPlan` / `expirePlans` / `listGrants`，`isDeliverable` 加时间，`setPlan` 变包装

**Files:**

- Modify: `lib/users.ts`
- Test: `lib/users.test.ts`

**Interfaces:**

- Consumes: Task 1 的列与表。
- Produces:
  - `UserRow.planUntil: number | null`
  - `grantPlan(db, input: { id: number; plan: Plan; days: number | null; note?: string | null }, nowSec: number): UserRow | null`（null = 用户不存在）
  - `expirePlans(db, nowSec: number): { id: number; fromPlan: Plan; untilTs: number }[]`
  - `listGrants(db, ownerUserId: number, limit?: number): GrantRow[]`
  - `isDeliverable(db, id, nowSec?: number): boolean`
  - `setPlan(db, id, plan): boolean` 保留签名，内部转调 `grantPlan(days: null)`（四个既有测试文件仍在用它）。

- [ ] **Step 1: 写失败测试**

在 `lib/users.test.ts` 末尾追加（注意顶部 import 要加 `grantPlan, expirePlans, listGrants`）：

```ts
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
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/users.test.ts`
Expected: FAIL，`grantPlan is not a function` 等。

- [ ] **Step 3: 写实现**

在 `lib/users.ts`：

1. `UserRow` 加字段，`Row` 加列，`SELECT` 加列：

```ts
export interface UserRow {
  id: number;
  tgChatId: string | null;
  tgUsername: string | null;
  label: string | null;
  plan: Plan;
  status: UserStatus;
  createdAt: number;
  lastLoginAt: number | null;
  /** 到期时刻(秒)。NULL = 不到期。free 恒为 NULL(见 grantPlan)。 */
  planUntil: number | null;
}

interface Row {
  id: number;
  tg_chat_id: string | null;
  tg_username: string | null;
  label: string | null;
  plan: string;
  status: string;
  created_at: number;
  last_login_at: number | null;
  plan_until: number | null;
}

const SELECT = `SELECT id, tg_chat_id, tg_username, label, plan, status,
                       created_at, last_login_at, plan_until
                  FROM users`;
```

`toUser` 加 `planUntil: r.plan_until,`。

2. 把原来的 `setPlan` 整段替换为：

```ts
export type GrantAction = "grant" | "expire";

export interface GrantRow {
  id: number;
  ownerUserId: number;
  action: GrantAction;
  fromPlan: Plan;
  toPlan: Plan;
  untilTs: number | null;
  note: string | null;
  createdAt: number;
}

const INSERT_GRANT = `INSERT INTO plan_grants
  (owner_user_id, action, from_plan, to_plan, until_ts, note, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)`;

/**
 * 授予档位 —— **改 plan 的唯一写入口**(admin 路由、setPlan 包装、将来的
 * 支付回调都走这里),每次写一行 plan_grants。仅 admin 可调,本函数不自行
 * 鉴权(纯数据层,与 createDevUser 同一分工)。
 *
 * 续费**叠加**:同档且未到期时从原到期时刻续算,不吞掉剩余天数。换档从
 * now 起算。free 永不带到期 —— 它是「没有权益」的状态,到期对它没有意义。
 * days = null 表示不到期(dev 用户、手工授予的长期档)。
 */
export function grantPlan(
  db: DB,
  input: { id: number; plan: Plan; days: number | null; note?: string | null },
  nowSec: number,
): UserRow | null {
  const cur = getUser(db, input.id);
  if (!cur) return null;
  const days = input.plan === "free" ? null : input.days;
  let until: number | null = null;
  if (days != null) {
    const d = Math.max(1, Math.floor(days));
    const base =
      cur.plan === input.plan && cur.planUntil != null && cur.planUntil > nowSec
        ? cur.planUntil
        : nowSec;
    until = base + d * 86_400;
  }
  db.transaction(() => {
    db.prepare("UPDATE users SET plan = ?, plan_until = ? WHERE id = ?").run(
      input.plan,
      until,
      input.id,
    );
    db.prepare(INSERT_GRANT).run(
      input.id,
      "grant",
      cur.plan,
      input.plan,
      until,
      input.note ?? null,
      nowSec,
    );
  })();
  console.log(
    `[users] grant: user #${input.id} ${cur.plan} → ${input.plan} until=${until ?? "none"}`,
  );
  return getUser(db, input.id);
}

/**
 * 兼容包装:不带到期的授予。保留是因为四个测试文件与旧调用方仍用这个签名;
 * 新代码请直接用 grantPlan(它能表达到期与备注)。
 */
export function setPlan(db: DB, id: number, plan: Plan): boolean {
  return (
    grantPlan(db, { id, plan, days: null }, Math.floor(Date.now() / 1000)) !=
    null
  );
}

/**
 * 到期扫描:把 plan_until 已过的非 free 行写回 free,每行留一条 expire 台账。
 * 挂在引擎清理槽(worker/embeddedEngine.ts,与 pruneSessions 同处)。幂等:
 * 第二次执行返回空。不吊销 key、不删订阅行 —— 与降级同一语义,复购即恢复。
 */
export function expirePlans(
  db: DB,
  nowSec: number,
): { id: number; fromPlan: Plan; untilTs: number }[] {
  const rows = db
    .prepare(
      "SELECT id, plan, plan_until FROM users WHERE plan != 'free' AND plan_until IS NOT NULL AND plan_until <= ? ORDER BY id",
    )
    .all(nowSec) as { id: number; plan: string; plan_until: number }[];
  if (rows.length === 0) return [];
  db.transaction(() => {
    for (const r of rows) {
      db.prepare(
        "UPDATE users SET plan = 'free', plan_until = NULL WHERE id = ?",
      ).run(r.id);
      db.prepare(INSERT_GRANT).run(
        r.id,
        "expire",
        parsePlan(r.plan),
        "free",
        r.plan_until,
        null,
        nowSec,
      );
    }
  })();
  return rows.map((r) => ({
    id: r.id,
    fromPlan: parsePlan(r.plan),
    untilTs: r.plan_until,
  }));
}

/** 最近的授予/到期记录,新的在前。/manage 用;self 路由不得返回它(note 可能含付款凭据)。 */
export function listGrants(
  db: DB,
  ownerUserId: number,
  limit = 20,
): GrantRow[] {
  const rows = db
    .prepare(
      "SELECT id, owner_user_id, action, from_plan, to_plan, until_ts, note, created_at FROM plan_grants WHERE owner_user_id = ? ORDER BY id DESC LIMIT ?",
    )
    .all(ownerUserId, limit) as {
    id: number;
    owner_user_id: number;
    action: string;
    from_plan: string;
    to_plan: string;
    until_ts: number | null;
    note: string | null;
    created_at: number;
  }[];
  return rows.map((r) => ({
    id: r.id,
    ownerUserId: r.owner_user_id,
    action: r.action === "expire" ? "expire" : "grant",
    fromPlan: parsePlan(r.from_plan),
    toPlan: parsePlan(r.to_plan),
    untilTs: r.until_ts,
    note: r.note,
    createdAt: r.created_at,
  }));
}
```

3. `isDeliverable` 改为：

```ts
/**
 * 能不能往这个用户的私聊投递。
 *
 * 写成 `plan !== "free"` 而不是枚举 paid/dev 是有意的:**免费是唯一需要被
 * 排除的状态**,再加付费档时投递侧无需改动。
 *
 * 到期核对是**双保险**:到期扫描(expirePlans)会把 plan 写回 free,但它挂在
 * 引擎清理槽里、异常被吞掉;扫描一旦失败,这里仍不会给到期用户发私聊。
 * 「不确定时不投递」。
 */
export function isDeliverable(
  db: DB,
  id: number,
  nowSec: number = Math.floor(Date.now() / 1000),
): boolean {
  const u = getUser(db, id);
  return (
    u != null &&
    u.status === "active" &&
    u.plan !== "free" &&
    (u.planUntil == null || u.planUntil > nowSec)
  );
}
```

- [ ] **Step 4: 跑测试确认通过，并跑受影响的既有测试**

Run: `node node_modules/vitest/vitest.mjs run lib/users.test.ts lib/tgTargets.test.ts lib/meSubscription.test.ts lib/meWebhooks.test.ts`
Expected: 全部 PASS（`setPlan` 签名未变）。

- [ ] **Step 5: Commit**

```bash
git add lib/users.ts lib/users.test.ts
git commit -m "feat: grantPlan/expirePlans 成为改档位的唯一写入口 —— 续费叠加、到期扫描、isDeliverable 双保险"
```

---

### Task 3: `lib/planEntitlements.ts` —— 档位权益配置表

**Files:**

- Create: `lib/planEntitlements.ts`
- Test: `lib/planEntitlements.test.ts`

**Interfaces:**

- Consumes: `Plan`（`lib/users.ts`）、`Actor`（`lib/apiGuard.ts`）、`DB`。
- Produces:
  - `type ViewerTier = "anon" | Plan`；`VIEWER_TIERS: readonly ViewerTier[]`
  - `interface Entitlement { keyLimit: number; webhookLimit: number; historyDays: number | null; budgetMultiplier: number }`
  - `type PlanEntitlements = Record<ViewerTier, Entitlement>`；`DEFAULT_ENTITLEMENTS`
  - `normalizeEntitlements(raw: unknown): PlanEntitlements`
  - `getEntitlements(db): PlanEntitlements`；`setEntitlements(db, next: unknown, nowSec?): PlanEntitlements`
  - `entitlementFor(db, tier: ViewerTier): Entitlement`（唯一读取入口）
  - `viewerTier(actor: Actor | null): ViewerTier | "admin"`
  - `quotaVerdict(limit, current, copy): QuotaVerdict`

- [ ] **Step 1: 写失败测试**

`lib/planEntitlements.test.ts`：

```ts
import { describe, it, expect } from "vitest";
import { openDb } from "./db";
import {
  DEFAULT_ENTITLEMENTS,
  entitlementFor,
  getEntitlements,
  normalizeEntitlements,
  quotaVerdict,
  setEntitlements,
  viewerTier,
} from "./planEntitlements";

const NOW = 1_800_000_000;

describe("档位权益 · 默认与读写(M5)", () => {
  it("出厂值等于设计 §5.4 的表 —— 与今天的常量逐项相等", () => {
    expect(DEFAULT_ENTITLEMENTS).toEqual({
      anon: {
        keyLimit: 0,
        webhookLimit: 0,
        historyDays: 0,
        budgetMultiplier: 0.5,
      },
      free: {
        keyLimit: 0,
        webhookLimit: 0,
        historyDays: 30,
        budgetMultiplier: 1,
      },
      paid: {
        keyLimit: 5,
        webhookLimit: 5,
        historyDays: null,
        budgetMultiplier: 2,
      },
      dev: {
        keyLimit: 5,
        webhookLimit: 5,
        historyDays: null,
        budgetMultiplier: 2,
      },
    });
    const db = openDb(":memory:");
    expect(getEntitlements(db)).toEqual(DEFAULT_ENTITLEMENTS);
  });

  it("写入后可读回;值未变不重复记审计", () => {
    const db = openDb(":memory:");
    setEntitlements(db, { free: { keyLimit: 1 } }, NOW);
    expect(entitlementFor(db, "free").keyLimit).toBe(1);
    expect(entitlementFor(db, "paid")).toEqual(DEFAULT_ENTITLEMENTS.paid);
    setEntitlements(db, { free: { keyLimit: 1 } }, NOW + 1);
    const n = db
      .prepare(
        "SELECT COUNT(*) AS n FROM config_history WHERE key = 'plan_entitlements'",
      )
      .get() as { n: number };
    expect(n.n).toBe(1);
  });

  it("坏 JSON 回默认;单字段坏值只回退该字段", () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO config (key, value) VALUES ('plan_entitlements', '{oops')",
    ).run();
    expect(getEntitlements(db)).toEqual(DEFAULT_ENTITLEMENTS);
    db.prepare(
      "INSERT OR REPLACE INTO config (key, value) VALUES ('plan_entitlements', ?)",
    ).run(JSON.stringify({ paid: { keyLimit: "many", webhookLimit: 7 } }));
    expect(entitlementFor(db, "paid")).toEqual({
      ...DEFAULT_ENTITLEMENTS.paid,
      webhookLimit: 7,
    });
  });

  it("夹取区间:上限 50/50/3650/10,下限 0/0/0/0.1;historyDays null 能存能读", () => {
    const out = normalizeEntitlements({
      paid: {
        keyLimit: 999,
        webhookLimit: -3,
        historyDays: 99_999,
        budgetMultiplier: 0,
      },
      free: { historyDays: null },
    });
    expect(out.paid).toEqual({
      keyLimit: 50,
      webhookLimit: 0,
      historyDays: 3650,
      budgetMultiplier: 0.1,
    });
    expect(out.free.historyDays).toBeNull();
  });
});

describe("viewerTier / quotaVerdict", () => {
  it("null → anon;admin → admin;用户 → 它的 plan", () => {
    expect(viewerTier(null)).toBe("anon");
    expect(viewerTier({ kind: "admin" })).toBe("admin");
    expect(viewerTier({ kind: "user", userId: 1, plan: "dev" })).toBe("dev");
  });

  it("limit=0 → 403;达到上限 → 409;否则 ok", () => {
    const copy = { none: "no", full: (n: number) => `max ${n}` };
    expect(quotaVerdict(0, 0, copy)).toEqual({
      ok: false,
      status: 403,
      error: "no",
    });
    expect(quotaVerdict(5, 5, copy)).toEqual({
      ok: false,
      status: 409,
      error: "max 5",
    });
    expect(quotaVerdict(5, 4, copy)).toEqual({ ok: true });
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/planEntitlements.test.ts`
Expected: FAIL，模块不存在。

- [ ] **Step 3: 写实现**

`lib/planEntitlements.ts`：

```ts
import type { Actor } from "./apiGuard";
import type { DB } from "./db";
import type { Plan } from "./users";

// 档位权益配置表(2026-09-17,docs/plans/2026-09-17-monetization-design.md §5.4)。
//
// 三档 plan 枚举不动,档位之间的**全部差异**收在这张表里:key 数、端点数、
// 策略中心的仓位历史深度、昂贵路由的预算倍率。走 config 表而不是常量,
// 理由与 cardSettings 相同 —— 调一次配额要重新部署的旋钮等于没有旋钮。
//
// 出厂值与 2026-09-15 落地的常量**逐项相等**(free 不发 key、paid 5 把、
// 端点 5),所以本表上线当天没有任何用户会看到变化。
//
// 与 cardSettings 同一姿态:逐字段校验、夹取区间、坏值回默认、写入记
// config_history。默认值是**最小权限**:anon 与 free 拿不到任何付费权益,
// 配置写坏时倒向「少给」而不是「多给」。

export type ViewerTier = "anon" | Plan;
export const VIEWER_TIERS: readonly ViewerTier[] = [
  "anon",
  "free",
  "paid",
  "dev",
];

export interface Entitlement {
  /** 可同时持有的有效 key 数。0 = 本档不发 key。 */
  keyLimit: number;
  /** webhook 端点数。 */
  webhookLimit: number;
  /** 策略中心仓位历史深度(天)。null = 全量;0 = 数组为空(匿名)。 */
  historyDays: number | null;
  /** 昂贵路由的按身份预算倍率,乘在 perIp 上;global 层不受它影响。 */
  budgetMultiplier: number;
}

export type PlanEntitlements = Record<ViewerTier, Entitlement>;

export const DEFAULT_ENTITLEMENTS: PlanEntitlements = {
  anon: { keyLimit: 0, webhookLimit: 0, historyDays: 0, budgetMultiplier: 0.5 },
  free: { keyLimit: 0, webhookLimit: 0, historyDays: 30, budgetMultiplier: 1 },
  paid: {
    keyLimit: 5,
    webhookLimit: 5,
    historyDays: null,
    budgetMultiplier: 2,
  },
  dev: {
    keyLimit: 5,
    webhookLimit: 5,
    historyDays: null,
    budgetMultiplier: 2,
  },
};

const CONFIG_KEY = "plan_entitlements";

// 夹取区间。运营手抖不该让一个档位拿到无限 key,也不该让预算倍率归零把
// 整条路由锁死。
const BOUNDS = {
  keyLimit: [0, 50],
  webhookLimit: [0, 50],
  historyDays: [0, 3650],
  budgetMultiplier: [0.1, 10],
} as const;

const clampInt = (v: number, [lo, hi]: readonly [number, number]) =>
  Math.max(lo, Math.min(hi, Math.floor(v)));
const clampNum = (v: number, [lo, hi]: readonly [number, number]) =>
  Math.max(lo, Math.min(hi, v));
const isNum = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

function normalizeOne(base: Entitlement, raw: unknown): Entitlement {
  const out = { ...base };
  if (typeof raw !== "object" || raw === null) return out;
  const r = raw as Record<string, unknown>;
  if (isNum(r.keyLimit)) out.keyLimit = clampInt(r.keyLimit, BOUNDS.keyLimit);
  if (isNum(r.webhookLimit)) {
    out.webhookLimit = clampInt(r.webhookLimit, BOUNDS.webhookLimit);
  }
  if (r.historyDays === null) out.historyDays = null;
  else if (isNum(r.historyDays)) {
    out.historyDays = clampInt(r.historyDays, BOUNDS.historyDays);
  }
  if (isNum(r.budgetMultiplier)) {
    out.budgetMultiplier = clampNum(
      r.budgetMultiplier,
      BOUNDS.budgetMultiplier,
    );
  }
  return out;
}

/** 任意输入 → 四档齐全、每个字段都在区间内的一份配置。 */
export function normalizeEntitlements(raw: unknown): PlanEntitlements {
  const r =
    typeof raw === "object" && raw !== null
      ? (raw as Record<string, unknown>)
      : {};
  const out = {} as PlanEntitlements;
  for (const tier of VIEWER_TIERS) {
    out[tier] = normalizeOne(DEFAULT_ENTITLEMENTS[tier], r[tier]);
  }
  return out;
}

export function getEntitlements(db: DB): PlanEntitlements {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(CONFIG_KEY) as { value: string | null } | undefined;
  if (!row?.value) return normalizeEntitlements({});
  try {
    return normalizeEntitlements(JSON.parse(row.value));
  } catch {
    console.warn(
      `[planEntitlements] corrupt JSON for '${CONFIG_KEY}', using defaults`,
    );
    return normalizeEntitlements({});
  }
}

/** 写配置。值未变不记审计(运营页整体提交,不去重会刷出一串假变更)。 */
export function setEntitlements(
  db: DB,
  next: unknown,
  nowSec: number = Math.floor(Date.now() / 1000),
): PlanEntitlements {
  // 合并到现值上再归一:运营页可能只提交改动的那一档。
  const cur = getEntitlements(db);
  const merged = normalizeEntitlements(
    typeof next === "object" && next !== null
      ? mergeTiers(cur, next as Record<string, unknown>)
      : cur,
  );
  const value = JSON.stringify(merged);
  const prev = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(CONFIG_KEY) as { value: string | null } | undefined;
  if (prev?.value !== value) {
    db.prepare(
      "INSERT INTO config_history (key, value, changed_at) VALUES (?, ?, ?)",
    ).run(CONFIG_KEY, value, nowSec);
    console.log(`[planEntitlements] updated: ${value}`);
  }
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    CONFIG_KEY,
    value,
  );
  return merged;
}

/** 逐档浅合并:提交的档只覆盖它带的字段,其余字段保留现值。 */
function mergeTiers(
  cur: PlanEntitlements,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const tier of VIEWER_TIERS) {
    const p = patch[tier];
    out[tier] =
      typeof p === "object" && p !== null
        ? { ...cur[tier], ...(p as Record<string, unknown>) }
        : cur[tier];
  }
  return out;
}

/**
 * **唯一读取入口**。所有按档位分级的地方(自助配额、限流主体、策略中心
 * 投影)都必须过它 —— 与 clampKindsForPlan 同一纪律:分散读取只要漏一处,
 * 整道闸就等于没有。
 */
export function entitlementFor(db: DB, tier: ViewerTier): Entitlement {
  return getEntitlements(db)[tier];
}

/** 把身份解析结果映射成 viewer 档。admin 不是档位,单独返回。 */
export function viewerTier(actor: Actor | null): ViewerTier | "admin" {
  if (!actor) return "anon";
  return actor.kind === "admin" ? "admin" : actor.plan;
}

export type QuotaVerdict =
  { ok: true } | { ok: false; status: 403 | 409; error: string };

/**
 * 自助配额判定:limit=0 是「本档不提供」(403),达到上限是「先删不用的」(409)。
 * 两个 self 路由共用,文案由调用方给 —— key 论把、端点论个,不在这里硬编码。
 */
export function quotaVerdict(
  limit: number,
  current: number,
  copy: { none: string; full: (limit: number) => string },
): QuotaVerdict {
  if (limit <= 0) return { ok: false, status: 403, error: copy.none };
  if (current >= limit) {
    return { ok: false, status: 409, error: copy.full(limit) };
  }
  return { ok: true };
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node node_modules/vitest/vitest.mjs run lib/planEntitlements.test.ts`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add lib/planEntitlements.ts lib/planEntitlements.test.ts
git commit -m "feat: 档位权益配置表 —— 四档 × 四字段进 config 表,出厂值与今天的常量逐项相等"
```

---

### Task 4: 引擎清理槽调用 `expirePlans` + 源码扫描守卫

**Files:**

- Modify: `worker/embeddedEngine.ts`（搜索 `pruneLoginCodes(db, nowSec);`）
- Create: `worker/planExpiry.test.ts`

**Interfaces:**

- Consumes: `expirePlans`（Task 2）。

- [ ] **Step 1: 写失败测试**

`worker/planExpiry.test.ts`（模式照抄 `app/loopRegistry.test.ts`：读引擎源码断言）：

```ts
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// 到期扫描 ↔ 引擎清理槽 的同步守卫。
//
// expirePlans 是纯数据层函数,没人调它就等于没有到期机制 —— 付费用户到期
// 后会永远保持 paid。数据层写好、引擎忘挂,没有任何东西会红(cohort 曾经
// 这样藏了十天)。这里把「确实挂上了」钉死。
const SRC = readFileSync(
  join(process.cwd(), "worker", "embeddedEngine.ts"),
  "utf8",
);

describe("档位到期扫描挂在引擎清理槽里", () => {
  it("embeddedEngine.ts 调用了 expirePlans(db, nowSec)", () => {
    expect(SRC).toMatch(/expirePlans\(db,\s*nowSec\)/);
  });

  it("与 pruneSessions 在同一个 try 块里(不新增循环)", () => {
    const start = SRC.indexOf("pruneSessions(db, nowSec)");
    const end = SRC.indexOf("expirePlans(db, nowSec)");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    // 两次调用之间不该出现新的 catch —— 否则说明被拆去了别的块。
    expect(SRC.slice(start, end)).not.toMatch(/catch\s*\(/);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run worker/planExpiry.test.ts`
Expected: FAIL。

- [ ] **Step 3: 写实现**

`worker/embeddedEngine.ts`：顶部 import 加 `expirePlans`：

```ts
import { expirePlans } from "../lib/users";
```

把清理槽那段改为：

```ts
try {
  const nowSec = Math.floor(Date.now() / 1000);
  pruneSessions(db, nowSec);
  pruneLoginCodes(db, nowSec);
  // 档位到期(2026-09-17):到期行写回 free 并记台账。放在同一清理槽,
  // 不新增循环。每条到期都留一行日志 —— 「付了钱怎么突然收不到」这类
  // 工单,第一手证据就是它。
  for (const e of expirePlans(db, nowSec)) {
    console.log(
      `[engine] plan expired: user #${e.id} ${e.fromPlan} → free (until=${new Date(e.untilTs * 1000).toISOString()})`,
    );
  }
} catch (e) {
  console.error("[engine] user-system prune failed:", e);
}
```

- [ ] **Step 4: 跑测试与类型检查**

Run: `node node_modules/vitest/vitest.mjs run worker/planExpiry.test.ts && npm run typecheck`
Expected: PASS，0 错。

- [ ] **Step 5: Commit**

```bash
git add worker/embeddedEngine.ts worker/planExpiry.test.ts
git commit -m "feat: 档位到期扫描挂进引擎清理槽 —— 每条到期留日志,源码守卫钉住"
```

---

### Task 5: 自助 key 与 webhook 的配额改读权益表

**Files:**

- Modify: `app/api/me/keys/route.ts`（`if (user.plan === "free")` 到 `existing.length >= 5` 那两段）
- Modify: `app/api/me/webhooks/route.ts`（`MAX_ENDPOINTS` 常量与它的两处使用）
- Test: `app/api/me/keys/route.test.ts`（路由级权限闸测试；此前只有 Task 3 对
  `quotaVerdict` 的纯函数单测,没有测试真的穿过
  `requireUserId → getUser → entitlementFor → quotaVerdict` 这条链路）

**Interfaces:**

- Consumes: `entitlementFor`、`quotaVerdict`（Task 3）、`getUser`。
- 行为：出厂配置下与今天逐字节等价（free 403、paid/dev 第 6 把 409、端点第 6 个 409），
  **唯一例外**（2026-09-17 fix round 1 审出）：改动前 webhook 端点上限是不看 plan 的
  一刀切 5 个，出厂 `free.webhookLimit=0` 之后，「曾是 paid、自助领过 realtime key、
  后被降档（key 不吊销）」的用户会从"能注册新端点"变成 403；其已有端点不受影响，
  投递查询不看 plan。已在 `app/api/me/webhooks/route.ts` 行内注释与
  `app/api/me/webhooks/route.test.ts` 钉住，运营可用 `free.webhookLimit` 调回。

- [ ] **Step 1: 改 keys 路由**

import 加：

```ts
import { entitlementFor, quotaVerdict } from "../../../../lib/planEntitlements";
```

把「免费档 403」与「每人上限 5」两段替换为：

```ts
// 配额来自档位权益表(2026-09-17):出厂 free=0(不发)、paid=5、dev=10。
// 改配置立即生效,不用重新部署。真闸在服务端,页面藏按钮只是体验。
const ent = entitlementFor(db, user.plan);
const existing = listApiKeys(db, userId).filter((k) => !k.revokedAt);
const verdict = quotaVerdict(ent.keyLimit, existing.length, {
  none: "本档位不提供 API key，升级后可领取",
  full: (n) => `最多同时持有 ${n} 把有效 key，请先吊销不用的`,
});
if (!verdict.ok) {
  console.log(
    `[/api/me/keys] refused user #${userId} plan=${user.plan} keys=${existing.length} limit=${ent.keyLimit} → ${verdict.status}`,
  );
  return Response.json({ error: verdict.error }, { status: verdict.status });
}
```

「到这里 plan 必为 paid / dev —— 两者都是 realtime」那行注释改为「到这里 keyLimit > 0。出厂配置下只有 paid / dev 满足，两者都是 realtime；批次 2 放开 free 的 delayed key 时在此按档位选 tier」。

- [ ] **Step 2: 改 webhooks 路由**

删除 `const MAX_ENDPOINTS = 5;` 与它上面那行注释。import 加：

```ts
import { getUser } from "../../../../lib/users";
import { entitlementFor, quotaVerdict } from "../../../../lib/planEntitlements";
```

把 `if (listMyWebhooks(db, userId).length >= MAX_ENDPOINTS) {...}` 替换为：

```ts
const user = getUser(db, userId);
if (!user) return Response.json({ error: "用户不存在" }, { status: 404 });
// 端点上限来自档位权益表(2026-09-17),与 key 上限同一张表。
const verdict = quotaVerdict(
  entitlementFor(db, user.plan).webhookLimit,
  listMyWebhooks(db, userId).length,
  {
    none: "本档位不提供 webhook 端点，升级后可登记",
    full: (n) => `最多 ${n} 个端点，请先删除不用的`,
  },
);
if (!verdict.ok) {
  return Response.json({ error: verdict.error }, { status: verdict.status });
}
```

- [ ] **Step 3: 路由测试 + 类型检查 + 真机核对**

Run: `node node_modules/vitest/vitest.mjs run app/api/me/keys/route.test.ts`
Expected: 5 条全绿，尤其是最后一条——`setEntitlements(db, { free: { keyLimit: 1 } })`
之后，**同一个**在第一条里被拒的 free 用户不重启、不重新登录就能通过。这条测试
先跑必须红（对着改动前的路由，配置表放开了也还是 403），改完路由后才能绿；
前四条对着改动前的路由原样跑就是绿的，是既有行为的回归钉子，不是新增能力。

Run: `npm run typecheck`
Expected: 0 错。

真机（需要一个已登录的 free 用户与一个 paid 用户的 cookie；起 dev 用 `npm run dev:webpack -- -p 3457`，`.env.local` 里 `DASH_DB` 指向隔离库）：

```bash
curl -s -X POST http://localhost:3457/api/me/keys -H "cookie: ww_session=<free>" -H "content-type: application/json" -d '{"label":"x"}'
```

Expected: `403` 且 error 为「本档位不提供 API key，升级后可领取」。paid 用户第 6 次 POST 返 `409`。真机验证的是端到端接线（真实会话 cookie → 路由 → config 表全部是同一份真实部署，不是测试种的临时库）；上面的路由测试才是第一手证据，真机是复核，不是唯一证据。

- [ ] **Step 4: Commit**

```bash
git add app/api/me/keys/route.ts app/api/me/webhooks/route.ts
git commit -m "feat: 自助 key/webhook 配额改读档位权益表 —— 出厂值与旧常量逐字节等价"
```

---

### Task 6: 按身份限流 —— `guardExpensive` 加主体，新增 `lib/actorGuard.ts`，接入四条昂贵路由

**Files:**

- Modify: `lib/apiGuard.ts`（`guardExpensive` 签名与 per-IP 层）
- Modify: `lib/actor.ts`（`resolveActor` 加 `env` 参数）
- Create: `lib/actorGuard.ts`
- Test: `lib/apiGuard.test.ts`（追加）、`lib/actorGuard.test.ts`（新）
- Modify: `app/api/wallet/[address]/route.ts`、`app/api/selftest/[address]/route.ts`、`app/api/market/[conditionId]/route.ts`、`app/api/market/[conditionId]/replay/route.ts`

**Interfaces:**

- Produces:
  - `interface RateSubject { key: string; limit: number }`（`lib/apiGuard.ts`）
  - `guardExpensive(req, route, limits, bodyShape, env?, subject?: RateSubject)`：给了 `subject` 就用 `${route}:${subject.key}` 与 `subject.limit` 替换 per-IP 层；不给则行为不变。
  - `resolveActor(req, db, nowSec?, env?: EnvLike)`
  - `subjectFor(req, db, limits: ExpensiveLimits, nowSec?, env?): RateSubject`

- [ ] **Step 1: 写失败测试**

`lib/apiGuard.test.ts` 末尾追加：

```ts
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
```

`lib/actorGuard.test.ts`：

```ts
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
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/apiGuard.test.ts lib/actorGuard.test.ts`
Expected: FAIL。

- [ ] **Step 3: 写实现**

`lib/apiGuard.ts`：在 `ExpensiveLimits` 之后加类型，并改 `guardExpensive`：

```ts
/**
 * 限流主体(2026-09-17):默认按客户端 IP,但登录用户应按 user id 计 ——
 * 一是 NAT 后的多个免费用户不再挤同一个桶,二是付费档可以拿更高的倍率。
 * 解析主体要查 sessions 表,放在 lib/actorGuard.ts(本模块刻意无 db 依赖)。
 */
export interface RateSubject {
  key: string;
  /** 该主体每分钟的预算。Infinity = 主体层放行,global 层仍计费。 */
  limit: number;
}

export function guardExpensive(
  req: Request,
  route: string,
  limits: ExpensiveLimits,
  bodyShape: Record<string, unknown>,
  env: EnvLike = process.env,
  subject?: RateSubject,
): Response | null {
  if (!isPublicDeployment(env)) return null;
  const cost = Math.max(1, Math.floor(limits.cost ?? 1));
  const nowMs = Date.now();
  const subjectKey = subject ? subject.key : clientIp(req);
  const subjectLimit = subject ? subject.limit : limits.perIp;
  // Charge BOTH tiers on every call (no short-circuit): the global ceiling
  // must see the work even when the per-subject tier already rejected it, or a
  // rotating attacker's spend would be invisible to the tier that stops them.
  const subjectOk = rateLimit(
    `${route}:${subjectKey}`,
    subjectLimit,
    60_000,
    nowMs,
    cost,
  );
  const globalOk = rateLimit(
    `${route}:__all__`,
    limits.global,
    60_000,
    nowMs,
    cost,
  );
  if (subjectOk && globalOk) return null;
  console.log(
    `[apiGuard] 429 route=${route} subject=${subjectKey} subjectOk=${subjectOk} globalOk=${globalOk} cost=${cost}`,
  );
  return Response.json(
    { ...bodyShape, error: "rate limited — retry in a minute" },
    { status: 429 },
  );
}
```

`lib/actor.ts`：`resolveActor` 加 `env`：

```ts
import type { Actor, EnvLike } from "./apiGuard";
// ...
export function resolveActor(
  req: Request,
  db: DB,
  nowSec: number = Math.floor(Date.now() / 1000),
  env: EnvLike = process.env,
): Actor | null {
  const admin = checkWriteAccess(req, env);
  if (admin.ok) return admin.actor;

  const user = verifySession(db, readSessionCookie(req), nowSec);
  if (!user) return null;
  return { kind: "user", userId: user.id, plan: user.plan };
}
```

`lib/actorGuard.ts`：

```ts
import { resolveActor } from "./actor";
import {
  clientIp,
  type EnvLike,
  type ExpensiveLimits,
  type RateSubject,
} from "./apiGuard";
import type { DB } from "./db";
import { entitlementFor } from "./planEntitlements";

// 昂贵路由的限流主体(2026-09-17,设计 §5.5)。
//
// 「用身份换预算,不用身份换字段」的落点:上游重的路由(钱包档案、自测、
// 市场卡、复盘)不拦访问,只按身份给预算 ——
//   匿名      → ip:<ip>,perIp × anon 倍率(出厂 0.5)
//   登录用户  → user:<id>,perIp × 该档倍率(出厂 free 1、paid/dev 2)
//   admin     → 主体层放行;global 层照样计费,那才是真正的天花板
//
// 主体只来自 verifySession 换出的 user id:伪造 cookie 换不出身份,落回 ip 桶。
// 单独成文件是因为 lib/apiGuard.ts 刻意无 db 依赖(见 lib/actor.ts 头注)。

function scaled(perIp: number, multiplier: number): number {
  return Math.max(1, Math.floor(perIp * multiplier));
}

export function subjectFor(
  req: Request,
  db: DB,
  limits: ExpensiveLimits,
  nowSec: number = Math.floor(Date.now() / 1000),
  env: EnvLike = process.env,
): RateSubject {
  const actor = resolveActor(req, db, nowSec, env);
  if (actor?.kind === "admin") {
    return { key: "admin", limit: Number.POSITIVE_INFINITY };
  }
  if (actor?.kind === "user") {
    const m = entitlementFor(db, actor.plan).budgetMultiplier;
    return { key: `user:${actor.userId}`, limit: scaled(limits.perIp, m) };
  }
  const m = entitlementFor(db, "anon").budgetMultiplier;
  return { key: `ip:${clientIp(req)}`, limit: scaled(limits.perIp, m) };
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node node_modules/vitest/vitest.mjs run lib/apiGuard.test.ts lib/actorGuard.test.ts lib/actor.test.ts`
Expected: PASS（`lib/actor.test.ts` 若存在，签名是纯增量，不应变红）。

- [ ] **Step 5: 接入四条路由**

每条路由 import `subjectFor`（相对路径按该文件既有 import 的深度写）：

`app/api/wallet/[address]/route.ts`（db 已在 guard 之前打开）：

```ts
const WALLET_LIMITS = { perIp: 120, global: 400, cost: 3 };
const limited = guardExpensive(
  req,
  "wallet-profile",
  WALLET_LIMITS,
  { error: "rate limited" },
  undefined,
  subjectFor(req, db, WALLET_LIMITS),
);
```

`app/api/selftest/[address]/route.ts`（同上，db 已打开；与钱包档案**同一个桶** `wallet-profile`，主体键也因此相同）：

```ts
const PROFILE_LIMITS = { perIp: 120, global: 400, cost: 3 };
const limited = guardExpensive(
  req,
  "wallet-profile",
  PROFILE_LIMITS,
  { error: "rate limited" },
  undefined,
  subjectFor(req, db, PROFILE_LIMITS),
);
```

`app/api/market/[conditionId]/route.ts`（db 原本在 guard 之后打开，要挪到前面并进 `try/finally`）：

```ts
const db = openDb(process.env.DASH_DB ?? "data.sqlite");
try {
  const limited = guardExpensive(
    req,
    "market-card",
    LIMITS,
    { error: "rate limited" },
    undefined,
    subjectFor(req, db, LIMITS),
  );
  if (limited) return limited;
  const nowSec = Math.floor(Date.now() / 1000);
  // ……原 try 块内容不动……
} finally {
  db.close();
}
```

`app/api/market/[conditionId]/replay/route.ts`（同样把 `openDb` 提到 guard 之前；原代码是 `guard → try { const db = openDb(...); try {...} finally {close} }`，改成 `const db = openDb(...); try { guard; ... } finally { close }`，外层那个 `try` 的错误处理保留在里面）：

```ts
const db = openDb(process.env.DASH_DB ?? "data.sqlite");
try {
  const limited = guardExpensive(
    req,
    "market-replay",
    LIMITS,
    {},
    undefined,
    subjectFor(req, db, LIMITS),
  );
  if (limited) return limited;
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    // ……原内层 try 的内容不动……
  } catch (error) {
    // ……原 catch 不动……
  }
} finally {
  db.close();
}
```

- [ ] **Step 6: 类型检查 + 真机核对**

Run: `npm run typecheck && npm run build:webpack`
Expected: 0 错。

真机（`PUBLIC_READONLY=1 npm run dev:webpack -- -p 3457`）：同一 IP、两个不同登录用户各打 `/api/wallet/0x…` 若干次，看日志里的 `subject=user:<id>` 各自独立；匿名连打到第 21 次（120 × 0.5 ÷ cost 3 = 20 次）看到 `429` 与 `[apiGuard] 429 … subject=ip:…`。

- [ ] **Step 7: Commit**

```bash
git add lib/apiGuard.ts lib/apiGuard.test.ts lib/actor.ts lib/actorGuard.ts lib/actorGuard.test.ts "app/api/wallet/[address]/route.ts" "app/api/selftest/[address]/route.ts" "app/api/market/[conditionId]/route.ts" "app/api/market/[conditionId]/replay/route.ts"
git commit -m "feat: 昂贵路由按身份限流 —— 匿名按 IP 减半、登录按用户、付费翻倍,global 层不动"
```

---

### Task 7: `/api/follow` 按 viewer 投影 —— 历史深度

**Files:**

- Modify: `lib/followPublicView.ts`（末尾追加 `applyHistoryDepth`）
- Modify: `app/api/follow/route.ts`（投影段与 `Vary`）
- Test: `lib/followPublicView.test.ts`（追加）

**Interfaces:**

- Produces:
  - `applyHistoryDepth<T extends { open: unknown[]; settled: { exit_ts: number | null }[] }>(strategies: T[], historyDays: number | null, nowSec: number): T[]`
  - `/api/follow` 响应新增 `viewer: { tier: "anon" | "free" | "paid" | "dev" | "admin"; historyDays: number | null; depthLimited: boolean }`；`display` 与 `admin` 语义不变。

- [ ] **Step 1: 写失败测试**

`lib/followPublicView.test.ts` 末尾追加（顶部 import 加 `applyHistoryDepth`）：

```ts
describe("applyHistoryDepth · 历史深度投影(M7)", () => {
  const NOW = 1_800_000_000;
  const DAY = 86_400;
  const fx = () => [
    {
      id: 1,
      name: "巨鲸跟单",
      open: [{ id: 1, exit_ts: null }],
      settled: [
        { id: 2, exit_ts: NOW - 5 * DAY },
        { id: 3, exit_ts: NOW - 40 * DAY },
        { id: 4, exit_ts: null },
      ],
    },
  ];

  it("null = 不动(付费全量)", () => {
    const input = fx();
    expect(applyHistoryDepth(input, null, NOW)).toBe(input);
  });

  it("0 = 两数组皆空(匿名),入参不动", () => {
    const input = fx();
    const out = applyHistoryDepth(input, 0, NOW);
    expect(out[0].open).toEqual([]);
    expect(out[0].settled).toEqual([]);
    expect(input[0].settled).toHaveLength(3);
  });

  it("N 天只留窗口内的已结算行,open 不动,序列化后没有窗口外的 exit_ts", () => {
    const out = applyHistoryDepth(fx(), 30, NOW);
    expect(out[0].open).toHaveLength(1);
    expect(out[0].settled.map((p) => p.id)).toEqual([2]);
    expect(JSON.stringify(out)).not.toContain(String(NOW - 40 * DAY));
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run lib/followPublicView.test.ts`
Expected: FAIL。

- [ ] **Step 3: 写实现**

`lib/followPublicView.ts` 末尾追加：

```ts
type DepthLike = {
  open: unknown[];
  settled: { exit_ts: number | null }[];
};

/**
 * 历史深度投影(2026-09-17,设计 §5.6):按 viewer 档位裁剪仓位历史。
 *
 *   null → 不动(付费全量,返回同一引用,便于测试断言「真的没碰」)。
 *   0    → open 与 settled 皆空(匿名)。
 *   N    → settled 只留 exit_ts 在最近 N 天内的行;open 是当前状态,不是历史,
 *          保留。
 *
 * 这是**数据层**的裁剪,不是渲染开关:优势矩阵与仓位明细吃的就是这两个数组,
 * 只关渲染对登录用户是安全剧场。卡片与净值曲线读 metrics,不受影响。
 * 与 toPublicFollowStrategies 一样返回新数组新对象,入参不动。
 */
export function applyHistoryDepth<T extends DepthLike>(
  strategies: T[],
  historyDays: number | null,
  nowSec: number,
): T[] {
  if (historyDays === null) return strategies;
  if (historyDays <= 0) {
    return strategies.map((s) => ({ ...s, open: [], settled: [] }));
  }
  const floor = nowSec - historyDays * 86_400;
  return strategies.map((s) => ({
    ...s,
    settled: s.settled.filter((p) => p.exit_ts != null && p.exit_ts >= floor),
  }));
}
```

`app/api/follow/route.ts`：

1. import：删掉 `checkWriteAccess`，加：

```ts
import { resolveActor } from "../../../lib/actor";
import {
  applyHistoryDepth,
  toPublicFollowStrategies,
} from "../../../lib/followPublicView";
import { entitlementFor, viewerTier } from "../../../lib/planEntitlements";
```

2. `const headers = { Vary: "x-admin-token" };` 改为 `const headers = { Vary: "x-admin-token, cookie" };`，并在它上方注释里补一句：「2026-09-17 起响应还随会话 cookie 变（历史深度按档位裁剪），中间缓存不得跨身份复用」。

3. 投影段替换为：

```ts
// 对外投影(2026-09-14 展示面可配置 + 2026-09-17 历史深度):
//   admin(管理令牌)→ 全量,与从前一致;
//   其余 → 先按白名单过滤档位、剥参数阈值,再按 viewer 档位裁剪仓位
//          历史(匿名 0 天、免费 30 天、付费全量,出厂值见
//          lib/planEntitlements)。
// resolveActor 在非公开部署恒回 admin —— 本地开发看到的一直是全量。
const nowSec = Math.floor(Date.now() / 1000);
const settings = getFollowDisplaySettings(db);
const tier = viewerTier(resolveActor(req, db, nowSec));
const admin = tier === "admin";
const historyDays = admin ? null : entitlementFor(db, tier).historyDays;
const payload = admin
  ? out
  : applyHistoryDepth(
      toPublicFollowStrategies(out, settings),
      historyDays,
      nowSec,
    );
return Response.json(
  {
    strategies: payload,
    display: displayFlags(settings),
    // 服务端给的事实,不是前端的猜测:true ⟺ strategies 是未经投影的
    // 全量(全档 + 完整 params)。管理预览的门只认它。
    admin,
    // 这一屏是按谁的档位投影的。depthLimited=true 时页面不渲染优势矩阵
    // 与仓位明细(半份数据算出的统计是错的),改给升级提示。
    viewer: { tier, historyDays, depthLimited: historyDays !== null },
  },
  { headers },
);
```

- [ ] **Step 4: 跑测试 + 类型检查**

Run: `node node_modules/vitest/vitest.mjs run lib/followPublicView.test.ts && npm run typecheck`
Expected: PASS，0 错。

- [ ] **Step 5: 真机核对（必须 `PUBLIC_READONLY=1`）**

```bash
curl -s http://localhost:3457/api/follow | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(j.viewer, j.strategies.map(x=>[x.name,x.open.length,x.settled.length]).slice(0,3))})'
```

Expected：匿名 `viewer.tier=anon`、`historyDays=0`，所有档 `open`/`settled` 长度 0。带 free 用户 cookie：`historyDays=30`，settled 只有 30 天内的行。带 `x-admin-token`：`admin=true`、`viewer.tier=admin`、全量。响应头含 `Vary: x-admin-token, cookie`。

- [ ] **Step 6: Commit**

```bash
git add lib/followPublicView.ts lib/followPublicView.test.ts app/api/follow/route.ts
git commit -m "feat: /api/follow 按 viewer 档位裁剪仓位历史 —— 匿名 0 天、免费 30 天、付费全量,响应带 viewer"
```

---

### Task 8: `/follow` 页面 —— 深度受限时矩阵与仓位明细不渲染，详情里给深度提示

**Files:**

- Modify: `app/follow/page.tsx`（响应类型、`effCenterTab` 渲染分支、`StrategyDetailDialog` 正文开头）
- Modify: `lib/i18n/dict/follow.ts`

**Interfaces:**

- Consumes: Task 7 的 `viewer` 字段（旧响应没有它时按 `depthLimited: false` 兜底 —— 数据已由服务端裁过，前端兜底只影响提示文案，不影响权限）。

- [ ] **Step 1: 响应类型加 `viewer`**

在 page.tsx 里声明 `/api/follow` 响应类型的地方（搜索 `admin?: boolean;`），紧随其后加：

```ts
  /** 2026-09-17:这一屏按谁的档位投影。旧响应无此字段 → 视为不受限(数据已由服务端裁过)。 */
  viewer?: {
    tier: "anon" | "free" | "paid" | "dev" | "admin";
    historyDays: number | null;
    depthLimited: boolean;
  };
```

- [ ] **Step 2: 加提示组件**

在 `EdgeMatrixBody` 定义之前加：

```tsx
/**
 * 深度受限提示(2026-09-17)。优势矩阵与仓位明细吃的是完整仓位历史,匿名与
 * 免费档拿到的是裁剪后的数组(服务端 applyHistoryDepth),在半份数据上算出
 * 的统计是错的 —— 所以整块不渲染,给出下一步。文案区分「先登录」与「升级」。
 */
function DepthLimitedNote({
  historyDays,
  signedIn,
}: {
  historyDays: number | null;
  signedIn: boolean;
}) {
  const { t } = useLang();
  return (
    <div className="ds-callout">
      <p>{t("该视图需要完整的仓位历史。")}</p>
      <p className="ds-hint">
        {signedIn
          ? t(
              "当前档位只包含最近 {n} 天的已结算仓位，升级后可查看全量并解锁优势矩阵与仓位明细。",
              { n: historyDays ?? 0 },
            )
          : t(
              "登录后可查看最近 30 天的仓位；付费档解锁全量历史、优势矩阵与仓位明细。",
            )}
      </p>
      <a className="ds-btn ds-btn--sm" href={signedIn ? "/me" : "/login"}>
        {signedIn ? t("查看我的档位") : t("去登录")}
      </a>
    </div>
  );
}
```

- [ ] **Step 3: 在渲染分支里接上**

在 `const gate: PreviewGate = ...` 附近加：

```ts
const viewer = data?.viewer;
const depthLimited = viewer?.depthLimited === true && gate !== "granted";
```

把三分支改为：

```tsx
                  ) : effCenterTab === "matrix" ? (
                    depthLimited ? (
                      <DepthLimitedNote historyDays={viewer?.historyDays ?? 0} signedIn={signedIn} />
                    ) : (
                      <EdgeMatrixBody shown={shown} />
                    )
                  ) : depthLimited ? (
                    <DepthLimitedNote historyDays={viewer?.historyDays ?? 0} signedIn={signedIn} />
                  ) : (
                    <PositionsTabBody />
                  )}
```

`signedIn` 在页面顶层组件里用 `const { signedIn } = useSession();` 取（若该组件尚未调用 `useSession`，在组件开头加这一行）。

- [ ] **Step 4: 详情弹窗里的深度提示**

`StrategyDetailDialog` 里 `if (!signedIn) { ... }` 之后、`const m = s.metrics;` 之前，给弹窗正文加一行提示（该组件要拿到 `depthLimited` 与 `historyDays`：从调用处传两个 prop `depthLimited: boolean; historyDays: number | null`，两个入口 CardActions 与 StrategyListRow 都要传）。在正文最上方渲染：

```tsx
{
  depthLimited ? (
    <p className="ds-hint">
      {t("仅显示最近 {n} 天的已结算仓位；升级后可查看全量历史。", {
        n: historyDays ?? 0,
      })}
    </p>
  ) : null;
}
```

- [ ] **Step 5: 词典**

`lib/i18n/dict/follow.ts` 加：

```ts
  // -------- 2026-09-17 历史深度受限提示
  "该视图需要完整的仓位历史。": "This view needs the full position history.",
  "当前档位只包含最近 {n} 天的已结算仓位，升级后可查看全量并解锁优势矩阵与仓位明细。":
    "Your tier includes only the last {n} days of settled positions. Upgrade to see the full history and unlock the edge matrix and position list.",
  "登录后可查看最近 30 天的仓位；付费档解锁全量历史、优势矩阵与仓位明细。":
    "Sign in to see the last 30 days of positions; paid tiers unlock the full history, the edge matrix and the position list.",
  "查看我的档位": "View my tier",
  "仅显示最近 {n} 天的已结算仓位；升级后可查看全量历史。":
    "Showing only the last {n} days of settled positions; upgrade for the full history.",
```

（「去登录」已在 `account.ts` 里。）

- [ ] **Step 6: 类型检查 + i18n 覆盖 + 真机**

Run: `npm run typecheck && node node_modules/vitest/vitest.mjs run lib/i18n && npm run build:webpack`
Expected: 0 错，i18n 覆盖测试绿。

真机（`PUBLIC_READONLY=1`）：匿名打开 `/follow`，「矩阵」「仓位明细」两个 tab 显示提示而不是空表；卡片与曲线照常；`?preview=admin` 带令牌时四块全量。中英文各看一遍。

- [ ] **Step 7: Commit**

```bash
git add app/follow/page.tsx lib/i18n/dict/follow.ts
git commit -m "feat(follow): 深度受限时矩阵与仓位明细改为升级提示 —— 不在半份数据上画统计"
```

---

### Task 9: `/manage` —— 授予档位、到期列、权益编辑，加同步守卫

**Files:**

- Modify: `app/api/admin/users/route.ts`
- Modify: `app/manage/UsersSection.tsx`
- Create: `app/manage/entitlementsParity.test.ts`

**Interfaces:**

- `POST /api/admin/users` 新动作：
  - `{ action: "grant", id: number, plan: Plan, days: number | null, note?: string }` → `{ ok: true, user }` / 404
  - `{ action: "entitlements", entitlements: Partial<Record<ViewerTier, Partial<Entitlement>>> }` → `{ ok: true, entitlements }`
  - 原 `plan` 动作**删除**（被 `grant` 取代；运营页是它唯一调用方）。
- `GET /api/admin/users` 的每个用户多 `planUntil` 与 `lastGrant`（`GrantRow | null`），响应多 `entitlements`。

- [ ] **Step 1: 写失败测试（运营页同步守卫）**

`app/manage/entitlementsParity.test.ts`：

```ts
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { VIEWER_TIERS } from "../../lib/planEntitlements";

// 档位权益 ↔ 运营页编辑器 的同步守卫(模式同 kindsParity)。
// 权益表里有四档,运营页少画一档,那一档的配额就永远改不动。
const SRC = readFileSync(
  join(process.cwd(), "app", "manage", "UsersSection.tsx"),
  "utf8",
);

describe("档位权益 ↔ /manage 编辑器", () => {
  it("每一个 viewer 档在运营页上都编辑得到", () => {
    for (const tier of VIEWER_TIERS) {
      expect(SRC, `运营页缺少档位「${tier}」的权益行`).toMatch(
        new RegExp(`tier:\\s*"${tier}"`),
      );
    }
  });

  it("授予动作在运营页可达(旧的 plan 动作已退役)", () => {
    expect(SRC).toContain('action: "grant"');
    expect(SRC).not.toContain('action: "plan"');
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node node_modules/vitest/vitest.mjs run app/manage/entitlementsParity.test.ts`
Expected: FAIL。

- [ ] **Step 3: 改路由**

`app/api/admin/users/route.ts`：import 改为

```ts
import {
  createDevUser,
  grantPlan,
  listGrants,
  listUsers,
  setStatus,
} from "../../../../lib/users";
import {
  getEntitlements,
  setEntitlements,
} from "../../../../lib/planEntitlements";
```

`Body` 里把 `plan` 那个对象替换成两个：

```ts
  z.object({
    action: z.literal("grant"),
    id: z.number().int(),
    plan: z.enum(["free", "paid", "dev"]),
    // null = 不到期。上限 3650 天与权益表的 historyDays 同一区间。
    days: z.number().int().min(1).max(3650).nullable(),
    note: z.string().max(200).optional(),
  }),
  z.object({
    action: z.literal("entitlements"),
    entitlements: z.record(z.string(), z.unknown()),
  }),
```

GET 里 users 映射改为：

```ts
const users = listUsers(db).map((u) => ({
  ...u,
  keyCount: keys.filter((k) => k.ownerUserId === u.id && !k.revokedAt).length,
  // 最近一次授予/到期:运营看「这人上次是怎么变成这档的」。note 可能含
  // 付款凭据,只在这条 admin 路由返回。
  lastGrant: listGrants(db, u.id, 1)[0] ?? null,
}));
return Response.json({
  users,
  freeKinds: getFreePlanKinds(db),
  entitlements: getEntitlements(db),
});
```

POST 里把 `if (body.action === "plan") {...}` 替换为：

```ts
if (body.action === "grant") {
  const user = grantPlan(
    db,
    { id: body.id, plan: body.plan, days: body.days, note: body.note },
    Math.floor(Date.now() / 1000),
  );
  return user
    ? Response.json({ ok: true, user })
    : Response.json({ error: "用户不存在" }, { status: 404 });
}
if (body.action === "entitlements") {
  return Response.json({
    ok: true,
    entitlements: setEntitlements(db, body.entitlements),
  });
}
```

- [ ] **Step 4: 改运营页**

`app/manage/UsersSection.tsx`：

1. import 加：

```ts
import {
  VIEWER_TIERS,
  type Entitlement,
  type PlanEntitlements,
  type ViewerTier,
} from "../../lib/planEntitlements";
```

（`lib/planEntitlements.ts` 只 `import type` 了 db，客户端 bundle 不会拖进 better-sqlite3；若 build 报错，把 `VIEWER_TIERS` 与两个类型挪到零依赖的 `lib/planEntitlementTypes.ts` 再 re-export。）

2. `UserRow` 接口加 `planUntil: number | null;` 与 `lastGrant: { action: "grant" | "expire"; toPlan: Plan; untilTs: number | null; note: string | null; createdAt: number } | null;`；`Payload` 加 `entitlements: PlanEntitlements;`。

3. 加常量与状态：

```ts
/** 授予时长选项。null = 不到期(dev 与手工长期档)。 */
const GRANT_DAYS: { value: number | null; label: string }[] = [
  { value: 30, label: "30 天" },
  { value: 90, label: "90 天" },
  { value: 365, label: "365 天" },
  { value: null, label: "不到期" },
];

const TIER_ROWS: { tier: ViewerTier; label: string }[] = [
  { tier: "anon", label: "匿名" },
  { tier: "free", label: "免费" },
  { tier: "paid", label: "付费" },
  { tier: "dev", label: "开发者 / 商用" },
];

const ENT_FIELDS: {
  key: keyof Entitlement;
  label: string;
  nullable?: boolean;
}[] = [
  { key: "keyLimit", label: "key 上限" },
  { key: "webhookLimit", label: "端点上限" },
  { key: "historyDays", label: "仓位历史(天,空=全量)", nullable: true },
  { key: "budgetMultiplier", label: "预算倍率" },
];
```

组件内加 `const [grant, setGrant] = useState<Record<number, { plan: Plan; days: number | null; note: string }>>({});` 与 `const [ent, setEnt] = useState<PlanEntitlements | null>(null);`，并在 `load` 成功后 `setEnt(j.entitlements)`。

4. 用户列表的「档位」单元格从 `<select>` 改成授予表单（`GrantCell`），并在表头「状态」前加一列「到期」：

```tsx
                      <td>
                        {(() => {
                          const g = grant[u.id] ?? { plan: u.plan, days: 30, note: "" };
                          const set = (patch: Partial<typeof g>) =>
                            setGrant((prev) => ({ ...prev, [u.id]: { ...g, ...patch } }));
                          return (
                            <div className="ds-row ds-row--tight">
                              <select className="ds-input" value={g.plan} disabled={busy}
                                onChange={(e) => set({ plan: e.target.value as Plan })}>
                                <option value="free">免费</option>
                                <option value="paid">付费</option>
                                <option value="dev">开发者</option>
                              </select>
                              <select className="ds-input" value={g.days ?? "none"} disabled={busy || g.plan === "free"}
                                onChange={(e) => set({ days: e.target.value === "none" ? null : Number(e.target.value) })}>
                                {GRANT_DAYS.map((d) => (
                                  <option key={d.label} value={d.value ?? "none"}>{d.label}</option>
                                ))}
                              </select>
                              <input className="ds-input" placeholder="备注/付款凭据" value={g.note} disabled={busy}
                                onChange={(e) => set({ note: e.target.value })} />
                              <button className="ds-btn ds-btn--sm" disabled={busy}
                                onClick={() =>
                                  void post(
                                    { action: "grant", id: u.id, plan: g.plan, days: g.plan === "free" ? null : g.days, note: g.note || undefined },
                                    `#${u.id} 已授予 ${PLAN_TEXT[g.plan]}${g.plan !== "free" && g.days ? `，${g.days} 天` : ""}`,
                                  )
                                }>
                                授予
                              </button>
                            </div>
                          );
                        })()}
                      </td>
                      <td className="ds-hint">
                        {u.plan === "free" ? "—" : u.planUntil ? timeText(u.planUntil) : "不到期"}
                        {u.lastGrant ? (
                          <div>
                            {u.lastGrant.action === "expire" ? "到期降级" : `授予 ${PLAN_TEXT[u.lastGrant.toPlan]}`}
                            {" · "}
                            {timeText(u.lastGrant.createdAt)}
                            {u.lastGrant.note ? ` · ${u.lastGrant.note}` : ""}
                          </div>
                        ) : null}
                      </td>
```

当前档位仍要一眼可见：在「身份」单元格下方加 `<div className="ds-hint">当前：{PLAN_TEXT[u.plan]}</div>`。

5. 在用户列表之后加权益编辑块：

```tsx
{
  /* --- 档位权益 ----------------------------------------------- */
}
<div className="ds-card" style={{ marginTop: "var(--s-4)" }}>
  <div className="ds-card__title">档位权益</div>
  <p className="ds-hint">
    改动立即生效，不用重新部署。出厂值与上线前的常量相同（免费不发 key、付费 5
    把、端点 5）。 仓位历史留空 = 全量；匿名 0 = 不给数组。
  </p>
  {ent ? (
    <table className="ds-table ds-table--compact">
      <thead>
        <tr>
          <th>档位</th>
          {ENT_FIELDS.map((f) => (
            <th key={f.key}>{f.label}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {TIER_ROWS.map((row) => (
          <tr key={row.tier}>
            <td>{row.label}</td>
            {ENT_FIELDS.map((f) => (
              <td key={f.key}>
                <input
                  className="ds-input"
                  type="number"
                  step={f.key === "budgetMultiplier" ? 0.1 : 1}
                  value={ent[row.tier][f.key] ?? ""}
                  disabled={busy}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const v =
                      raw === "" ? (f.nullable ? null : 0) : Number(raw);
                    setEnt({
                      ...ent,
                      [row.tier]: { ...ent[row.tier], [f.key]: v },
                    });
                  }}
                />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  ) : null}
  <button
    className="ds-btn ds-btn--sm"
    disabled={busy || !ent}
    onClick={() =>
      void post({ action: "entitlements", entitlements: ent }, "档位权益已保存")
    }
  >
    保存权益
  </button>
</div>;
```

6. 删除旧的 `PLAN_TEXT[e.target.value as Plan]` 那段 `<select>`（已被授予表单取代）；`PLAN_TEXT` 保留。

- [ ] **Step 5: 跑守卫测试 + 类型检查 + 构建**

Run: `node node_modules/vitest/vitest.mjs run app/manage && npm run typecheck && npm run build:webpack`
Expected: PASS，0 错。

- [ ] **Step 6: 真机核对**

`/manage` → 👤 订阅者：给一个 free 用户「付费 · 30 天 · 备注 tx#1」点授予 → 到期列出现 30 天后的时间与「授予 付费 · tx#1」；再授予一次 30 天 → 到期再推 30 天（叠加）；改成「免费」→ 到期列显示「—」，`plan_grants` 多一行。权益块把 free 的 key 上限改成 1 保存 → 该用户在 `/me` 能领 1 把 key（tier 仍是 realtime，批次 2 再分档）；改回 0。

- [ ] **Step 7: Commit**

```bash
git add app/api/admin/users/route.ts app/manage/UsersSection.tsx app/manage/entitlementsParity.test.ts
git commit -m "feat(manage): 订阅者区块加授予表单、到期列与档位权益编辑 —— grant 取代 plan 动作,守卫钉住四档"
```

---

### Task 10: `/me` —— 显示到期日，分区判断改读权益

**Files:**

- Modify: `app/me/page.tsx`、`app/me/MeView.tsx`
- Modify: `lib/i18n/dict/account.ts`

**Interfaces:**

- `MeView` 新增 props：`planUntil: number | null`、`keyLimit: number`、`webhookLimit: number`。

- [ ] **Step 1: 服务端组件传新字段**

`app/me/page.tsx`：import 加 `import { entitlementFor } from "../../lib/planEntitlements";`，`MePage` 里把 `openDb(DB_PATH)` 提成变量并传新 props：

```tsx
const db = openDb(DB_PATH);
const user = verifySession(db, token, Math.floor(Date.now() / 1000));
if (!user) redirect("/login");
const ent = entitlementFor(db, user.plan);

return (
  <MeView
    identity={user.tgUsername ? `@${user.tgUsername}` : (user.label ?? "—")}
    chatId={user.tgChatId}
    plan={user.plan}
    planUntil={user.planUntil}
    keyLimit={ent.keyLimit}
    webhookLimit={ent.webhookLimit}
    channelUrl={PUBLIC_CHANNEL_URL}
  />
);
```

- [ ] **Step 2: 视图层**

`app/me/MeView.tsx`：props 加三项；`tabs` 的 `plan === "free" ? [] : [...]` 改为按权益：

```ts
const tabs = (
  [
    { value: "signals" as const, label: "信号订阅" },
    ...(keyLimit > 0 ? [{ value: "keys" as const, label: "API key" }] : []),
    ...(webhookLimit > 0
      ? [{ value: "webhooks" as const, label: "Webhook" }]
      : []),
  ] satisfies { value: MeTab; label: string }[]
).map((x) => ({ value: x.value, label: t(x.label) }));
```

页头描述那行 `{t("当前档位：{plan}", { plan: t(PLAN_LABEL[plan]) })}` 之后追加：

```tsx
{
  plan !== "free"
    ? planUntil
      ? ` · ${t("到期：{date}", { date: new Date(planUntil * 1000).toLocaleDateString() })}`
      : ` · ${t("不到期")}`
    : "";
}
```

- [ ] **Step 3: 词典**

`lib/i18n/dict/account.ts` 加：

```ts
  // -------- 2026-09-17 档位到期
  "到期：{date}": "Expires: {date}",
  不到期: "No expiry",
```

- [ ] **Step 4: 类型检查 + i18n + 真机**

Run: `npm run typecheck && node node_modules/vitest/vitest.mjs run lib/i18n`
Expected: 0 错，覆盖测试绿。真机：paid 用户 `/me` 页头显示「到期：<日期>」；免费用户不显示；dev 用户显示「不到期」。

- [ ] **Step 5: Commit**

```bash
git add app/me/page.tsx app/me/MeView.tsx lib/i18n/dict/account.ts
git commit -m "feat(me): 页头显示档位到期日,分区按权益表判断而非硬编码 free"
```

---

### Task 11: 文档同步 + 收尾验证

**Files:**

- Modify: `docs/api-access.md`（§17 `/api/me/keys` 段、§16 变更记录）
- Modify: `CHANGELOG.md`（Batches 顶部加一节）

- [ ] **Step 1: `docs/api-access.md` §17**

把 `### GET|POST|DELETE /api/me/keys` 下的第一段：

> 自助 API key。`tier` 由档位决定（免费 → `delayed`，付费/开发者 → `realtime`），不可自选；每人最多同时持有 5 把有效 key。

改为：

```markdown
自助 API key。能否领取与上限由**档位权益**决定（运营者在 `/manage` 维护；出厂：免费 0 把、
付费 5 把、开发者 10 把），`tier` 不可自选（当前自助签发一律 `realtime`）。本档不提供时返回
`403`，达到上限返回 `409`。

付费与开发者档可以带**到期时刻**：到期后自动降为免费档 —— 私聊投递停止、不能再领新 key，
**已签发的 key 不吊销**（与降级同一语义，续费即恢复）。
```

`### GET|POST|DELETE /api/me/webhooks` 末尾那句「每人最多 5 个端点。」改为「端点上限由档位权益决定（出厂：付费 5、开发者 10）。」

- [ ] **Step 2: §16 变更记录**

在 §16 列表顶部加：

```markdown
- **2026-09-17** 档位到期与权益配置（付费基础设施批次 1）：`paid`/`dev` 可带到期时刻，到期自动降为
  `free`；自助 key / webhook 的上限与「本档是否提供」改由运营者在 `/manage` 维护的档位权益表决定，
  **出厂值与此前的常量逐项相等**，现有订阅方行为不变。`/api/follow`（站内接口，不在本契约内）
  开始按登录身份裁剪仓位历史深度，对 API key 端点无影响。
```

- [ ] **Step 3: CHANGELOG**

`CHANGELOG.md` 的 `## Batches` 下第一节之前加：

```markdown
### 2026-09-17 — Paid-tier plumbing, batch 1: expiry, ledger, entitlements, identity-keyed limits

No user-visible change on the day it ships — the factory entitlements equal the constants they replace.
What changed is that four things the paywall will need now exist (`docs/plans/2026-09-17-monetization-design.md`):

- **Plans can expire.** `users.plan_until` plus an `expirePlans` sweep in the engine's existing prune slot
  writes expired `paid`/`dev` rows back to `free` and logs each one; `isDeliverable` re-checks the timestamp
  so a failed sweep still never pushes to an expired user.
- **Every plan change is a ledger row** (`plan_grants`, insert-only). `grantPlan` is the single write path;
  renewals extend from the current expiry instead of overwriting it.
- **Per-tier entitlements live in config** (`plan_entitlements`: key limit, webhook limit, position-history
  depth, budget multiplier), editable on `/manage` without a redeploy; the self-serve key and webhook routes
  read them instead of hardcoded `5`s.
- **Expensive routes rate-limit by identity.** Anonymous callers are keyed by IP at half the old budget,
  signed-in users by user id, paid tiers at double — the global ceiling is untouched.
- **`/api/follow` projects position history by viewer**: anonymous gets empty position arrays, free the last
  30 days, paid the full history. The edge matrix and position list stop rendering on partial data and show
  an upgrade note instead; cards and the equity curve read `metrics` and are unaffected.
```

- [ ] **Step 4: 全量验证**

```bash
npm run typecheck && npm test && npm run build:webpack
```

Expected: 0 错、全绿、构建通过。记下测试总数写进 commit 正文。

- [ ] **Step 5: 真机回归清单（`PUBLIC_READONLY=1`）**

1. 匿名 `/follow`：卡片与曲线在，矩阵与仓位明细是提示；`curl /api/follow` 数组为空。
2. free 用户：详情弹窗能开、提示「仅显示最近 30 天」；矩阵与仓位明细是提示。
3. `/manage` 授予 paid 30 天 → 该用户 `/api/follow` 全量、`/me` 显示到期日、能领 key；把 `plan_until` 手工改成过去时刻 → 引擎下一轮日志出现 `plan expired`，用户回 free，`plan_grants` 多一行 `expire`。
4. `?preview=admin` 带令牌：四块全量，横幅照旧。
5. `/api/health` 五循环全绿（清理槽异常会被吞，但要确认没有 `user-system prune failed`）。

- [ ] **Step 6: Commit**

```bash
git add docs/api-access.md CHANGELOG.md
git commit -m "docs: 付费基础设施批次 1 —— 契约同步档位到期与权益配额,CHANGELOG 记批次"
```

---

## 自检（写完计划后对照设计 §9）

| 测试                    | 任务                                                           |
| ----------------------- | -------------------------------------------------------------- |
| M1 建表                 | Task 1                                                         |
| M2 grantPlan            | Task 2                                                         |
| M3 expirePlans          | Task 2                                                         |
| M4 isDeliverable 双保险 | Task 2                                                         |
| M5 权益配置             | Task 3                                                         |
| M6 按身份限流           | Task 6                                                         |
| M7 历史深度             | Task 7                                                         |
| M8 自助配额             | Task 3（`quotaVerdict` 纯函数）+ Task 5 `route.test.ts` + 真机 |
| M9 运营页与引擎守卫     | Task 4、Task 9                                                 |
| M10 提权红线回归        | Task 2（登录路径不碰 plan_until；既有 T7/T9 不变红）           |

设计 §7 安全边界逐条对应：`grantPlan` 只在 `requireAdmin` 后调（Task 9）；扫描失败双保险（Task 2）；`free` 强制无到期（Task 2）；权益坏值回最小权限（Task 3）；投影唯一入口与序列化断言（Task 7）；`Vary: cookie`（Task 7）；主体只来自会话（Task 6）；台账只 INSERT（Task 1/2）。
