import type { DB } from "../db";

/**
 * 永续周盈亏榜每天一份（Y10 / T32，lib/perps/leaderboard.ts）的表，单独一个文件：db.ts 只引这里。
 * - perps_leaderboard_day：一天 × 账户一行，周盈亏榜前 500 名（采集循环每天读一次，20 页，每页隔 250 毫秒）。
 *   用来画钱包页的名次变化和排行榜上的「7 天前」。留 400 天（lib/perps/store.ts 的 prunePerps）。
 */
export function initializePerpsBoardSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS perps_leaderboard_day(day TEXT NOT NULL, account TEXT NOT NULL, rank INTEGER NOT NULL, pnl REAL, roi REAL, notional REAL, account_value REAL, read_at INTEGER NOT NULL, PRIMARY KEY (day, account));
    CREATE INDEX IF NOT EXISTS idx_perps_leaderboard_day_account ON perps_leaderboard_day (account, day);
  `);
}
