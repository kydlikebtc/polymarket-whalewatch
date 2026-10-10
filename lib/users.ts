import type { DB } from "./db";
import { syncTelegramIdentity } from "./userIdentities";
import { effectiveTierFor } from "./planEntitlements";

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
    planUntil: r.plan_until,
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
    syncTelegramIdentity(db, existing.id);
    return getUser(db, existing.id)!;
  }

  const res = db
    .prepare(
      "INSERT INTO users (tg_chat_id, tg_username, plan, status, created_at, last_login_at) VALUES (?, ?, 'free', 'active', ?, ?)",
    )
    .run(tg.chatId, tg.username ?? null, nowSec, nowSec);
  syncTelegramIdentity(db, Number(res.lastInsertRowid));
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
 * days = null 表示不到期(dev 用户、手工授予的长期档) —— 这是运营者的
 * 主动选择,与下面 keepUntilIfSamePlan 的「没有到期意图」不是一回事。
 *
 * keepUntilIfSamePlan 仅供 setPlan 这类不携带到期意图的旧调用方使用:同档
 * 且未到期时原样保留 cur.planUntil,不按 days 重新计算(2026-09-17 修复,
 * 详见 setPlan 头注)。其余情况(换档/已过期/首次)它不生效,按 days 走
 * 原语义 —— 该字段不是公开 API 的一部分,新代码不要传它,直接传 days。
 */
export function grantPlan(
  db: DB,
  input: {
    id: number;
    plan: Plan;
    days: number | null;
    note?: string | null;
    keepUntilIfSamePlan?: boolean;
  },
  nowSec: number,
): UserRow | null {
  // Reserve the writer before reading. Otherwise a second connection can confirm
  // payment after this read, then the stale manual calculation would shorten it.
  return db.transaction(() => {
    const cur = getUser(db, input.id);
    if (!cur) return null;
    const days = input.plan === "free" ? null : input.days;
    let until: number | null = null;
    if (
      cur.plan === input.plan &&
      cur.planUntil != null &&
      cur.planUntil > nowSec
    ) {
      const curUntil = cur.planUntil;
      if (input.keepUntilIfSamePlan) {
        until = curUntil;
      } else if (days != null) {
        until = curUntil + Math.max(1, Math.floor(days)) * 86_400;
      }
    } else if (days != null) {
      until = nowSec + Math.max(1, Math.floor(days)) * 86_400;
    }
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
    console.log(
      `[users] grant: user #${input.id} ${cur.plan} → ${input.plan} until=${until ?? "none"}`,
    );
    return getUser(db, input.id);
  }).immediate();
}

/**
 * 兼容包装:三个参数,不表达任何到期意图。保留是因为四个测试文件与旧调用方
 * 仍用这个签名;新代码请直接用 grantPlan(它能表达到期与备注)。
 *
 * 修复(2026-09-17):目标档位与当前档位相同且尚未到期时,保留现有
 * plan_until 不动。三参数调用方**早于「到期」概念存在**,调用它不代表
 * 「运营者主动选择了无到期」——按旧实现,对一个「paid 剩 30 天」的用户
 * 再调一次 setPlan(db, id, "paid") 会把 plan_until 静默清成 NULL,等于
 * 白送一个永不到期的 paid,方向是多发权益,违反本批次的 fail-closed 原则。
 * 其余情况(新用户、换档、已过期、原本就无到期)行为不变:按无到期授予。
 */
export function setPlan(db: DB, id: number, plan: Plan): boolean {
  return (
    grantPlan(
      db,
      { id, plan, days: null, keepUntilIfSamePlan: true },
      Math.floor(Date.now() / 1000),
    ) != null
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
  return db.transaction(() => {
    const rows = db
      .prepare(
        "SELECT id, plan, plan_until FROM users WHERE plan != 'free' AND plan_until IS NOT NULL AND plan_until <= ? ORDER BY id",
      )
      .all(nowSec) as { id: number; plan: string; plan_until: number }[];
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
    return rows.map((r) => ({
      id: r.id,
      fromPlan: parsePlan(r.plan),
      untilTs: r.plan_until,
    }));
  }).immediate();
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
 * 写成 `effectiveTierFor(u, nowSec) !== "free"` 而不是直接判 `u.plan` 是
 * 有意的:**免费是唯一需要被排除的状态**,再加付费档时投递侧无需改动,
 * 这条注释与函数名此前就是这个意思 —— 2026-09-17 最终评审 F1 把它落到
 * 了实处,让 isDeliverable 与其余五个"档位推导点"共享同一条到期判断,
 * 而不是自己再拼一遍等价的时间比较。
 *
 * 到期核对因此是**双保险**:到期扫描(expirePlans)会把 plan 写回 free,但它
 * 挂在引擎清理槽里、异常被吞掉;扫描一旦失败,effectiveTierFor 在这里仍会
 * 把到期用户算作 free,不会给他发私聊。「不确定时不投递」。
 *
 * 行为与改动前逐位等价:`effectiveTierFor(u, nowSec) !== "free"` 展开后就是
 * `u.plan !== "free" && (u.planUntil == null || u.planUntil > nowSec)` ——
 * lib/users.test.ts 的 M4 用例原样保留,钉住这一点没有变。
 */
export function isDeliverable(
  db: DB,
  id: number,
  nowSec: number = Math.floor(Date.now() / 1000),
): boolean {
  const u = getUser(db, id);
  return (
    u != null && u.status === "active" && effectiveTierFor(u, nowSec) !== "free"
  );
}
