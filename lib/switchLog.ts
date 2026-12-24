import type { DB } from "./db";

// 开关改动记录（Y2，T2，2026-12-17）。开关总表的「上次改动」读它：哪个开关、从什么改成什么、什么时候、
// 谁改的。只记这张表上线之后的改动，之前的改动没有记录（总表上写「没有记录」）。
//
// key 用开关总表的编号（lib/gateDaily.ts 的 GATES 里的 id），值是给人看的短字符串（「开」「关」
// 「逐笔」「合单」）。写在各开关自己的写入函数里（setOrderEngineConfig、setHedgeTagPush、
// setEntityPublic、Telegram 目标和 Discord 路由的写入），所以不管从哪个接口改都会记下。没有真改动
// （前后一样）不记。行数很少，永久保留（lib/storageLedger.ts 的 PERMANENT_TABLES）。

export interface SwitchChange {
  key: string;
  from: string | null;
  to: string;
  at: number;
  actor: string;
}

/** 写入函数没传操作人时记这个：管理接口只有一种身份（管理令牌）。 */
export const DEFAULT_ACTOR = "管理员";
/** 引擎自己改的（策略退役、自动开关）。 */
export const AUTO_ACTOR = "自动";

export function initializeSwitchLogSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS switch_log (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL, from_value TEXT, to_value TEXT NOT NULL, at INTEGER NOT NULL, actor TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_switch_log_key ON switch_log (key, at);
  `);
}

/** 记一次改动；前后一样什么都不记。返回记没记。 */
export function logSwitch(
  db: DB,
  key: string,
  from: string | null,
  to: string,
  actor: string = DEFAULT_ACTOR,
  at: number = Math.floor(Date.now() / 1000),
): boolean {
  if (from === to) return false;
  db.prepare(
    "INSERT INTO switch_log (key, from_value, to_value, at, actor) VALUES (?, ?, ?, ?, ?)",
  ).run(key, from, to, at, actor);
  return true;
}

/** 每个开关最近的一次改动。 */
export function readLastChanges(db: DB): Record<string, SwitchChange> {
  const rows = db
    .prepare(
      `SELECT key, from_value, to_value, at, actor FROM switch_log s
        WHERE id = (SELECT MAX(id) FROM switch_log WHERE key = s.key)`,
    )
    .all() as {
    key: string;
    from_value: string | null;
    to_value: string;
    at: number;
    actor: string;
  }[];
  const out: Record<string, SwitchChange> = {};
  for (const r of rows) {
    out[r.key] = {
      key: r.key,
      from: r.from_value,
      to: r.to_value,
      at: r.at,
      actor: r.actor,
    };
  }
  return out;
}

/** 某个开关的全部改动，新的在前。 */
export function readSwitchHistory(
  db: DB,
  key: string,
  limit = 50,
): SwitchChange[] {
  return (
    db
      .prepare(
        "SELECT key, from_value, to_value, at, actor FROM switch_log WHERE key = ? ORDER BY id DESC LIMIT ?",
      )
      .all(key, limit) as {
      key: string;
      from_value: string | null;
      to_value: string;
      at: number;
      actor: string;
    }[]
  ).map((r) => ({
    key: r.key,
    from: r.from_value,
    to: r.to_value,
    at: r.at,
    actor: r.actor,
  }));
}

export const onOff = (v: boolean): string => (v ? "开" : "关");
