import type { DB } from "../db";

/**
 * 永续爆仓提醒（Z7，lib/perps/liqAlerts.ts、liqChannel.ts）的两张表，单独一个文件：db.ts 只引这里。
 * - perps_liq_alerts：频道（Telegram、Discord）发过的提醒，一次触发一行；同一品种同一方向的冷却从这里读。
 *   留 90 天（lib/perps/store.ts 的 pruneTrades）。
 * - perps_liq_rules：个人规则，一人一条。不放进 watch_rules（原因同 perps_whale_rules：回退到之前的代码时，
 *   那边的规则解析认不出新类型会让整张规则表读不出来）。账户删掉时触发器一起删。
 */
export function initializePerpsLiqSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS perps_liq_alerts(id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, instrument_id INTEGER NOT NULL, liq_side TEXT NOT NULL, rule TEXT NOT NULL, trade_id INTEGER NOT NULL, ts INTEGER NOT NULL, fire_usd REAL NOT NULL, string_usd REAL NOT NULL, string_count INTEGER NOT NULL, string_from INTEGER NOT NULL, string_to INTEGER NOT NULL, price_low REAL NOT NULL, price_high REAL NOT NULL, mark REAL, window_usd REAL NOT NULL, UNIQUE (instrument_id, liq_side, trade_id));
    CREATE INDEX IF NOT EXISTS idx_perps_liq_alerts_created ON perps_liq_alerts (created_at);
    CREATE INDEX IF NOT EXISTS idx_perps_liq_alerts_inst ON perps_liq_alerts (instrument_id, liq_side, ts);
    CREATE TABLE IF NOT EXISTS perps_liq_rules(user_id INTEGER PRIMARY KEY, min_usd REAL NOT NULL, instruments TEXT NOT NULL, sides TEXT NOT NULL, channels TEXT NOT NULL, active INTEGER NOT NULL, created_at INTEGER NOT NULL, starts_at INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS trg_perps_liq_rules_user_gone AFTER DELETE ON users BEGIN DELETE FROM perps_liq_rules WHERE user_id = OLD.id; END;
  `);
}
