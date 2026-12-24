import type { DB } from "./db";

// 每一页一天被打开几次(R14,读写在 lib/pageVisits.ts)。

export function initializePageVisitSchema(db: DB): void {
  // page_visits：UTC 日 × 哪一种页面 × 次数。没有访客、地址、来源这些列,也不要加。
  db.exec(`
    CREATE TABLE IF NOT EXISTS page_visits (day TEXT NOT NULL, route TEXT NOT NULL, views INTEGER NOT NULL, PRIMARY KEY (day, route)) WITHOUT ROWID;
  `);
}
