import type { DB } from "./db";

// 每日鲸鱼故事（下一轮优化 R17，2026-12-24）。读写在 lib/story.ts，lib/db.ts 只引这个文件。
//
// whale_stories：一天一行，主键是挑出来那天的 UTC 日期，也是网页地址 /story/<日期>。
//   status      draft（只有带预览码的人看得到）、published（公开）、skipped（不发）。
//   preview_key 预览码，跟着运维消息发给运营者。
//   body        挑出来那一刻的全部事实（JSON），之后不改写。
//   result      won / lost / split，市场结算以后补一次；没结算是 NULL。
export function initializeStorySchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS whale_stories (day TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'draft', preview_key TEXT NOT NULL, wallet TEXT NOT NULL, condition_id TEXT NOT NULL, event_slug TEXT, body TEXT NOT NULL, result TEXT, result_price REAL, checked_at INTEGER, created_at INTEGER NOT NULL, decided_at INTEGER);
  `);
}
