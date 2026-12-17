import { describe, expect, it, vi } from "vitest";
import { openDb } from "../db";
import { initializeUpdownSchema } from "./schema";

const columnsOf = (db: ReturnType<typeof openDb>, table: string): string[] =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);

describe("updown schema", () => {
  it("openDb 建出四张表,重复 openDb 幂等", () => {
    const db = openDb(":memory:");
    const names = (
      db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'updown_%' ORDER BY name").all() as { name: string }[]
    ).map((r) => r.name);
    expect(names).toEqual(["updown_cycles", "updown_daily", "updown_markets", "updown_sessions"]);
    expect(() => openDb(":memory:")).not.toThrow();
    db.close();
  });

  it("updown_cycles 对 (condition_id, variant) 唯一", () => {
    const db = openDb(":memory:");
    const ins = db.prepare(
      "INSERT OR IGNORE INTO updown_cycles (condition_id, variant, coin, duration, window_start, notional, shares, created_at) VALUES ('c1','stop10_keep','btc','5m',0,20,20,0)",
    );
    expect(ins.run().changes).toBe(1);
    expect(ins.run().changes).toBe(0);
    db.close();
  });

  it("同一连接上重跑 initializeUpdownSchema:不抛,已有行还在", () => {
    // 两个 :memory: 是互不相干的库;只有在已建表的同一连接上重跑 DDL 才钉得住 IF NOT EXISTS。
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO updown_cycles (condition_id, variant, coin, duration, window_start, notional, shares, created_at) VALUES ('c1','stop10_keep','btc','5m',0,20,20,0)",
    ).run();
    expect(() => initializeUpdownSchema(db)).not.toThrow();
    const n = (db.prepare("SELECT COUNT(*) AS n FROM updown_cycles WHERE condition_id = 'c1' AND variant = 'stop10_keep'").get() as { n: number }).n;
    expect(n).toBe(1);
    db.close();
  });

  it("新库建表就带 path_gz(路径 gzip)、不带 path_json,会话表带 errors / skipped / condition_id / last_close,不走补列", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const db = openDb(":memory:");
    expect(columnsOf(db, "updown_markets")).toContain("path_gz");
    expect(columnsOf(db, "updown_markets")).not.toContain("path_json");
    expect(columnsOf(db, "updown_sessions")).toEqual(expect.arrayContaining(["errors", "skipped", "condition_id", "last_close", "seq_gaps", "seq_stale", "resync_ms"]));
    expect(log.mock.calls.filter(([m]) => String(m).includes("added missing column"))).toEqual([]);
    log.mockRestore();
    db.close();
  });

  it("线上已有的库(会话表有 errors / skipped、没有 condition_id / last_close):补两列(加上后来的三列盘口编号计数),旧行读出 NULL,重跑幂等", () => {
    const db = openDb(":memory:");
    // e25f0a0 线上的会话表:每个 5 分钟窗口一条连接,没有市场列
    db.exec(`DROP TABLE updown_sessions;
      CREATE TABLE updown_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT, window_start INTEGER NOT NULL, opened_at INTEGER NOT NULL,
        closed_at INTEGER, assets INTEGER NOT NULL, msgs INTEGER NOT NULL DEFAULT 0,
        reconnects INTEGER NOT NULL DEFAULT 0, downtime_ms INTEGER NOT NULL DEFAULT 0, error TEXT,
        errors INTEGER NOT NULL DEFAULT 0, skipped INTEGER NOT NULL DEFAULT 0
      );`);
    db.prepare(
      "INSERT INTO updown_sessions (window_start, opened_at, closed_at, assets, msgs, reconnects, downtime_ms) VALUES (1800000000, 1799999970, 1800000330, 32, 750000, 9, 8200)",
    ).run();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    initializeUpdownSchema(db);
    initializeUpdownSchema(db);
    const cols = columnsOf(db, "updown_sessions");
    expect(cols.filter((c) => c === "condition_id" || c === "last_close")).toEqual(["condition_id", "last_close"]);
    expect(db.prepare("SELECT assets, msgs, reconnects, downtime_ms, condition_id, last_close FROM updown_sessions").get()).toEqual({
      assets: 32, msgs: 750000, reconnects: 9, downtime_ms: 8200, condition_id: null, last_close: null,
    });
    expect(log.mock.calls.map(([m]) => String(m)).filter((m) => m.includes("added missing column"))).toEqual([
      "[updown] schema: added missing column updown_sessions.condition_id (table predates it)",
      "[updown] schema: added missing column updown_sessions.last_close (table predates it)",
      "[updown] schema: added missing column updown_sessions.seq_gaps (table predates it)",
      "[updown] schema: added missing column updown_sessions.seq_stale (table predates it)",
      "[updown] schema: added missing column updown_sessions.resync_ms (table predates it)",
    ]);
    log.mockRestore();
    db.close();
  });

  it("本分支早期建的 dev 库(updown_markets 只有 path_json):补 path_gz 列一次,重跑幂等,从不删列,已有行原样", () => {
    const db = openDb(":memory:");
    // 换成旧版建表语句(当时的列,含 path_json、不含 path_gz)
    db.exec(`DROP TABLE updown_markets;
      CREATE TABLE updown_markets (
        condition_id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, coin TEXT NOT NULL, duration TEXT NOT NULL,
        window_start INTEGER NOT NULL, window_end INTEGER NOT NULL, up_token TEXT NOT NULL, down_token TEXT NOT NULL,
        fees_enabled INTEGER NOT NULL DEFAULT 0, fee_json TEXT, status TEXT NOT NULL DEFAULT 'upcoming',
        winner INTEGER, downtime_sec REAL NOT NULL DEFAULT 0, msg_count INTEGER NOT NULL DEFAULT 0,
        path_json TEXT, resolved_at INTEGER, discovered_at INTEGER NOT NULL
      );`);
    db.prepare(
      `INSERT INTO updown_markets (condition_id, slug, coin, duration, window_start, window_end, up_token, down_token, path_json, discovered_at)
       VALUES ('c1', 'btc-updown-5m-1800000000', 'btc', '5m', 1800000000, 1800000300, 'u', 'd', '{"v":1}', 1)`,
    ).run();
    expect(columnsOf(db, "updown_markets")).not.toContain("path_gz");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    initializeUpdownSchema(db);
    initializeUpdownSchema(db);
    const cols = columnsOf(db, "updown_markets");
    expect(cols.filter((c) => c === "path_gz")).toHaveLength(1);
    expect(cols).toContain("path_json"); // 从不删列
    expect(db.prepare("SELECT condition_id, path_json, path_gz FROM updown_markets").all()).toEqual([
      { condition_id: "c1", path_json: '{"v":1}', path_gz: null },
    ]);
    expect(log.mock.calls.map(([m]) => String(m)).filter((m) => m.includes("added missing column"))).toEqual([
      "[updown] schema: added missing column updown_markets.path_gz (table predates it)",
    ]);
    log.mockRestore();
    db.close();
  });

  it("本分支早期建的 dev 库(updown_sessions 没有 errors / skipped,也没有后加的 condition_id / last_close):逐列补齐,旧行读出 0 / NULL,重跑幂等", () => {
    const db = openDb(":memory:");
    db.exec(`DROP TABLE updown_sessions;
      CREATE TABLE updown_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT, window_start INTEGER NOT NULL, opened_at INTEGER NOT NULL,
        closed_at INTEGER, assets INTEGER NOT NULL, msgs INTEGER NOT NULL DEFAULT 0,
        reconnects INTEGER NOT NULL DEFAULT 0, downtime_ms INTEGER NOT NULL DEFAULT 0, error TEXT
      );`);
    db.prepare(
      "INSERT INTO updown_sessions (window_start, opened_at, closed_at, assets, msgs) VALUES (1800000000, 1799999970, 1800000330, 32, 1234)",
    ).run();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    initializeUpdownSchema(db);
    initializeUpdownSchema(db);
    expect(columnsOf(db, "updown_sessions").filter((c) => c === "errors" || c === "skipped")).toEqual(["errors", "skipped"]);
    expect(db.prepare("SELECT msgs, errors, skipped, condition_id, last_close FROM updown_sessions").get()).toEqual({
      msgs: 1234, errors: 0, skipped: 0, condition_id: null, last_close: null,
    });
    expect(log.mock.calls.map(([m]) => String(m)).filter((m) => m.includes("added missing column"))).toEqual([
      "[updown] schema: added missing column updown_sessions.errors (table predates it)",
      "[updown] schema: added missing column updown_sessions.skipped (table predates it)",
      "[updown] schema: added missing column updown_sessions.condition_id (table predates it)",
      "[updown] schema: added missing column updown_sessions.last_close (table predates it)",
      "[updown] schema: added missing column updown_sessions.seq_gaps (table predates it)",
      "[updown] schema: added missing column updown_sessions.seq_stale (table predates it)",
      "[updown] schema: added missing column updown_sessions.resync_ms (table predates it)",
    ]);
    log.mockRestore();
    db.close();
  });

  it("新库建表就带 trigger_offset_sec 与回填用的部分索引:不走补列、不打回填日志", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const db = openDb(":memory:");
    expect(columnsOf(db, "updown_cycles")).toContain("trigger_offset_sec");
    const idx = db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_updown_cycles_offset_backfill'")
      .get() as { sql: string } | undefined;
    expect(idx?.sql).toMatch(/WHERE trigger_offset_sec IS NULL AND triggers_json != '\[\]'/);
    expect(log.mock.calls.map(([m]) => String(m)).filter((m) => m.includes("trigger_offset_sec"))).toEqual([]);
    log.mockRestore();
    db.close();
  });

  it("线上已有的库(updown_cycles 没有 trigger_offset_sec):补列并从 triggers_json 回填旧行,补列 / 回填各一行日志;重跑幂等、不再打回填日志", () => {
    const db = openDb(":memory:");
    // 2026-10-14 之前的轮表:没有 trigger_offset_sec
    db.exec(`DROP TABLE updown_cycles;
      CREATE TABLE updown_cycles (
        id INTEGER PRIMARY KEY AUTOINCREMENT, condition_id TEXT NOT NULL, variant TEXT NOT NULL,
        coin TEXT NOT NULL, duration TEXT NOT NULL, window_start INTEGER NOT NULL,
        notional REAL NOT NULL, shares REAL NOT NULL, status TEXT NOT NULL DEFAULT 'armed',
        fills_json TEXT NOT NULL DEFAULT '[]', triggers_json TEXT NOT NULL DEFAULT '[]',
        up_sold REAL NOT NULL DEFAULT 0, down_sold REAL NOT NULL DEFAULT 0, proceeds REAL NOT NULL DEFAULT 0,
        fee_usd REAL, fee_known INTEGER NOT NULL DEFAULT 1, slippage_usd REAL NOT NULL DEFAULT 0,
        redeem_usd REAL, pnl_gross REAL, pnl_net REAL, scenario TEXT, flags_json TEXT NOT NULL DEFAULT '[]',
        void_reason TEXT, created_at INTEGER NOT NULL, settled_at INTEGER,
        UNIQUE(condition_id, variant)
      );`);
    const T0 = 1_800_000_000;
    const ins = db.prepare(
      "INSERT INTO updown_cycles (condition_id, variant, coin, duration, window_start, notional, shares, status, triggers_json, created_at) VALUES (?, 'stop10_keep', 'btc', '5m', ?, 20, 20, ?, ?, 0)",
    );
    const trig = (...xs: [string, number][]) => JSON.stringify(xs.map(([side, sec]) => ({ side, tsMs: Math.round((T0 + sec) * 1000) })));
    ins.run("c-loser", T0, "settled", trig(["down", 261.321]));
    ins.run("c-both", T0, "settled", trig(["up", 12.5], ["down", 250])); // 两边:取首个(按时间升序落库)
    ins.run("c-void", T0, "void", trig(["up", 0.999])); // 剔除轮照样回填(落库的触发是事实)
    ins.run("c-none", T0, "settled", "[]");
    ins.run("c-bad", T0, "settled", "not json"); // 坏 JSON:跳过,不能让 openDb 抛错
    ins.run("c-notime", T0, "settled", '[{"side":"up"}]'); // 缺 tsMs:跳过
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    initializeUpdownSchema(db);
    initializeUpdownSchema(db);
    const offsets = Object.fromEntries(
      (db.prepare("SELECT condition_id, trigger_offset_sec FROM updown_cycles").all() as { condition_id: string; trigger_offset_sec: number | null }[]).map(
        (r) => [r.condition_id, r.trigger_offset_sec],
      ),
    );
    expect(offsets).toEqual({ "c-loser": 261.321, "c-both": 12.5, "c-void": 0.999, "c-none": null, "c-bad": null, "c-notime": null });
    expect(log.mock.calls.map(([m]) => String(m)).filter((m) => m.includes("trigger_offset_sec"))).toEqual([
      "[updown] schema: added missing column updown_cycles.trigger_offset_sec (table predates it)",
      "[updown] schema: backfilled trigger_offset_sec for 3 cycles",
    ]);
    log.mockRestore();
    db.close();
  });

  it("唯一键是 (condition_id, variant) 复合:同市场换变体、同变体换市场都能插,完全重复才被忽略", () => {
    const db = openDb(":memory:");
    const ins = db.prepare(
      "INSERT OR IGNORE INTO updown_cycles (condition_id, variant, coin, duration, window_start, notional, shares, created_at) VALUES (?, ?, 'btc', '5m', 0, 20, 20, 0)",
    );
    expect(ins.run("c1", "stop10_keep").changes).toBe(1);
    expect(ins.run("c1", "stop05_keep").changes).toBe(1);
    expect(ins.run("c2", "stop10_keep").changes).toBe(1);
    expect(ins.run("c1", "stop10_keep").changes).toBe(0);
    db.close();
  });
});
