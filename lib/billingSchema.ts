import type { DB } from "./db";

/** Idempotent, local-only schema initialization. Existing membership becomes a fixed baseline. */
export function initializeBillingSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS billing_products (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, plan TEXT NOT NULL,
      duration_days INTEGER NOT NULL, amount_minor INTEGER NOT NULL,
      currency TEXT NOT NULL, currency_decimals INTEGER NOT NULL,
      active INTEGER NOT NULL DEFAULT 0, manual_enabled INTEGER NOT NULL DEFAULT 0,
      manual_instructions TEXT, stripe_price_id TEXT, billing_mode TEXT NOT NULL,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS billing_orders (
      id TEXT PRIMARY KEY, owner_user_id INTEGER NOT NULL,
      request_id TEXT NOT NULL, product_id TEXT NOT NULL, product_name TEXT NOT NULL,
      plan TEXT NOT NULL, duration_days INTEGER NOT NULL,
      amount_minor INTEGER NOT NULL, currency TEXT NOT NULL, currency_decimals INTEGER NOT NULL,
      provider TEXT NOT NULL, billing_mode TEXT NOT NULL, stripe_price_id TEXT,
      manual_instructions TEXT, status TEXT NOT NULL DEFAULT 'pending',
      checkout_session_id TEXT UNIQUE, checkout_url TEXT, checkout_started_at INTEGER, subscription_id TEXT UNIQUE,
      customer_id TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, paid_at INTEGER,
      UNIQUE(owner_user_id, request_id)
    );
    CREATE INDEX IF NOT EXISTS idx_billing_orders_owner ON billing_orders(owner_user_id, created_at);
    CREATE TABLE IF NOT EXISTS billing_order_requests (
      owner_user_id INTEGER NOT NULL, request_id TEXT NOT NULL, order_id TEXT NOT NULL,
      PRIMARY KEY(owner_user_id,request_id)
    );
    CREATE TABLE IF NOT EXISTS billing_subscriptions (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL UNIQUE, owner_user_id INTEGER NOT NULL,
      status TEXT NOT NULL, cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
      last_event_created INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS billing_payments (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, provider TEXT NOT NULL,
      transaction_id TEXT NOT NULL, amount_minor INTEGER NOT NULL, currency TEXT NOT NULL,
      period_start INTEGER, period_end INTEGER, paid_at INTEGER NOT NULL,
      refunded_minor INTEGER NOT NULL DEFAULT 0, note TEXT,
      UNIQUE(provider, transaction_id)
    );
    CREATE TABLE IF NOT EXISTS billing_refunds (
      id TEXT PRIMARY KEY, payment_id TEXT NOT NULL, provider TEXT NOT NULL,
      refund_id TEXT NOT NULL, amount_minor INTEGER NOT NULL, note TEXT,
      created_at INTEGER NOT NULL, UNIQUE(provider, refund_id)
    );
    CREATE TABLE IF NOT EXISTS billing_membership_grants (
      id TEXT PRIMARY KEY, owner_user_id INTEGER NOT NULL, plan TEXT NOT NULL,
      source_type TEXT NOT NULL, source_key TEXT NOT NULL UNIQUE,
      starts_at INTEGER NOT NULL, ends_at INTEGER, duration_sec INTEGER,
      created_at INTEGER NOT NULL, revoked_at INTEGER, revoke_reason TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_billing_grants_owner ON billing_membership_grants(owner_user_id, created_at);
    CREATE TABLE IF NOT EXISTS billing_membership_state (
      owner_user_id INTEGER PRIMARY KEY, projected_plan TEXT NOT NULL,
      projected_until INTEGER, last_plan_grant_id INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS billing_redeem_codes (
      id TEXT PRIMARY KEY, code_hash TEXT NOT NULL UNIQUE, code_hint TEXT NOT NULL,
      plan TEXT NOT NULL, duration_days INTEGER NOT NULL,
      max_uses INTEGER NOT NULL, uses INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER, revoked_at INTEGER, note TEXT, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS billing_redemptions (
      code_id TEXT NOT NULL, owner_user_id INTEGER NOT NULL, created_at INTEGER NOT NULL,
      PRIMARY KEY(code_id, owner_user_id)
    );
    CREATE TABLE IF NOT EXISTS billing_events (
      provider TEXT NOT NULL, event_id TEXT NOT NULL, event_type TEXT NOT NULL,
      object_id TEXT, status TEXT NOT NULL, processed_at INTEGER NOT NULL,
      PRIMARY KEY(provider, event_id)
    );
    CREATE TABLE IF NOT EXISTS billing_refund_facts (
      provider TEXT NOT NULL, refund_id TEXT NOT NULL, transaction_id TEXT NOT NULL,
      amount_minor INTEGER NOT NULL, created_at INTEGER NOT NULL,
      PRIMARY KEY(provider, refund_id)
    );
    CREATE TABLE IF NOT EXISTS billing_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL,
      owner_user_id INTEGER, object_id TEXT NOT NULL, note TEXT, created_at INTEGER NOT NULL
    );
  `);
  const orderColumns = db.prepare("PRAGMA table_info(billing_orders)").all() as { name:string }[];
  if (!orderColumns.some(c => c.name === "checkout_started_at")) {
    db.exec("ALTER TABLE billing_orders ADD COLUMN checkout_started_at INTEGER");
  }
  if(!orderColumns.some(c=>c.name === "expires_at")) {
    db.exec("ALTER TABLE billing_orders ADD COLUMN expires_at INTEGER");
    db.exec("UPDATE billing_orders SET expires_at=created_at+172800 WHERE expires_at IS NULL");
  }
  db.exec(`INSERT OR IGNORE INTO billing_order_requests(owner_user_id,request_id,order_id)
    SELECT owner_user_id,request_id,id FROM billing_orders`);
  db.transaction(() => {
    // LEFT JOIN means subsequent opens never regenerate a baseline after a refund.
    const users = db.prepare(`SELECT u.id, u.plan, u.plan_until, u.created_at
      FROM users u LEFT JOIN billing_membership_state s ON s.owner_user_id=u.id
      WHERE s.owner_user_id IS NULL`).all() as {
        id: number; plan: string; plan_until: number | null; created_at: number;
      }[];
    for (const u of users) {
      const maxId = (db.prepare("SELECT COALESCE(MAX(id),0) AS id FROM plan_grants WHERE owner_user_id=?").get(u.id) as { id: number }).id;
      db.prepare("INSERT INTO billing_membership_state VALUES (?,?,?,?)").run(u.id, u.plan, u.plan_until, maxId);
      if (u.plan === "paid" || u.plan === "dev") {
        db.prepare(`INSERT INTO billing_membership_grants
          (id,owner_user_id,plan,source_type,source_key,starts_at,ends_at,created_at)
          VALUES (?,?,?,'baseline',?,?,?,?)`).run(`baseline:${u.id}`, u.id, u.plan,
            `baseline:${u.id}`, u.created_at, u.plan_until, u.created_at);
      }
    }
  }).immediate();
}
