import type { DB } from "./db";

// 事件复盘表（Y28，T18，2026-12-17）。lib/db.ts 只引这个文件（和 indicesSchema 一样），免得循环引用。
//
// event_recaps：一个大事件一行。事件下最后一个市场结算满 24 小时后生成一次（lib/eventRecap.ts），body 是
// 那一刻读到的全部内容（JSON），之后不再改写（主键冲突跳过）。永久保留：/recap/<事件> 是永久链接。
export function initializeEventRecapSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS event_recaps (
      event_slug TEXT PRIMARY KEY,
      frozen_at INTEGER NOT NULL,
      settled_at INTEGER NOT NULL,
      volume_usd REAL NOT NULL,
      title TEXT,
      body TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_event_recaps_settled ON event_recaps(settled_at);
  `);
}
