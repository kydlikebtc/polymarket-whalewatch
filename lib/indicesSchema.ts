import type { DB } from "./db";

// 指数表（Y27，T16，2026-12-17）。lib/db.ts 只引这个文件（和 followVerdictSchema、settleRiskSchema 一样），
// 免得 db.ts → indices.ts → db.ts 的循环引用。
//
// index_daily：一个指数、一个范围（全站 site 或品类 cat:<品类>）、一个 UTC 日一行，定稿时写，之后不再改
// （主键冲突时跳过）。读不到的那天不写行。永久保留：公开页和数据接口给的是全部历史。
export function initializeIndicesSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS index_daily (
      index_id TEXT NOT NULL,
      scope TEXT NOT NULL,
      day TEXT NOT NULL,
      value REAL NOT NULL,
      parts TEXT NOT NULL,
      version INTEGER NOT NULL,
      frozen_at INTEGER NOT NULL,
      PRIMARY KEY (index_id, scope, day)
    ) WITHOUT ROWID;
  `);
}
