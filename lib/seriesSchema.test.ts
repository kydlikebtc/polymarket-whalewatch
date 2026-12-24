import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDb } from "./db";
import {
  FLOW_BUCKET,
  FLOW_HOUR_BUY_LINES,
  FLOW_HOUR_LAYERS,
  FLOW_HOUR_LINES,
} from "./flowBuckets";
import { FLOW_HOUR_ADDED_COLUMNS, LATEST_ADDED_COLUMNS } from "./seriesSchema";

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
        category TEXT,
        subcategory TEXT,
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

describe("series_flow_hour 补四条线", () => {
  const flowColumns = (db: { prepare: Database.Database["prepare"] }) =>
    (
      db.prepare("PRAGMA table_info(series_flow_hour)").all() as {
        name: string;
      }[]
    ).map((c) => c.name);

  it("补列的单子就是写入端那四条线,后面是 ⑧ 的买入线和两层合计", () => {
    expect(FLOW_HOUR_ADDED_COLUMNS).toEqual([
      ...FLOW_HOUR_LINES.flatMap((l) => [`fills_${l.key}`, `usd_${l.key}`]),
      "buy",
      ...FLOW_HOUR_BUY_LINES.map((k) => `buy_${k}`),
      ...FLOW_HOUR_LAYERS.flatMap((l) => [
        `${l}_fills`,
        `${l}_usd`,
        `${l}_buy`,
      ]),
    ]);
    // 补 ⑧ 的几列时档位号写死了:1–3 是金额三档,4 是聪明钱,5 是新钱包。
    expect([
      FLOW_BUCKET.small,
      FLOW_BUCKET.mid,
      FLOW_BUCKET.large,
      FLOW_BUCKET.smart,
      FLOW_BUCKET.fresh,
    ]).toEqual([1, 2, 3, 4, 5]);
    expect(FLOW_HOUR_LAYERS).toEqual(["smart", "fresh"]);
    // 补 $10,000、$50,000 两条线时按 2、3 档算(seriesSchema.ts 里写死了这两个数)。
    expect([FLOW_BUCKET.mid, FLOW_BUCKET.large]).toEqual([2, 3]);
    expect(FLOW_HOUR_LINES.slice(0, 2).map((l) => l.usd)).toEqual([
      10_000, 50_000,
    ]);
  });

  it("老库:补上四条线;$10,000、$50,000 从 2、3 档补齐,没有这么大的成交是 0,另两条是 NULL", () => {
    const path = tempDbPath();
    const old = new Database(path);
    old.exec(`
      CREATE TABLE series_flow_1h (
        ts INTEGER NOT NULL,
        market_id INTEGER NOT NULL,
        bucket INTEGER NOT NULL,
        buy0 INTEGER NOT NULL,
        sell0 INTEGER NOT NULL,
        buy1 INTEGER NOT NULL,
        sell1 INTEGER NOT NULL,
        n INTEGER NOT NULL,
        PRIMARY KEY (ts, market_id, bucket)
      ) WITHOUT ROWID;
      CREATE TABLE series_flow_hour (
        ts INTEGER PRIMARY KEY,
        through INTEGER NOT NULL,
        fills INTEGER NOT NULL,
        usd INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      -- 3600:一笔 1 档、两笔 2 档(两个市场)、一笔 3 档,另有聪明钱那一层(4 档,不算)。
      INSERT INTO series_flow_1h VALUES (3600, 1, 1, 3000, 0, 0, 0, 1);
      INSERT INTO series_flow_1h VALUES (3600, 1, 2, 12000, 0, 0, 0, 1);
      INSERT INTO series_flow_1h VALUES (3600, 2, 2, 0, 0, 0, 15000, 1);
      INSERT INTO series_flow_1h VALUES (3600, 2, 3, 0, 80000, 0, 0, 1);
      INSERT INTO series_flow_1h VALUES (3600, 2, 4, 0, 80000, 0, 0, 1);
      INSERT INTO series_flow_hour VALUES (3600, 7200, 4, 110000, 7800);
      -- 7200:只有 1 档。
      INSERT INTO series_flow_1h VALUES (7200, 1, 1, 2500, 0, 0, 0, 1);
      INSERT INTO series_flow_hour VALUES (7200, 9000, 1, 2500, 9000);
    `);
    old.close();

    const db = openDb(path);
    try {
      const cols = flowColumns(db);
      for (const name of FLOW_HOUR_ADDED_COLUMNS) expect(cols).toContain(name);
      expect(
        db
          .prepare(
            `SELECT ts, fills, usd, fills_10k, usd_10k, fills_50k, usd_50k,
                    fills_100k, usd_100k, fills_1m, usd_1m
               FROM series_flow_hour ORDER BY ts`,
          )
          .all(),
      ).toEqual([
        {
          ts: 3600,
          fills: 4,
          usd: 110000,
          fills_10k: 3,
          usd_10k: 107000,
          fills_50k: 1,
          usd_50k: 80000,
          fills_100k: null,
          usd_100k: null,
          fills_1m: null,
          usd_1m: null,
        },
        {
          ts: 7200,
          fills: 1,
          usd: 2500,
          fills_10k: 0,
          usd_10k: 0,
          fills_50k: 0,
          usd_50k: 0,
          fills_100k: null,
          usd_100k: null,
          fills_1m: null,
          usd_1m: null,
        },
      ]);
    } finally {
      db.close();
    }
    // 再开一次:列都在了,不再补(补过的数不会被改回 0)。
    const again = openDb(path);
    try {
      expect(
        again
          .prepare("SELECT usd_10k FROM series_flow_hour WHERE ts = 3600")
          .get(),
      ).toEqual({ usd_10k: 107000 });
    } finally {
      again.close();
    }
  });

  it("⑥b 以后的老库:补上 ⑧ 的几列,从逐市场的行一次算齐;没有那一档的小时是 0", () => {
    const path = tempDbPath();
    const old = new Database(path);
    old.exec(`
      CREATE TABLE series_flow_1h (
        ts INTEGER NOT NULL,
        market_id INTEGER NOT NULL,
        bucket INTEGER NOT NULL,
        buy0 INTEGER NOT NULL,
        sell0 INTEGER NOT NULL,
        buy1 INTEGER NOT NULL,
        sell1 INTEGER NOT NULL,
        n INTEGER NOT NULL,
        PRIMARY KEY (ts, market_id, bucket)
      ) WITHOUT ROWID;
      CREATE TABLE series_flow_hour (
        ts INTEGER PRIMARY KEY,
        through INTEGER NOT NULL,
        fills INTEGER NOT NULL,
        usd INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        fills_10k INTEGER, usd_10k INTEGER, fills_50k INTEGER, usd_50k INTEGER,
        fills_100k INTEGER, usd_100k INTEGER, fills_1m INTEGER, usd_1m INTEGER
      );
      -- 3600:1 档买 3,000(市场 1)、卖 2,500(字典外);2 档买 12,000、卖 15,000(第二个
      -- 结果);3 档卖 80,000。聪明钱买 12,000、卖 80,000;新钱包卖 2,500。
      INSERT INTO series_flow_1h VALUES (3600, 1, 1, 3000, 0, 0, 0, 1);
      INSERT INTO series_flow_1h VALUES (3600, 0, 1, 0, 2500, 0, 0, 1);
      INSERT INTO series_flow_1h VALUES (3600, 1, 2, 12000, 0, 0, 0, 1);
      INSERT INTO series_flow_1h VALUES (3600, 2, 2, 0, 0, 0, 15000, 1);
      INSERT INTO series_flow_1h VALUES (3600, 2, 3, 0, 80000, 0, 0, 1);
      INSERT INTO series_flow_1h VALUES (3600, 1, 4, 12000, 0, 0, 0, 1);
      INSERT INTO series_flow_1h VALUES (3600, 2, 4, 0, 80000, 0, 0, 1);
      INSERT INTO series_flow_1h VALUES (3600, 0, 5, 0, 2500, 0, 0, 1);
      INSERT INTO series_flow_hour VALUES
        (3600, 7200, 5, 112500, 7800, 3, 107000, 1, 80000, 0, 0, 0, 0);
      -- 7200:一笔都没有(引擎读全了这一小时,但没有大单)。
      INSERT INTO series_flow_hour VALUES
        (7200, 10800, 0, 0, 11400, 0, 0, 0, 0, 0, 0, 0, 0);
    `);
    old.close();

    const db = openDb(path);
    try {
      expect(
        db
          .prepare(
            `SELECT ts, buy, buy_10k, buy_50k, smart_fills, smart_usd, smart_buy,
                    fresh_fills, fresh_usd, fresh_buy
               FROM series_flow_hour ORDER BY ts`,
          )
          .all(),
      ).toEqual([
        {
          ts: 3600,
          buy: 15000,
          buy_10k: 12000,
          buy_50k: 0,
          smart_fills: 2,
          smart_usd: 92000,
          smart_buy: 12000,
          fresh_fills: 1,
          fresh_usd: 2500,
          fresh_buy: 0,
        },
        {
          ts: 7200,
          buy: 0,
          buy_10k: 0,
          buy_50k: 0,
          smart_fills: 0,
          smart_usd: 0,
          smart_buy: 0,
          fresh_fills: 0,
          fresh_usd: 0,
          fresh_buy: 0,
        },
      ]);
      // ⑥b 的几列不动。
      expect(
        db
          .prepare(
            "SELECT usd_10k, fills_100k FROM series_flow_hour WHERE ts = 3600",
          )
          .get(),
      ).toEqual({ usd_10k: 107000, fills_100k: 0 });
    } finally {
      db.close();
    }
  });

  it("新库:建表语句里就有这几列,排在最后", () => {
    const db = openDb(":memory:");
    try {
      const cols = flowColumns(db);
      expect(cols.slice(-FLOW_HOUR_ADDED_COLUMNS.length)).toEqual([
        ...FLOW_HOUR_ADDED_COLUMNS,
      ]);
    } finally {
      db.close();
    }
  });
});
