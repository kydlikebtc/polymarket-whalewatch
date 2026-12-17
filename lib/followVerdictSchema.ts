import type { DB } from "./db";

// follow_verdicts 的建表（跟单结论 T9，读写在 lib/followVerdict.ts）。单独一个文件，db.ts 引它不会把
// 结论模块的依赖（钱包跟单、对冲腿、盘口读数）拉进建库的导入链。
/** follow_verdicts 保留多久。 */
export const VERDICT_KEEP_DAYS = 400;

export function initializeFollowVerdictSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS follow_verdicts (id INTEGER PRIMARY KEY AUTOINCREMENT, subject TEXT NOT NULL, version INTEGER NOT NULL, kind TEXT NOT NULL, alert_id INTEGER, root_id INTEGER, condition_id TEXT NOT NULL, asset TEXT NOT NULL, wallet TEXT, verdict TEXT NOT NULL, reasons TEXT NOT NULL, ask REAL, ask_100 REAL, vwap REAL NOT NULL, chase_cents REAL, wallet_verdict TEXT, cohort_ret REAL, fee_rate REAL, created_at INTEGER NOT NULL, settled_at INTEGER, won INTEGER, ret REAL, UNIQUE (subject, version));
    CREATE INDEX IF NOT EXISTS idx_follow_verdicts_created ON follow_verdicts(created_at);
    CREATE INDEX IF NOT EXISTS idx_follow_verdicts_open ON follow_verdicts(created_at) WHERE settled_at IS NULL;
  `);
}
