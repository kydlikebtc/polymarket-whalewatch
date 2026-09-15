import type { DB } from "./db";

// 订阅者身份(2026-09-15,docs/plans/2026-09-15-user-system-design.md)。
//
// 三档 plan 的来源与权限:
//
//   free —— TG 登录(**唯一**自助注册路径)。只能通过公开频道收信号。
//   paid —— admin 在 /manage 升级。零延迟私聊。
//   dev  —— admin 在 /manage 创建。投递权限等同 paid,典型用途是持有 API key
//           的程序化消费者(如 mm-mobile 后端),因而通常**没有 Telegram**。
//
// 提权红线:`upsertUserByTgChat` 是登录路径的唯一写入口,它**永远只产出 free,
// 且从不改动既有行的 plan/status**。一旦登录能写 plan,任何人只要能登录就能
// 给自己升级 —— 这是本模块最重要的一条不变量,测试 T9 专门锁它。

export type Plan = "free" | "paid" | "dev";
export type UserStatus = "active" | "suspended";

export interface UserRow {
  id: number;
  /** dev 用户没有 Telegram,故可空(见 lib/db.ts 建表处的注释)。 */
  tgChatId: string | null;
  tgUsername: string | null;
  /** dev 用户的可读名;TG 用户为 null(用 @username 认人)。 */
  label: string | null;
  plan: Plan;
  status: UserStatus;
  createdAt: number;
  lastLoginAt: number | null;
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
}

const SELECT = `SELECT id, tg_chat_id, tg_username, label, plan, status,
                       created_at, last_login_at
                  FROM users`;

/**
 * 未知 plan 一律读作 free。
 *
 * 手工改库、未来加档后回滚,都可能在库里留下这个联合类型之外的值。未知值必须
 * 落到**权限最小**的一档,否则一个拼错的字符串就等于免费发货。
 * (同一纪律见 lib/apiKeys.ts 对 tier 的处理。)
 */
function parsePlan(raw: string): Plan {
  return raw === "paid" || raw === "dev" ? raw : "free";
}

/** 同上:未知 status 读作 suspended —— 不确定时不投递,而不是照发。 */
function parseStatus(raw: string): UserStatus {
  return raw === "active" ? "active" : "suspended";
}

function toUser(r: Row): UserRow {
  return {
    id: r.id,
    tgChatId: r.tg_chat_id,
    tgUsername: r.tg_username,
    label: r.label,
    plan: parsePlan(r.plan),
    status: parseStatus(r.status),
    createdAt: r.created_at,
    lastLoginAt: r.last_login_at,
  };
}

export function getUser(db: DB, id: number): UserRow | null {
  const r = db.prepare(`${SELECT} WHERE id = ?`).get(id) as Row | undefined;
  return r ? toUser(r) : null;
}

export function listUsers(db: DB): UserRow[] {
  return (db.prepare(`${SELECT} ORDER BY id`).all() as Row[]).map(toUser);
}

/**
 * 登录即注册。
 *
 * **只写身份字段(username / last_login_at),绝不碰 plan 与 status** ——
 * 见文件头的提权红线。老用户二次登录既不会被降级,也不会被自动解封。
 */
export function upsertUserByTgChat(
  db: DB,
  tg: { chatId: string; username?: string },
  nowSec: number,
): UserRow {
  const existing = db
    .prepare(`${SELECT} WHERE tg_chat_id = ?`)
    .get(tg.chatId) as Row | undefined;

  if (existing) {
    db.prepare(
      "UPDATE users SET tg_username = ?, last_login_at = ? WHERE id = ?",
    ).run(tg.username ?? existing.tg_username, nowSec, existing.id);
    return getUser(db, existing.id)!;
  }

  const res = db
    .prepare(
      "INSERT INTO users (tg_chat_id, tg_username, plan, status, created_at, last_login_at) VALUES (?, ?, 'free', 'active', ?, ?)",
    )
    .run(tg.chatId, tg.username ?? null, nowSec, nowSec);
  return getUser(db, Number(res.lastInsertRowid))!;
}

/**
 * 创建 dev 用户 —— **仅 admin 可调**,调用方必须已校验
 * `Actor.kind === 'admin'`(本函数不自行鉴权:它是纯数据层)。
 *
 * 无 tg_chat_id:dev 用户存在的意义是持有 API key,不需要能登录网页。
 */
export function createDevUser(db: DB, label: string, nowSec: number): UserRow {
  const res = db
    .prepare(
      "INSERT INTO users (tg_chat_id, label, plan, status, created_at) VALUES (NULL, ?, 'dev', 'active', ?)",
    )
    .run(label, nowSec);
  return getUser(db, Number(res.lastInsertRowid))!;
}

/**
 * 按 label 取 dev 用户,没有就建 —— 「发一把 key 给某个消费者」的唯一入口。
 *
 * admin 手工发 key 与存量 key 迁移共用它,于是两条路径不会对「同一个 label
 * 该不该复用同一个账号」给出不同答案。
 */
export function ensureDevUser(db: DB, label: string, nowSec: number): UserRow {
  const existing = db
    .prepare(`${SELECT} WHERE plan = 'dev' AND label = ?`)
    .get(label) as Row | undefined;
  return existing ? toUser(existing) : createDevUser(db, label, nowSec);
}

/** 仅 admin。返回 false = 目标用户不存在。 */
export function setPlan(db: DB, id: number, plan: Plan): boolean {
  return (
    db.prepare("UPDATE users SET plan = ? WHERE id = ?").run(plan, id)
      .changes === 1
  );
}

/** 仅 admin。返回 false = 目标用户不存在。 */
export function setStatus(db: DB, id: number, status: UserStatus): boolean {
  return (
    db.prepare("UPDATE users SET status = ? WHERE id = ?").run(status, id)
      .changes === 1
  );
}

/**
 * 能不能往这个用户的私聊投递。
 *
 * 写成 `plan !== "free"` 而不是 `plan === "paid" || plan === "dev"` 是有意的:
 * **免费是唯一需要被排除的状态**。将来再加付费档(pro 之类)时投递侧无需改动;
 * 反过来写的话每加一档都得翻回这里,而漏改的表现是「付了钱收不到推送」,
 * 还很难归因。
 */
export function isDeliverable(db: DB, id: number): boolean {
  const u = getUser(db, id);
  return u != null && u.status === "active" && u.plan !== "free";
}
