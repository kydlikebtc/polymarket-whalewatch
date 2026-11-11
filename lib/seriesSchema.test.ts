import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDb } from "./db";
import { LATEST_ADDED_COLUMNS } from "./seriesSchema";

// 行情序列那几张表的建表和补列(lib/seriesSchema.ts)。openDb 每个请求、每个 tick 都跑一遍,
// 所以稳态下它必须只读:别的连接正拿着写锁时,打开库不能等满 busy 超时再抛 SQLITE_BUSY
// (lib/db.ts 里那条规矩,identitySchema / billingSchema 的测试守的是同一条线)。

const LOCK_TIMEOUT = 15_000;

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const fn of cleanups.splice(0).reverse()) fn();
});

function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "series-schema-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "t.sqlite");
}

const columns = (db: { prepare: Database.Database["prepare"] }) =>
  (
    db.prepare("PRAGMA table_info(market_latest)").all() as { name: string }[]
  ).map((c) => c.name);

describe("market_latest 补列", () => {
  it("第三期 ④ 以前的老库:补上 token 和盘口几列,原来的行和值不动", () => {
    const path = tempDbPath();
    // 老库:market_latest 只有第一期那几列(这里只建用得到的几列,够看补列了)。
    const old = new Database(path);
    old.exec(`
      CREATE TABLE market_latest (
        condition_id TEXT PRIMARY KEY,
        market_id INTEGER,
        rank INTEGER NOT NULL,
        seen_at INTEGER NOT NULL,
        price REAL
      );
      INSERT INTO market_latest (condition_id, market_id, rank, seen_at, price)
      VALUES ('0xabc', 7, 1, 1000, 0.95);
    `);
    old.close();

    const db = openDb(path);
    try {
      const cols = columns(db);
      for (const [name] of LATEST_ADDED_COLUMNS) expect(cols).toContain(name);
      expect(
        db
          .prepare(
            "SELECT condition_id, price, token0, book_at FROM market_latest",
          )
          .all(),
      ).toEqual([
        { condition_id: "0xabc", price: 0.95, token0: null, book_at: null },
      ]);
    } finally {
      db.close();
    }
  });

  it("新库:建表语句里就有这几列,和补列的单子一致", () => {
    const db = openDb(":memory:");
    try {
      const cols = columns(db);
      expect(cols.slice(-LATEST_ADDED_COLUMNS.length)).toEqual(
        LATEST_ADDED_COLUMNS.map(([name]) => name),
      );
      expect(
        db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'neg_risk_sum'",
          )
          .get(),
      ).toEqual({ name: "neg_risk_sum" });
    } finally {
      db.close();
    }
  });

  it(
    "稳态:别的连接拿着写锁时打开库不抛错(补列只在缺列时才写)",
    () => {
      const path = tempDbPath();
      openDb(path).close();
      const holder = new Database(path);
      holder.exec("BEGIN IMMEDIATE");
      cleanups.push(() => {
        if (holder.inTransaction) holder.exec("ROLLBACK");
        holder.close();
      });
      const db = openDb(path);
      db.close();
    },
    LOCK_TIMEOUT,
  );
});
