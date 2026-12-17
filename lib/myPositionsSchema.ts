import type { DB } from "./db";

/**
 * 我的持仓体检(Y16 / T15,2026-12-17,lib/myPositions.ts)的两张表,单独一个文件:db.ts 只引这里。
 * - user_wallets:用户贴的钱包地址(小写),每人最多 3 个;checked_at 是每小时那一轮上一次读到它的时刻。
 * - position_exit_rules:「聪明钱减仓」提醒,一人一条。不放进 watch_rules:回退到之前的代码时,那边的
 *   规则解析认不出新类型会让整条规则读不出来;放在这里,旧代码根本看不到它,别的规则照常工作。
 * 账户删掉时触发器一起删。
 */
export function initializeMyPositionsSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_wallets(user_id INTEGER NOT NULL, address TEXT NOT NULL, label TEXT, added_at INTEGER NOT NULL, checked_at INTEGER, PRIMARY KEY(user_id, address));
    CREATE TABLE IF NOT EXISTS position_exit_rules(user_id INTEGER PRIMARY KEY, pct REAL NOT NULL, channels TEXT NOT NULL, active INTEGER NOT NULL, created_at INTEGER NOT NULL, starts_at INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS trg_user_wallets_user_gone AFTER DELETE ON users BEGIN DELETE FROM user_wallets WHERE user_id = OLD.id; DELETE FROM position_exit_rules WHERE user_id = OLD.id; END;
  `);
}
