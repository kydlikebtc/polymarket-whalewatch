import { existsSync, mkdirSync, rmSync } from "fs";
import path from "path";
import Database from "better-sqlite3";
import { openDb } from "../db";
import { demoDbPath, DEMO_MARKER } from "./mode";
import { installOfflineFetch } from "./offlineFetch";
import { seedDemo, tickDemo } from "./seed";
import type { DemoSource } from "./upstream";

const TICK_MS = 60_000;
/** Rebuild once the seeded week has slid this far into the past. */
const RESEED_AFTER_SEC = 12 * 3_600;

let started = false;
let live: DemoSource | null = null;

/** Read-only on purpose: a file that turns out not to be ours stays untouched. */
function isDemoDb(file: string): boolean {
  let db: Database.Database | null = null;
  try {
    db = new Database(file, { readonly: true });
    return (
      db.prepare("SELECT 1 FROM config WHERE key = ?").get(DEMO_MARKER) != null
    );
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

/**
 * Creates the demo database from scratch and returns it open. Whatever an
 * earlier demo left behind is replaced; a file without the demo marker is not
 * a demo and is left alone.
 */
export function buildDemoDb(file: string, nowSec: number): DemoSource {
  mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  if (existsSync(file)) {
    if (!isDemoDb(file))
      throw new Error(
        `[demo] ${file} exists and is not a demo database. Move it away or point DASH_DB at another directory.`,
      );
    for (const suffix of ["", "-wal", "-shm"])
      rmSync(file + suffix, { force: true });
  }
  const db = openDb(file);
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    DEMO_MARKER,
    String(nowSec),
  );
  return { db, world: seedDemo(db, nowSec) };
}

/** Called from instrumentation.ts instead of the engine when WHALEWATCH_DEMO=1. */
export function startDemo(): void {
  if (started) return;
  started = true;
  const file = demoDbPath();
  installOfflineFetch(() => live);

  const now = () => Math.floor(Date.now() / 1000);
  const t0 = Date.now();
  live = buildDemoDb(file, now());
  console.log(
    `[demo] ${file} filled with invented markets, wallets and trades in ${Date.now() - t0} ms. ` +
      "The engine is off and nothing is sent anywhere. Remove WHALEWATCH_DEMO to record real data.",
  );
  setInterval(() => {
    try {
      if (!live) return;
      if (now() - live.world.nowSec > RESEED_AFTER_SEC) {
        const old = live.db;
        live = buildDemoDb(file, now());
        old.close();
      } else {
        tickDemo(live.db, live.world, now());
      }
    } catch (e) {
      console.error("[demo] tick failed:", e);
    }
  }, TICK_MS).unref();
}
