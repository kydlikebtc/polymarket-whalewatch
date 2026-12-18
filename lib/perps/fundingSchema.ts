import type { DB } from "../db";

/**
 * 永续资金费率提醒（Y7 / T28，lib/perps/funding.ts）的规则表，单独一个文件：db.ts 只引这里。一人一条。不放进
 * watch_rules：回退到之前的代码时，那边的规则解析认不出新类型会让整张规则表读不出来。账户删掉时触发器一起删。
 */
export function initializePerpsFundingSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS perps_funding_rules(user_id INTEGER PRIMARY KEY, pct REAL NOT NULL, instruments TEXT NOT NULL, channels TEXT NOT NULL, active INTEGER NOT NULL, created_at INTEGER NOT NULL, starts_at INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS trg_perps_funding_rules_user_gone AFTER DELETE ON users BEGIN DELETE FROM perps_funding_rules WHERE user_id = OLD.id; END;
  `);
}
