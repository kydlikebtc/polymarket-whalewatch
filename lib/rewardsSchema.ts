import type { DB } from "./db";

/**
 * 流动性奖励（Z3，lib/rewards.ts）的两张表，单独一个文件：db.ts 只引这里。
 *
 * - rewards_latest：每个有奖励（≥ $1/天）的市场一行，奖励循环每 30 分钟按 CLOB 奖励列表覆盖。主键
 *   condition id（小写）。rate 是每天的奖励（美元，rewards_config 各条相加），max_spread 是计分的最大
 *   价差（美分），min_size 是最小份数；competitiveness 是上游的 market_competitiveness（口径没公开，只作
 *   参考）；token0 / token1 是两边的 token（上游给的顺序）。rank = 这一轮按每日奖励从高到低的名次。
 *   missed = 连着几轮完整的读数里没出现：上游按偏移翻页、列表又在变，一行偶尔会从两页之间漏掉，所以没出现
 *   一轮只记一笔，连着两轮没出现才删（奖励结束了或掉到 $1/天 以下）。行数不超过有奖励的市场数，不随时间增长。
 * - rewards_day：每个 UTC 日、每个市场一行（day = 那天 0 点的秒数），存那天最后一次读到的每日奖励（美分）、
 *   最大价差（十分之一美分）和最小份数；值没变就不重写。按 (condition_id, day) 聚，读一个市场的历史是一次前缀
 *   定位；留 400 天，每轮按 condition id 的第一个十六进制位清一段，8 小时清完一遍。
 *
 * 只是展示和研究读数：不进评分、信号、推送和战绩。
 */
export function initializeRewardsSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS rewards_latest (
      condition_id TEXT PRIMARY KEY,
      market_id INTEGER,
      event_id INTEGER,
      event_slug TEXT,
      market_slug TEXT,
      question TEXT NOT NULL,
      group_item_title TEXT,
      rate REAL NOT NULL,
      max_spread REAL NOT NULL,
      min_size REAL NOT NULL,
      competitiveness REAL,
      spread REAL,
      volume_24h REAL,
      price_change_24h REAL,
      token0 TEXT NOT NULL,
      outcome0 TEXT,
      price0 REAL,
      token1 TEXT NOT NULL,
      outcome1 TEXT,
      price1 REAL,
      reward_start TEXT,
      reward_end TEXT,
      market_end INTEGER,
      created_at INTEGER,
      asset TEXT,
      rank INTEGER NOT NULL,
      first_seen INTEGER NOT NULL,
      seen_at INTEGER NOT NULL,
      missed INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS rewards_day (
      condition_id TEXT NOT NULL,
      day INTEGER NOT NULL,
      rate_c INTEGER NOT NULL,
      max_spread_t INTEGER NOT NULL,
      min_size INTEGER NOT NULL,
      PRIMARY KEY (condition_id, day)
    ) WITHOUT ROWID;
  `);
}
