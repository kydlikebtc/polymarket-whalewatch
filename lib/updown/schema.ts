import type { DB } from "../db";
import { backfillTriggerOffsets } from "./store";

/**
 * 建表之后才加的列:本分支早期建出的 dev 库里表已存在、CREATE TABLE IF NOT EXISTS 不会补列,
 * 缺哪列就 ADD COLUMN 补哪列(幂等:列已在就跳过)。从不删列 —— 旧的 path_json 列留在旧库里不再读写。
 */
const ADDED_COLUMNS: readonly { table: string; column: string; decl: string }[] = [
  // 路径改存 gzip(终审修复波 F3):原 path_json TEXT 实测约 100 MB/天,压缩后约 1/4。
  { table: "updown_markets", column: "path_gz", decl: "BLOB" },
  // 录制器的错误数 / 预筛跳过数在关连接时落库(终审修复波 F6),运营页会话表显示错误数。
  { table: "updown_sessions", column: "errors", decl: "INTEGER NOT NULL DEFAULT 0" },
  { table: "updown_sessions", column: "skipped", decl: "INTEGER NOT NULL DEFAULT 0" },
  // 每个市场一条连接(2026-10-14 线上事故修复):会话行记所属市场与最近一次断线的 code / reason。
  // 线上已有的库(每 5 分钟窗口一条连接时建的)补列,旧行两列为 NULL。
  { table: "updown_sessions", column: "condition_id", decl: "TEXT" },
  { table: "updown_sessions", column: "last_close", decl: "TEXT" },
  // 止损时点统计(2026-10-14):首个触发距窗口起点的秒数,NULL = 未触发。补列之后由
  // store.backfillTriggerOffsets 从 triggers_json 回填旧行。
  { table: "updown_cycles", column: "trigger_offset_sec", decl: "REAL" },
  // 盘口编号 epoch + seq(Y3,2026-12-17):漏更新次数、丢掉的过期消息、等全量的累计毫秒。旧行为 0。
  { table: "updown_sessions", column: "seq_gaps", decl: "INTEGER NOT NULL DEFAULT 0" },
  { table: "updown_sessions", column: "seq_stale", decl: "INTEGER NOT NULL DEFAULT 0" },
  { table: "updown_sessions", column: "resync_ms", decl: "INTEGER NOT NULL DEFAULT 0" },
];

function addMissingColumns(db: DB): void {
  for (const { table, column, decl } of ADDED_COLUMNS) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (cols.length === 0 || cols.some((c) => c.name === column)) continue;
    db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${decl}`).run();
    console.log(`[updown] schema: added missing column ${table}.${column} (table predates it)`);
  }
}

/** 幂等建表。设计 §7。全部 NOT NULL 计数列带 DEFAULT 0,便于日汇总用 upsert 局部写。 */
export function initializeUpdownSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS updown_markets (
      condition_id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, coin TEXT NOT NULL, duration TEXT NOT NULL,
      window_start INTEGER NOT NULL, window_end INTEGER NOT NULL, up_token TEXT NOT NULL, down_token TEXT NOT NULL,
      fees_enabled INTEGER NOT NULL DEFAULT 0, fee_json TEXT, status TEXT NOT NULL DEFAULT 'upcoming',
      winner INTEGER, downtime_sec REAL NOT NULL DEFAULT 0, msg_count INTEGER NOT NULL DEFAULT 0,
      path_gz BLOB, resolved_at INTEGER, discovered_at INTEGER NOT NULL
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
      void_reason TEXT, created_at INTEGER NOT NULL, settled_at INTEGER, trigger_offset_sec REAL,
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
      reconnects INTEGER NOT NULL DEFAULT 0, downtime_ms INTEGER NOT NULL DEFAULT 0, error TEXT,
      errors INTEGER NOT NULL DEFAULT 0, skipped INTEGER NOT NULL DEFAULT 0,
      condition_id TEXT, last_close TEXT,
      seq_gaps INTEGER NOT NULL DEFAULT 0, seq_stale INTEGER NOT NULL DEFAULT 0, resync_ms INTEGER NOT NULL DEFAULT 0
    );
  `);
  addMissingColumns(db);
  // 部分索引只收「有触发、还没有偏移」的行 —— 写入时两列同写,正常为空 —— 让下面每次 openDb 都跑的回填
  // 无事可做时是常数时间(30 万行轮表实测:整表扫约 27 ms,走这个索引 < 0.1 ms;回填先只读探测,稳态不拿写锁)。
  // WHERE 必须与 store 回填条件的前两项逐字一致;引用了补列加的新列,所以放在补列之后。
  db.exec(`CREATE INDEX IF NOT EXISTS idx_updown_cycles_offset_backfill ON updown_cycles(id)
    WHERE trigger_offset_sec IS NULL AND triggers_json != '[]'`);
  const backfilled = backfillTriggerOffsets(db);
  if (backfilled > 0) console.log(`[updown] schema: backfilled trigger_offset_sec for ${backfilled} cycles`);
}
