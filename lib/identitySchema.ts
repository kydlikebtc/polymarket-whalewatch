import type { DB } from "./db";

function identityTable(name: "user_identities" | "user_identities_cascade"): string {
  return `CREATE TABLE IF NOT EXISTS ${name} (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL CHECK (provider IN ('telegram', 'discord')),
    provider_user_id TEXT NOT NULL,
    username TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (provider, provider_user_id),
    UNIQUE (user_id, provider)
  )`;
}

/** External IDs stay strings. Neither migration nor login merges internal users. */
export function initializeIdentitySchema(db: DB): void {
  db.exec(identityTable("user_identities"));
  const foreignKeys = db.pragma("foreign_key_list(user_identities)") as {
    from: string; table: string; on_delete: string;
  }[];
  if (!foreignKeys.some((fk) => fk.from === "user_id" && fk.table === "users" && fk.on_delete === "CASCADE")) {
    // SQLite cannot alter a foreign key in place. Rebuild atomically and retain row IDs.
    db.transaction(() => {
      db.exec(identityTable("user_identities_cascade"));
      db.exec(`INSERT INTO user_identities_cascade
        SELECT i.* FROM user_identities i JOIN users u ON u.id = i.user_id;
        DROP TABLE user_identities;
        ALTER TABLE user_identities_cascade RENAME TO user_identities;`);
    })();
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS discord_oauth_states (
      state_hash TEXT PRIMARY KEY,
      browser_hash TEXT NOT NULL,
      mode TEXT NOT NULL CHECK (mode IN ('login', 'link')),
      user_id INTEGER,
      session_hash TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      consumed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS discord_oauth_states_expiry ON discord_oauth_states(expires_at);
    CREATE TABLE IF NOT EXISTS telegram_connection_codes (
      token_hash TEXT PRIMARY KEY,
      tg_chat_id TEXT NOT NULL,
      tg_username TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      consumed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS telegram_connection_codes_sender
      ON telegram_connection_codes(tg_chat_id, created_at);
    CREATE TABLE IF NOT EXISTS telegram_connection_attempts (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      window_start INTEGER NOT NULL,
      attempts INTEGER NOT NULL
    );
    INSERT OR IGNORE INTO user_identities
      (user_id, provider, provider_user_id, username, created_at, updated_at)
      SELECT id, 'telegram', tg_chat_id, tg_username, created_at, COALESCE(last_login_at, created_at)
      FROM users WHERE tg_chat_id IS NOT NULL AND tg_chat_id != '';
  `);
}
