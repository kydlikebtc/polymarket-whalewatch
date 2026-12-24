import type { DB } from "./db";

// 能力名单的两张表（R6，读写在 lib/abilityList.ts）。单独一个文件，db.ts 引它不会把检验和上游读法拉进
// 建库的导入链。

/** 不在名单上、这么久没再出手的钱包清掉。 */
export const ABILITY_WALLET_KEEP_DAYS = 120;
/** 并排记录保留多久。 */
export const ABILITY_BET_KEEP_DAYS = 400;

export function initializeAbilitySchema(db: DB): void {
  // ability_wallets：候选和检验结果，一个钱包一行（小写地址）。fill_days 是出过 $2,000 以上买入的
  //   天数；tested_at 起的几列是最近一次检验，status 是 ok、thin（事件太少）、busy（近一年的持仓
  //   多到取不完，自动化账户）、error（上一次没读到）；listed 是现在在不在名单上。
  // ability_bets：并排记录，一个钱包一个结果代币一行，记它在共识窗口里的第一笔 $2,000 以上买入；
  //   in_pool、in_ability 是记下那一刻在哪份名单上，之后不改。
  db.exec(`
    CREATE TABLE IF NOT EXISTS ability_wallets (wallet TEXT PRIMARY KEY, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, last_day TEXT NOT NULL, fill_days INTEGER NOT NULL DEFAULT 1, fills INTEGER NOT NULL DEFAULT 0, usd REAL NOT NULL DEFAULT 0, tested_at INTEGER, status TEXT, events INTEGER, positions INTEGER, cost REAL, pnl REAL, p_sign REAL, p_fair REAL, p REAL, from_ts INTEGER, last_entry_at INTEGER, listed INTEGER NOT NULL DEFAULT 0, listed_at INTEGER);
    CREATE INDEX IF NOT EXISTS idx_ability_wallets_tested ON ability_wallets(tested_at);
    CREATE INDEX IF NOT EXISTS idx_ability_wallets_seen ON ability_wallets(last_seen);
    CREATE INDEX IF NOT EXISTS idx_ability_wallets_listed ON ability_wallets(listed) WHERE listed = 1;
    CREATE TABLE IF NOT EXISTS ability_bets (wallet TEXT NOT NULL, asset TEXT NOT NULL, condition_id TEXT NOT NULL, outcome_index INTEGER NOT NULL, event_slug TEXT, ts INTEGER NOT NULL, price REAL NOT NULL, usd REAL NOT NULL, in_pool INTEGER NOT NULL, in_ability INTEGER NOT NULL, resolved INTEGER NOT NULL DEFAULT 0, resolution_price REAL, checked_at INTEGER, PRIMARY KEY (wallet, asset));
    CREATE INDEX IF NOT EXISTS idx_ability_bets_ts ON ability_bets(ts);
    CREATE INDEX IF NOT EXISTS idx_ability_bets_open ON ability_bets(checked_at) WHERE resolved = 0;
  `);
}
