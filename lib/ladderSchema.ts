import type { DB } from "./db";

/**
 * 阶梯盘读数（Y12，T34，lib/ladder.ts、lib/ladderSweep.ts）的表，单独一个文件：db.ts 只引这里。
 * - ladder_alert_rules：阶梯倒挂提醒的规则，一人一条（T35）。不可重建（用户的设置）。
 * - ladder_latest：事件 × 组（range / up / down）一行，只留最新一轮（每 10 分钟随收益循环读一次 gamma 事件行）。
 *   rungs、inversions 是 JSON。两小时没再读到的行删掉（和 neg_risk_sum 一样）。可重建。
 */
export function initializeLadderSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ladder_latest(event_slug TEXT NOT NULL, kind TEXT NOT NULL, read_at INTEGER NOT NULL, title TEXT, rungs_n INTEGER NOT NULL, median REAL, median_edge TEXT, median24 REAL, sum_dev REAL, inversions_n INTEGER NOT NULL, best_edge REAL, fee_unknown INTEGER NOT NULL DEFAULT 0, dropped INTEGER NOT NULL DEFAULT 0, vol24 REAL, end_ts INTEGER, rungs TEXT NOT NULL, inversions TEXT NOT NULL, PRIMARY KEY (event_slug, kind));
    CREATE INDEX IF NOT EXISTS idx_ladder_latest_edge ON ladder_latest (best_edge);
    -- 阶梯倒挂提醒（T35，lib/ladderAlerts.ts）的规则：一人一条，不放进 watch_rules（回退时旧代码读不懂新类型）。账户删掉时一起删。
    CREATE TABLE IF NOT EXISTS ladder_alert_rules(user_id INTEGER PRIMARY KEY, cents REAL NOT NULL, channels TEXT NOT NULL, active INTEGER NOT NULL, created_at INTEGER NOT NULL, starts_at INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS trg_ladder_alert_rules_user_gone AFTER DELETE ON users BEGIN DELETE FROM ladder_alert_rules WHERE user_id = OLD.id; END;
  `);
}
