import type { DB } from "./db";

/**
 * 新盘雷达（Y13，T36，lib/newMarkets.ts）的表，单独一个文件：db.ts 只引这里。
 * - new_markets：市场 WebSocket 推来的 new_market 一行一个市场（短周期涨跌盘不存，只计数）。first_seen 是本站
 *   收到的时刻；path 是上线后第一小时每分钟的价格（JSON，[分钟, 万分之一价格] 的数组，首个结果），path_done = 1
 *   表示一小时收满了或放弃了。market_resolved 推来时写 resolved_at / winning_outcome。保留 90 天，可重建不了
 *   （上游没有「新盘列表」可补），但只是展示读数。
 * - new_market_alert_rules：「新盘首批大单」提醒的规则，一人一条（不放进 watch_rules：回退时旧代码读不懂新类型）。
 *   账户删掉时一起删。
 */
export function initializeNewMarketsSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS new_markets(condition_id TEXT PRIMARY KEY, market_id TEXT, question TEXT, slug TEXT, event_slug TEXT, event_title TEXT, outcomes TEXT NOT NULL, assets TEXT NOT NULL, tags TEXT, first_seen INTEGER NOT NULL, ws_ts INTEGER, path TEXT, path_done INTEGER NOT NULL DEFAULT 0, resolved_at INTEGER, winning_outcome TEXT);
    CREATE INDEX IF NOT EXISTS idx_new_markets_first_seen ON new_markets (first_seen);
    CREATE TABLE IF NOT EXISTS new_market_alert_rules(user_id INTEGER PRIMARY KEY, min_usd REAL NOT NULL, channels TEXT NOT NULL, active INTEGER NOT NULL, created_at INTEGER NOT NULL, starts_at INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS trg_new_market_alert_rules_user_gone AFTER DELETE ON users BEGIN DELETE FROM new_market_alert_rules WHERE user_id = OLD.id; END;
  `);
}
