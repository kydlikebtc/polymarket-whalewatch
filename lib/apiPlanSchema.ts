import type { DB } from "./db";

// API 套餐和计量的表(Y30,T21,2026-12-17)。lib/db.ts 只引这个文件,免得循环引用。
//
// - api_keys.api_plan:管理页给这把 key 直接指定的套餐。NULL = 没指定(看主人买的套餐,
//   都没有就是老 key,照旧)。
// - billing_products.kind / api_plan:商品多一个类别。老商品是 membership,api_plan 为 NULL。
//   billing_orders.api_plan:下单时从商品抄过来,付款时据此写 API 授予;会员订单是 NULL。
// - billing_api_grants:主人买到的 API 套餐,和会员授予(billing_membership_grants)分开记,
//   互不影响:买 API 不改会员档,买会员不改 API 套餐。退款撤销同一条授予。
// - api_usage_day:每把 key 每天每组的调用数(lib/apiUsage.ts 每 60 秒合并写一次),保留 400 天。
//
// 稳态库上只读:补列先用 PRAGMA 看有没有,没有才 ALTER(lib/db.ts 里那条「初始化器不抢写锁」的纪律)。
function hasColumn(db: DB, table: string, column: string): boolean {
  return (
    db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
  ).some((c) => c.name === column);
}

export function initializeApiPlanSchema(db: DB): void {
  if (!hasColumn(db, "api_keys", "api_plan")) {
    db.prepare("ALTER TABLE api_keys ADD COLUMN api_plan TEXT").run();
  }
  if (!hasColumn(db, "billing_products", "kind")) {
    db.prepare(
      "ALTER TABLE billing_products ADD COLUMN kind TEXT NOT NULL DEFAULT 'membership'",
    ).run();
  }
  if (!hasColumn(db, "billing_products", "api_plan")) {
    db.prepare("ALTER TABLE billing_products ADD COLUMN api_plan TEXT").run();
  }
  if (!hasColumn(db, "billing_orders", "api_plan")) {
    db.prepare("ALTER TABLE billing_orders ADD COLUMN api_plan TEXT").run();
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS billing_api_grants (
      id TEXT PRIMARY KEY,
      owner_user_id INTEGER NOT NULL,
      api_plan TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_key TEXT NOT NULL UNIQUE,
      starts_at INTEGER NOT NULL,
      ends_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      revoked_at INTEGER,
      revoke_reason TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_billing_api_grants_owner ON billing_api_grants(owner_user_id, ends_at);
    CREATE TABLE IF NOT EXISTS api_usage_day (
      key_id INTEGER NOT NULL,
      day TEXT NOT NULL,
      route_group TEXT NOT NULL,
      calls INTEGER NOT NULL,
      PRIMARY KEY (key_id, day, route_group)
    );
    CREATE INDEX IF NOT EXISTS idx_api_usage_day_day ON api_usage_day(day);
  `);
}
