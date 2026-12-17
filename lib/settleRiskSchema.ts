import type { DB } from "./db";

// 结算风险分(lib/settleRisk.ts)的两张表。settle_risk 的 out_usd0 / out_usd1 是读退出深度那一次的持有人
// 名单里,不在聪明钱池子里的钱包两边各自的市值(美元,前 100 名,所以是下限),机会榜(T13)读。单独成文件:lib/db.ts 和 lib/storageLedger.ts 只 import
// 这里,不把读盘口、读持有人的模块拉进建库那条 import 链(和 lib/followVerdictSchema.ts 同一个理由)。

/** settle_risk_day 留多少天。 */
export const SETTLE_RISK_DAY_KEEP_DAYS = 400;

export function initializeSettleRiskSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settle_risk (condition_id TEXT PRIMARY KEY, version INTEGER NOT NULL, tier TEXT NOT NULL, score INTEGER NOT NULL, f_clarify INTEGER NOT NULL, f_dispute INTEGER NOT NULL, f_category INTEGER NOT NULL, f_time INTEGER NOT NULL, f_exit INTEGER NOT NULL, reasons TEXT NOT NULL, exit_ratio REAL, exit_at INTEGER, lead_side INTEGER, lead_price REAL, computed_at INTEGER NOT NULL, out_usd0 REAL, out_usd1 REAL);
    CREATE TABLE IF NOT EXISTS settle_risk_day (day TEXT NOT NULL, condition_id TEXT NOT NULL, version INTEGER NOT NULL, tier TEXT NOT NULL, score INTEGER NOT NULL, f_clarify INTEGER NOT NULL, f_dispute INTEGER NOT NULL, f_category INTEGER NOT NULL, f_time INTEGER NOT NULL, f_exit INTEGER NOT NULL, lead_side INTEGER, lead_price REAL, computed_at INTEGER NOT NULL, PRIMARY KEY (day, condition_id));
    CREATE INDEX IF NOT EXISTS idx_settle_risk_day_condition ON settle_risk_day(condition_id, day);
  `);
  // 机会榜(T13)加的两列:读退出深度时顺手记下前 100 名持有人里池外钱包两边的市值。T12 建的老表补上。
  const have = new Set(
    (
      db.prepare("PRAGMA table_info(settle_risk)").all() as { name: string }[]
    ).map((c) => c.name),
  );
  for (const col of ["out_usd0", "out_usd1"]) {
    if (!have.has(col))
      db.exec(`ALTER TABLE settle_risk ADD COLUMN ${col} REAL`);
  }
}
