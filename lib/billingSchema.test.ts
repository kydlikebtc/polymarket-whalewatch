import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { openDb, type DB } from "./db";
import { initializeBillingSchema } from "./billingSchema";
import { upsertUserByTgChat } from "./users";

// Same contract as lib/identitySchema.test.ts: openDb runs initializeBillingSchema on
// every API request and engine tick, so on a steady-state database it must not touch
// the WAL write lock — neither through INSERT OR IGNORE … SELECT (which takes the lock
// even when it ends up inserting nothing) nor through BEGIN IMMEDIATE (which takes it
// up front by definition). Behind another writer either one waits out the 5 s busy
// timeout and throws SQLITE_BUSY.
// > better-sqlite3's 5 s busy timeout, so a failure surfaces as SQLITE_BUSY rather
// than as a vitest timeout.
const LOCK_TIMEOUT = 15_000;
const NOW = 1_800_000_000;
const DAY = 86_400;

const cleanups: (() => void)[] = [];
afterEach(() => { for (const fn of cleanups.splice(0).reverse()) fn(); });

function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "billing-schema-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "t.sqlite");
}
function track<T extends { close(): unknown }>(db: T): T {
  cleanups.push(() => { try { db.close(); } catch { /* already closed */ } });
  return db;
}
/** A second connection holding the WAL write lock, like a concurrent engine tick. */
function holdWriteLock(path: string): void {
  const holder = track(new Database(path));
  holder.exec("BEGIN IMMEDIATE");
  cleanups.push(() => { if (holder.inTransaction) holder.exec("ROLLBACK"); });
}
/** Legacy membership lives on users.plan / plan_until; the baseline backfill copies it once. */
function setLegacyPlan(db: DB, userId: number, plan: string, planUntil: number | null): void {
  db.prepare("UPDATE users SET plan = ?, plan_until = ? WHERE id = ?").run(plan, planUntil, userId);
}
/** One paid user, opened a second time so every lazy per-open backfill has reached steady state. */
function steadyStateDb(): { path: string; userId: number } {
  const path = tempDbPath();
  const first = openDb(path);
  const userId = upsertUserByTgChat(first, { chatId: "918273645", username: "alice" }, NOW).id;
  setLegacyPlan(first, userId, "paid", NOW + 10 * DAY);
  first.close();
  openDb(path).close();
  return { path, userId };
}
function insertLegacyOrder(db: DB, ownerUserId: number, requestId: string): string {
  const id = `order-${requestId}`;
  db.prepare(`INSERT INTO billing_orders (id, owner_user_id, request_id, product_id, product_name, plan, duration_days,
      amount_minor, currency, currency_decimals, provider, billing_mode, created_at, expires_at)
    VALUES (?, ?, ?, 'member', 'Member', 'paid', 30, 100, 'usd', 2, 'manual', 'prepaid', ?, ?)`)
    .run(id, ownerUserId, requestId, NOW, NOW + 2 * DAY);
  return id;
}

describe("billing backfills run only when a row is actually missing", () => {
  it("initializeBillingSchema stays read-only once every order has a request row and every user has a baseline", () => {
    const { path } = steadyStateDb();
    const db = track(openDb(path));
    holdWriteLock(path);
    expect(() => initializeBillingSchema(db)).not.toThrow();
  }, LOCK_TIMEOUT);

  it("still backfills billing_order_requests for an order that predates the request table", () => {
    const { path, userId } = steadyStateDb();
    const first = openDb(path);
    const orderId = insertLegacyOrder(first, userId, "legacy-request");
    first.close();
    const db = track(openDb(path));
    expect(db.prepare("SELECT owner_user_id, request_id, order_id FROM billing_order_requests").all())
      .toEqual([{ owner_user_id: userId, request_id: "legacy-request", order_id: orderId }]);
  });

  it("still writes a fixed membership baseline for a user that lacks one", () => {
    const { path } = steadyStateDb();
    const first = openDb(path);
    const late = upsertUserByTgChat(first, { chatId: "2", username: "late" }, NOW);
    setLegacyPlan(first, late.id, "paid", NOW + 10 * DAY);
    expect(first.prepare("SELECT 1 FROM billing_membership_state WHERE owner_user_id = ?").get(late.id)).toBeUndefined();
    first.close();
    const db = track(openDb(path));
    expect(db.prepare("SELECT projected_plan, projected_until FROM billing_membership_state WHERE owner_user_id = ?").get(late.id))
      .toEqual({ projected_plan: "paid", projected_until: NOW + 10 * DAY });
    expect(db.prepare("SELECT plan, source_type FROM billing_membership_grants WHERE owner_user_id = ?").all(late.id))
      .toEqual([{ plan: "paid", source_type: "baseline" }]);
  });

  it("never regenerates a baseline once it exists, even if the legacy plan changes later", () => {
    const { path, userId } = steadyStateDb();
    const first = openDb(path);
    setLegacyPlan(first, userId, "free", null);
    first.close();
    const db = track(openDb(path));
    expect(db.prepare("SELECT projected_plan, projected_until FROM billing_membership_state WHERE owner_user_id = ?").get(userId))
      .toEqual({ projected_plan: "paid", projected_until: NOW + 10 * DAY });
  });
});
