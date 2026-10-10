import type { DB } from "./db";
/** Independent, repeatable migration; no outbound work during database opening. */
export function initializeDiscordSchema(db: DB): void {
    db.exec(`
    CREATE TABLE IF NOT EXISTS discord_targets (
      id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL,
      guild_id TEXT NOT NULL, channel_id TEXT NOT NULL UNIQUE,
      audience TEXT NOT NULL CHECK(audience IN ('public','member','dev')),
      paused INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
      last_ok_at INTEGER, last_error TEXT
    );
    CREATE TABLE IF NOT EXISTS discord_routes (
      id INTEGER PRIMARY KEY AUTOINCREMENT, target_id INTEGER NOT NULL,
      kind TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
      delay_sec INTEGER NOT NULL DEFAULT 0, min_usd REAL, min_wallets INTEGER,
      categories_json TEXT NOT NULL DEFAULT '[]', strategy_ids_json TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL, UNIQUE(target_id,kind)
    );
    CREATE TABLE IF NOT EXISTS discord_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, target_id INTEGER NOT NULL, route_id INTEGER,
      kind TEXT NOT NULL, event_key TEXT NOT NULL, event_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
      due_at INTEGER NOT NULL, created_at INTEGER NOT NULL, delivered_at INTEGER,
      locked_at INTEGER, message_id TEXT, last_error TEXT,
      UNIQUE(target_id,event_key)
    );
    CREATE INDEX IF NOT EXISTS idx_discord_jobs_due ON discord_jobs(status,due_at);
    CREATE TABLE IF NOT EXISTS discord_interactions (
      id TEXT PRIMARY KEY, response_json TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS discord_queries (
      interaction_id TEXT PRIMARY KEY, discord_user_id TEXT NOT NULL, application_id TEXT NOT NULL,
      token TEXT, command TEXT NOT NULL, options_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL,
      due_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
      result_content TEXT, last_error TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_discord_queries_due ON discord_queries(status,due_at);
    CREATE TABLE IF NOT EXISTS discord_role_sync (
      discord_user_id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, desired_tier TEXT NOT NULL DEFAULT 'free',
      status TEXT NOT NULL DEFAULT 'pending', last_synced_at INTEGER, last_error TEXT,
      next_attempt_at INTEGER NOT NULL DEFAULT 0, revoked INTEGER NOT NULL DEFAULT 0,
      lock_until INTEGER NOT NULL DEFAULT 0,
      member_role_id TEXT, dev_role_id TEXT
    );
    CREATE TABLE IF NOT EXISTS discord_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS discord_resources (
      resource_key TEXT PRIMARY KEY, discord_id TEXT NOT NULL, updated_at INTEGER NOT NULL
    );
  `);
}
