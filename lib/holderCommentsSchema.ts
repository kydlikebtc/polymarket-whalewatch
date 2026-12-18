import type { DB } from "./db";

/**
 * 持仓者发言（Y15，T37，lib/holderComments.ts）的表，单独一个文件：db.ts 只引这里。
 * - holder_comments：从 Polymarket 评论区读来、过了筛的评论，一条一行（comment_id 唯一）。body 是去过控制字符、
 *   截到 500 字的纯文本；body_hash 是小写去空白后的正文，用来去重。position_usd 是读的时候作者在 condition_id
 *   这个市场的持仓（股数 × 行情快照现价），smart = 作者在聪明钱池里。保留 90 天。第三方内容：只按纯文本显示。
 * - holder_comment_events：gamma 事件 slug → 数字 id 的缓存（评论接口按数字 id 问；行情快照只存 slug）。
 *   event_id NULL = gamma 没认出这个 slug（一天后再问）。last_read_at / last_comment_ts 是这个事件上次读评论的
 *   时刻和读到的最新一条评论的时刻。永久（几千行）。
 * - holder_comment_alert_rules：「持仓者发言」提醒的规则，一人一条（不放进 watch_rules：回退时旧代码读不懂新类型）。
 *   账户删掉时一起删。
 */
export function initializeHolderCommentsSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS holder_comments(id INTEGER PRIMARY KEY AUTOINCREMENT, comment_id TEXT NOT NULL UNIQUE, event_slug TEXT NOT NULL, event_title TEXT, condition_id TEXT, wallet TEXT NOT NULL, author TEXT, body TEXT NOT NULL, body_hash TEXT NOT NULL, created_at INTEGER NOT NULL, read_at INTEGER NOT NULL, position_usd REAL, position_outcome TEXT, smart INTEGER NOT NULL DEFAULT 0, reactions INTEGER, is_reply INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS idx_holder_comments_created ON holder_comments (created_at);
    CREATE INDEX IF NOT EXISTS idx_holder_comments_market ON holder_comments (condition_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_holder_comments_hash ON holder_comments (body_hash);
    CREATE TABLE IF NOT EXISTS holder_comment_events(event_slug TEXT PRIMARY KEY, event_id INTEGER, fetched_at INTEGER NOT NULL, last_read_at INTEGER, last_comment_ts INTEGER);
    CREATE TABLE IF NOT EXISTS holder_comment_alert_rules(user_id INTEGER PRIMARY KEY, min_usd REAL NOT NULL, smart_only INTEGER NOT NULL DEFAULT 0, channels TEXT NOT NULL, active INTEGER NOT NULL, created_at INTEGER NOT NULL, starts_at INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS trg_holder_comment_alert_rules_user_gone AFTER DELETE ON users BEGIN DELETE FROM holder_comment_alert_rules WHERE user_id = OLD.id; END;
  `);
}
