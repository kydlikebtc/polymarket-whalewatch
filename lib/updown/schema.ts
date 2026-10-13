import type { DB } from "../db";

/** 幂等建表。设计 §7。全部 NOT NULL 计数列带 DEFAULT 0,便于日汇总用 upsert 局部写。 */
export function initializeUpdownSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS updown_markets (
      condition_id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, coin TEXT NOT NULL, duration TEXT NOT NULL,
      window_start INTEGER NOT NULL, window_end INTEGER NOT NULL, up_token TEXT NOT NULL, down_token TEXT NOT NULL,
      fees_enabled INTEGER NOT NULL DEFAULT 0, fee_json TEXT, status TEXT NOT NULL DEFAULT 'upcoming',
      winner INTEGER, downtime_sec REAL NOT NULL DEFAULT 0, msg_count INTEGER NOT NULL DEFAULT 0,
      path_json TEXT, resolved_at INTEGER, discovered_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_updown_markets_status ON updown_markets(status, window_end);
    CREATE INDEX IF NOT EXISTS idx_updown_markets_type ON updown_markets(coin, duration, window_start);
    CREATE TABLE IF NOT EXISTS updown_cycles (
      id INTEGER PRIMARY KEY AUTOINCREMENT, condition_id TEXT NOT NULL, variant TEXT NOT NULL,
      coin TEXT NOT NULL, duration TEXT NOT NULL, window_start INTEGER NOT NULL,
      notional REAL NOT NULL, shares REAL NOT NULL, status TEXT NOT NULL DEFAULT 'armed',
      fills_json TEXT NOT NULL DEFAULT '[]', triggers_json TEXT NOT NULL DEFAULT '[]',
      up_sold REAL NOT NULL DEFAULT 0, down_sold REAL NOT NULL DEFAULT 0, proceeds REAL NOT NULL DEFAULT 0,
      fee_usd REAL, fee_known INTEGER NOT NULL DEFAULT 1, slippage_usd REAL NOT NULL DEFAULT 0,
      redeem_usd REAL, pnl_gross REAL, pnl_net REAL, scenario TEXT, flags_json TEXT NOT NULL DEFAULT '[]',
      void_reason TEXT, created_at INTEGER NOT NULL, settled_at INTEGER,
      UNIQUE(condition_id, variant)
    );
    CREATE INDEX IF NOT EXISTS idx_updown_cycles_type ON updown_cycles(variant, coin, duration, window_start);
    CREATE INDEX IF NOT EXISTS idx_updown_cycles_status ON updown_cycles(status);
    CREATE INDEX IF NOT EXISTS idx_updown_cycles_list ON updown_cycles(variant, status, window_start);
    CREATE TABLE IF NOT EXISTS updown_daily (
      day TEXT NOT NULL, variant TEXT NOT NULL, coin TEXT NOT NULL, duration TEXT NOT NULL,
      n INTEGER NOT NULL DEFAULT 0, n_void INTEGER NOT NULL DEFAULT 0,
      n_no_trigger INTEGER NOT NULL DEFAULT 0, n_loser_stopped INTEGER NOT NULL DEFAULT 0,
      n_winner_stopped INTEGER NOT NULL DEFAULT 0, n_both_stopped INTEGER NOT NULL DEFAULT 0,
      n_fills INTEGER NOT NULL DEFAULT 0, n_fee_unknown INTEGER NOT NULL DEFAULT 0,
      n_unfilled_loss INTEGER NOT NULL DEFAULT 0,
      pnl_net_sum REAL NOT NULL DEFAULT 0, pnl_gross_sum REAL NOT NULL DEFAULT 0, fee_sum REAL NOT NULL DEFAULT 0,
      slippage_sum REAL NOT NULL DEFAULT 0, win_sum REAL NOT NULL DEFAULT 0, n_win INTEGER NOT NULL DEFAULT 0,
      loss_sum REAL NOT NULL DEFAULT 0, n_loss INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL,
      PRIMARY KEY(day, variant, coin, duration)
    );
    CREATE TABLE IF NOT EXISTS updown_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, window_start INTEGER NOT NULL, opened_at INTEGER NOT NULL,
      closed_at INTEGER, assets INTEGER NOT NULL, msgs INTEGER NOT NULL DEFAULT 0,
      reconnects INTEGER NOT NULL DEFAULT 0, downtime_ms INTEGER NOT NULL DEFAULT 0, error TEXT
    );
  `);
}
