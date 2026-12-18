import type { DB } from "../db";

/**
 * 永续大户动作的个人规则和关口 P2 的误报核对（Y8 / T30，lib/perps/whaleAlerts.ts、lib/perps/falseCheck.ts）的表，
 * 单独一个文件：db.ts 只引这里。
 * - perps_whale_rules：一人一条。不放进 watch_rules：回退到之前的代码时，那边的规则解析认不出新类型会让整张规则
 *   表读不出来。账户删掉时触发器一起删。
 * - perps_false_checks：抽中的平仓事件，一个事件一行（主键和 perps_events 一样），10 分钟后重读账户的结果。
 *   留 30 天（lib/perps/store.ts 的 prunePerps）。
 */
export function initializePerpsWhaleSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS perps_whale_rules(user_id INTEGER PRIMARY KEY, min_usd REAL NOT NULL, instruments TEXT NOT NULL, sides TEXT NOT NULL, types TEXT NOT NULL, channels TEXT NOT NULL, active INTEGER NOT NULL, created_at INTEGER NOT NULL, starts_at INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS trg_perps_whale_rules_user_gone AFTER DELETE ON users BEGIN DELETE FROM perps_whale_rules WHERE user_id = OLD.id; END;
    CREATE TABLE IF NOT EXISTS perps_false_checks(round INTEGER NOT NULL, symbol TEXT NOT NULL, account TEXT NOT NULL, instrument_id INTEGER NOT NULL, side TEXT NOT NULL, notional REAL, close_ts INTEGER NOT NULL, sampled_at INTEGER NOT NULL, due_at INTEGER NOT NULL, checked_at INTEGER, outcome TEXT, size_now REAL, PRIMARY KEY (round, symbol, account));
    CREATE INDEX IF NOT EXISTS idx_perps_false_checks_due ON perps_false_checks (checked_at, due_at);
    CREATE INDEX IF NOT EXISTS idx_perps_false_checks_sampled ON perps_false_checks (sampled_at);
  `);
}
