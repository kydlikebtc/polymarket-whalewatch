import type { DB } from "./db";

/**
 * 比分流录制（Y14，T38，lib/sportsScores.ts）的表，单独一个文件：db.ts 只引这里。
 * - sports_scores：比分推送里对得上本站认得的事件的比赛，只在比分或状态（status / live / ended / period）变了时写一行；
 *   ts 是本站收到的时刻，src_ts 是上游的 last_update。change = first | score | state。保留 30 天。官方说明比分仅供参考、
 *   可能延迟：只展示，不进任何信号。
 */
export function initializeSportsScoresSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sports_scores(id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL, event_slug TEXT NOT NULL, game_id INTEGER, league TEXT, home TEXT, away TEXT, ts INTEGER NOT NULL, src_ts INTEGER, score TEXT, home_score INTEGER, away_score INTEGER, period TEXT, elapsed TEXT, status TEXT, live INTEGER, ended INTEGER, change TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_sports_scores_event ON sports_scores (event_slug, ts);
    CREATE INDEX IF NOT EXISTS idx_sports_scores_ts ON sports_scores (ts);
  `);
}
