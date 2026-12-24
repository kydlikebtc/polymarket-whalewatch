import type { DB } from "./db";

function identityTable(name: "user_identities" | "user_identities_cascade"): string {
  return `CREATE TABLE IF NOT EXISTS ${name} (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL CHECK (provider IN ('telegram', 'discord', 'email')),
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
  const createdWith = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'user_identities'").get() as { sql: string };
  if (!foreignKeys.some((fk) => fk.from === "user_id" && fk.table === "users" && fk.on_delete === "CASCADE") || !createdWith.sql.includes("'email'")) {
    // SQLite cannot alter a foreign key or a CHECK in place (email sign-in needed the CHECK
    // widened, 2026-12-24). Rebuild atomically and retain row IDs. Older code reads the new table fine.
    db.transaction(() => {
      db.exec(identityTable("user_identities_cascade"));
      db.exec(`INSERT INTO user_identities_cascade
        SELECT i.* FROM user_identities i JOIN users u ON u.id = i.user_id;
        DROP TABLE user_identities;
        ALTER TABLE user_identities_cascade RENAME TO user_identities;`);
    }).immediate();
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
    CREATE TABLE IF NOT EXISTS email_login_codes (
      browser_hash TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL,
      email TEXT NOT NULL,
      mode TEXT NOT NULL CHECK (mode IN ('login', 'link')),
      user_id INTEGER,
      session_hash TEXT,
      attempts INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      consumed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS email_login_codes_created ON email_login_codes(created_at);
  `);
  seedTelegramIdentities(db);
}

/**
 * Telegram users the seed below would actually insert: the INSERT's own filter plus
 * both UNIQUE constraints of user_identities, so the probe is true exactly when
 * INSERT OR IGNORE would change at least one row. Shared by probe and INSERT so the
 * two can never drift apart.
 */
const SEEDABLE_TELEGRAM_USERS = `FROM users u
  WHERE u.tg_chat_id IS NOT NULL AND u.tg_chat_id != ''
    AND NOT EXISTS (SELECT 1 FROM user_identities i WHERE i.user_id = u.id AND i.provider = 'telegram')
    AND NOT EXISTS (SELECT 1 FROM user_identities i WHERE i.provider = 'telegram' AND i.provider_user_id = u.tg_chat_id)`;

/**
 * Backfill identity rows for pre-identity-era users. openDb runs this on every API
 * request and engine tick, and an INSERT that changes zero rows still takes the WAL
 * write lock — behind any concurrent writer it waits out the 5 s busy timeout and
 * throws SQLITE_BUSY. So probe read-only first and only write when there is work,
 * the same way lib/updown/schema.ts probes before backfilling.
 */
function seedTelegramIdentities(db: DB): void {
  if (!db.prepare(`SELECT 1 ${SEEDABLE_TELEGRAM_USERS} LIMIT 1`).get()) return;
  const seeded = db.prepare(`INSERT OR IGNORE INTO user_identities
      (user_id, provider, provider_user_id, username, created_at, updated_at)
    SELECT u.id, 'telegram', u.tg_chat_id, u.tg_username, u.created_at, COALESCE(u.last_login_at, u.created_at)
    ${SEEDABLE_TELEGRAM_USERS}`).run().changes;
  console.log(`[identity] seeded ${seeded} telegram identity row(s) from users.tg_chat_id`);
}
