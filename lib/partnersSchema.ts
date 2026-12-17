import type { DB } from "./db";

// 合作方（Builder 合作包，Y32，T25，2026-12-17）。lib/db.ts 只引这个文件，免得循环引用。
//
// 一把 API key 最多一个合作方：key_id 唯一。link_params 是它自己的下单链接参数
// （{"prediction":[["名","值"],…],"source":"贴进来的链接"}，和推荐链接同一套校验），只进发给这把 key
// 的载荷（Webhook、实时流的 links.trade）和它自己的小组件（/embed/smart-money/…?partner=<id>）。
// 没有合作方记录的 key 收到的东西和以前逐字节相同。永久，一个合作方一行。
export function initializePartnerSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS partners (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      key_id INTEGER NOT NULL UNIQUE,
      name TEXT NOT NULL,
      link_params TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      note TEXT
    );
  `);
}
