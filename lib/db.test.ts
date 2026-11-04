import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { openDb } from "./db";
describe("openDb", () => {
  it("creates the seen_trades table", () => {
    const db = openDb(":memory:");
    const row = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='seen_trades'",
      )
      .get();
    expect(row).toBeTruthy();
  });

  it("creates x_posts with a UNIQUE (kind, dedup_key) claim index", () => {
    const db = openDb(":memory:");
    const table = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='x_posts'",
      )
      .get();
    expect(table).toBeTruthy();
    const ins = db.prepare(
      "INSERT OR IGNORE INTO x_posts (kind, dedup_key, text, est_cost_usd, status, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    );
    // 与 alerts 的 (type, dedup_key) 同构:INSERT OR IGNORE 即跨进程 claim 锁。
    expect(ins.run("whale", "k1", "t", 0.015, "claimed", 1).changes).toBe(1);
    expect(ins.run("whale", "k1", "t", 0.015, "claimed", 2).changes).toBe(0);
    expect(ins.run("pregame", "k1", "t", 0.015, "claimed", 3).changes).toBe(1);
  });

  it("purges wallet_age exactly once via the version marker (poisoned-cache repair)", () => {
    const dir = mkdtempSync(join(tmpdir(), "whaledb-"));
    const path = join(dir, "t.sqlite");
    try {
      // Simulate a pre-v2 database: a cached row but no version marker.
      const db1 = openDb(path);
      db1
        .prepare(
          "INSERT INTO wallet_age (wallet, first_ts, fetched_at) VALUES ('0xa', 1, 1)",
        )
        .run();
      db1.prepare("DELETE FROM config WHERE key = 'wallet_age_v'").run();
      db1.close();

      // Reopen: marker missing → purge runs.
      const db2 = openDb(path);
      const afterPurge = db2
        .prepare("SELECT COUNT(*) AS c FROM wallet_age")
        .get() as { c: number };
      expect(afterPurge.c).toBe(0);
      db2
        .prepare(
          "INSERT INTO wallet_age (wallet, first_ts, fetched_at) VALUES ('0xb', 2, 2)",
        )
        .run();
      db2.close();

      // Reopen again: marker present → cache preserved.
      const db3 = openDb(path);
      const preserved = db3
        .prepare("SELECT COUNT(*) AS c FROM wallet_age")
        .get() as { c: number };
      expect(preserved.c).toBe(1);
      db3.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("purges wallet_stats + the seed marker on the wallet_stats_v bump, exactly once", () => {
    const dir = mkdtempSync(join(tmpdir(), "whaledb-"));
    const path = join(dir, "t.sqlite");
    try {
      // Simulate a pre-v3 database: a cached (survivorship/truncation-biased)
      // wallet_stats row, a claimed seed-day marker, and the v2 version marker.
      const db1 = openDb(path);
      db1
        .prepare(
          "INSERT INTO wallet_stats (wallet, win_rate, realized_pnl, roi, settled_count, truncated, fetched_at) VALUES ('0xa', 1, 22960000, 2, 400, 1, 1)",
        )
        .run();
      // A manually-whitelisted smart_wallets row carrying the old biased
      // closed-sum in realized_pnl (now mislabeled as netPnl).
      db1
        .prepare(
          "INSERT INTO smart_wallets (address, score, realized_pnl, win_rate, is_whitelist, updated_at) VALUES ('0xw', 80, 22960000, 1, 1, 1)",
        )
        .run();
      db1
        .prepare(
          "INSERT OR REPLACE INTO config (key, value) VALUES ('smart_seed_last_day', '2026-07-01')",
        )
        .run();
      db1
        .prepare(
          "INSERT OR REPLACE INTO config (key, value) VALUES ('wallet_stats_v', '2')",
        )
        .run();
      db1.close();

      // Reopen: v2 marker → purge the biased cache and clear the seed marker so
      // the whitelist re-scores on the next engine cycle.
      const db2 = openDb(path);
      expect(
        (
          db2.prepare("SELECT COUNT(*) AS c FROM wallet_stats").get() as {
            c: number;
          }
        ).c,
      ).toBe(0);
      // smart_wallets: stale net value nulled, but the manual whitelist flag kept.
      const w = db2
        .prepare(
          "SELECT realized_pnl, is_whitelist FROM smart_wallets WHERE address = '0xw'",
        )
        .get() as { realized_pnl: number | null; is_whitelist: number };
      expect(w.realized_pnl).toBeNull();
      expect(w.is_whitelist).toBe(1);
      expect(
        db2
          .prepare("SELECT value FROM config WHERE key = 'smart_seed_last_day'")
          .get(),
      ).toBeUndefined();
      expect(
        (
          db2
            .prepare("SELECT value FROM config WHERE key = 'wallet_stats_v'")
            .get() as { value: string }
        ).value,
      ).toBe("5");
      // Re-cache a row, reopen: marker present → cache preserved (runs once).
      db2
        .prepare(
          "INSERT INTO wallet_stats (wallet, win_rate, realized_pnl, roi, settled_count, truncated, fetched_at) VALUES ('0xb', 1, 5, 1, 3, 0, 1)",
        )
        .run();
      db2.close();
      const db3 = openDb(path);
      expect(
        (
          db3.prepare("SELECT COUNT(*) AS c FROM wallet_stats").get() as {
            c: number;
          }
        ).c,
      ).toBe(1);
      db3.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("runs the alerts dedup sweep exactly once via the version marker", () => {
    const dir = mkdtempSync(join(tmpdir(), "whaledb-"));
    const path = join(dir, "t.sqlite");
    try {
      // Simulate a pre-index database: index dropped (duplicates possible
      // again), no marker.
      const db1 = openDb(path);
      db1.prepare("DROP INDEX idx_alerts_type_dedup").run();
      db1.prepare("DELETE FROM config WHERE key = 'alerts_dedup_v'").run();
      const ins1 = db1.prepare(
        "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, '{}', ?)",
      );
      ins1.run("large", "dup", 1);
      ins1.run("large", "dup", 2);
      ins1.run("large", "solo", 3);
      db1.close();

      // Reopen: marker missing → sweep collapses the duplicate group to its
      // oldest row and writes the marker.
      const db2 = openDb(path);
      const rows = db2
        .prepare("SELECT dedup_key, created_at FROM alerts ORDER BY created_at")
        .all();
      expect(rows).toEqual([
        { dedup_key: "dup", created_at: 1 },
        { dedup_key: "solo", created_at: 3 },
      ]);
      const marker = db2
        .prepare("SELECT value FROM config WHERE key = 'alerts_dedup_v'")
        .get() as { value: string };
      expect(marker.value).toBe("1");
      db2.close();

      // Marker present → the sweep must be SKIPPED (that's the whole point:
      // per-request openDb callers no longer pay a table-scan write). Plant
      // duplicates again with the index dropped: an ungated sweep would
      // silently heal them, so the gated openDb instead trips on recreating
      // the unique index — proof no DELETE ran.
      const db3 = openDb(path);
      db3.prepare("DROP INDEX idx_alerts_type_dedup").run();
      const ins3 = db3.prepare(
        "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, '{}', ?)",
      );
      ins3.run("large", "dup2", 10);
      ins3.run("large", "dup2", 11);
      db3.close();
      expect(() => openDb(path)).toThrow(/UNIQUE/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rescores cached settled outcomes vs the fill price exactly once (outcome_won_v marker)", () => {
    const dir = mkdtempSync(join(tmpdir(), "whaledb-"));
    const path = join(dir, "t.sqlite");
    try {
      // Simulate a pre-v2 database: cached verdicts but no version marker.
      const db1 = openDb(path);
      const insAlert = db1.prepare(
        "INSERT INTO alerts (id, type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?, 1)",
      );
      const insOut = db1.prepare(
        "INSERT INTO alert_outcomes (alert_id, resolved, resolution_price, won, checked_at) VALUES (?, 1, ?, ?, 1)",
      );
      // BUY@0.9 settling 0.6 — a 0.3/share loss the old 0.5-divider cached as won.
      insAlert.run(
        1,
        "large",
        "k1",
        JSON.stringify({ side: "BUY", price: 0.9 }),
      );
      insOut.run(1, 0.6, 1);
      // Standard 0/1 settlement — already correct, must stay untouched.
      insAlert.run(
        2,
        "large",
        "k2",
        JSON.stringify({ side: "BUY", price: 0.6 }),
      );
      insOut.run(2, 1, 1);
      // Payload the rescorer can't read (pre-upgrade consensus) — left as-is.
      insAlert.run(3, "consensus", "k3", JSON.stringify({ title: "M" }));
      insOut.run(3, 1, 0);
      db1.prepare("DELETE FROM config WHERE key = 'outcome_won_v'").run();
      db1.close();

      // Reopen: marker missing → backfill rescores from resolution_price + fill.
      const db2 = openDb(path);
      const won = (db: ReturnType<typeof openDb>, id: number) =>
        (
          db
            .prepare("SELECT won FROM alert_outcomes WHERE alert_id = ?")
            .get(id) as { won: number | null }
        ).won;
      expect(won(db2, 1)).toBe(0); // corrected: real loss
      expect(won(db2, 2)).toBe(1); // untouched: was already right
      expect(won(db2, 3)).toBe(0); // unreadable payload skipped
      // Marker present → flip a verdict by hand and reopen: must NOT re-run.
      db2.prepare("UPDATE alert_outcomes SET won = 1 WHERE alert_id = 1").run();
      db2.close();
      const db3 = openDb(path);
      expect(won(db3, 1)).toBe(1);
      db3.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("creates the discovery tables (wallet_candidates, early_winner_scans)", () => {
    const db = openDb(":memory:");
    for (const name of ["wallet_candidates", "early_winner_scans"]) {
      const row = db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name = ?",
        )
        .get(name);
      expect(row, name).toBeTruthy();
    }
    // Evidence rows are idempotent per (address, channel, market): the same
    // wallet re-appearing in the same market must not inflate its recurrence.
    const ins = db.prepare(
      `INSERT OR IGNORE INTO wallet_candidates
       (address, channel, condition_id, evidence_ts, usd, price, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    ins.run("0xa", "echo", "0xc1", 100, 5000, 0.4, "n", 100);
    ins.run("0xa", "echo", "0xc1", 200, 9000, 0.5, "n2", 200);
    const n = (
      db.prepare("SELECT COUNT(*) AS c FROM wallet_candidates").get() as {
        c: number;
      }
    ).c;
    expect(n).toBe(1);
  });

  it("adds economic_pnl to an existing wallet_stats table and keeps the cached rows", () => {
    const dir = mkdtempSync(join(tmpdir(), "whaledb-"));
    const path = join(dir, "t.sqlite");
    try {
      // A current database from before the column: open it once (schema at the
      // present wallet_stats_v, so no purge), cache a row, drop the column.
      const before = openDb(path);
      before
        .prepare(
          `INSERT INTO wallet_stats (wallet, win_rate, realized_pnl, roi, settled_count, truncated, markets_traded, fetched_at)
           VALUES ('0xaaa', 0.6, 1000, 0.2, 10, 0, 20, 1000)`,
        )
        .run();
      before.prepare("ALTER TABLE wallet_stats DROP COLUMN economic_pnl").run();
      before.close();

      const db = openDb(path);
      const cols = (
        db.prepare("PRAGMA table_info(wallet_stats)").all() as {
          name: string;
        }[]
      ).map((c) => c.name);
      expect(cols).toContain("economic_pnl");
      // No version bump: the cached row survives and reads NULL (unknown)
      // until its next refresh.
      expect(
        db
          .prepare(
            "SELECT realized_pnl, economic_pnl FROM wallet_stats WHERE wallet = '0xaaa'",
          )
          .get(),
      ).toEqual({ realized_pnl: 1000, economic_pnl: null });
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("adds confirmed_at to smart_position_moves and marks the exits already there as confirmed at their own snapshot", () => {
    const dir = mkdtempSync(join(tmpdir(), "whaledb-"));
    const path = join(dir, "t.sqlite");
    try {
      // A database from before the column (N1, 2026-11-04): one exit, one add.
      const before = openDb(path);
      before
        .prepare(
          `INSERT INTO smart_position_moves (ts, prev_ts, wallet, condition_id, outcome_index, kind, size_before, size_after, cost_before, cost_after, usd)
           VALUES (5000, 1400, '0xaaa', '0xm1', 0, 'exit', 10, 0, 5, 0, 4000), (5000, 1400, '0xaaa', '0xm2', 0, 'add', 10, 20, 5, 10, 4000)`,
        )
        .run();
      before.prepare("ALTER TABLE smart_position_moves DROP COLUMN confirmed_at").run();
      before.close();

      const db = openDb(path);
      // The old exit must not look "just confirmed" to the next notification round.
      expect(
        db
          .prepare("SELECT condition_id, kind, confirmed_at FROM smart_position_moves ORDER BY condition_id")
          .all(),
      ).toEqual([
        { condition_id: "0xm1", kind: "exit", confirmed_at: 5000 },
        { condition_id: "0xm2", kind: "add", confirmed_at: null },
      ]);
      // A second open does not run the backfill again.
      db.prepare("UPDATE smart_position_moves SET confirmed_at = NULL").run();
      db.close();
      const again = openDb(path);
      expect(
        again.prepare("SELECT COUNT(*) AS n FROM smart_position_moves WHERE confirmed_at IS NOT NULL").get(),
      ).toEqual({ n: 0 });
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("adds seen_at to combo_fills and marks the fills already there as seen at their own trade time", () => {
    const dir = mkdtempSync(join(tmpdir(), "whaledb-"));
    const path = join(dir, "t.sqlite");
    try {
      const before = openDb(path);
      before
        .prepare(
          `INSERT INTO combo_fills (key, tx_hash, wallet, combo_id, position_id, side, size, price, usd, ts)
           VALUES ('k1', '0xtx', '0xaaa', '0x03c', '1', 'BUY', 100, 0.1, 10, 7000)`,
        )
        .run();
      before.prepare("ALTER TABLE combo_fills DROP COLUMN seen_at").run();
      before.close();

      const db = openDb(path);
      expect(db.prepare("SELECT key, ts, seen_at FROM combo_fills").all()).toEqual([
        { key: "k1", ts: 7000, seen_at: 7000 },
      ]);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("adds the source column to a legacy smart_wallets table and backfills auto rows only", () => {
    const dir = mkdtempSync(join(tmpdir(), "whaledb-"));
    const path = join(dir, "t.sqlite");
    try {
      // Simulate a pre-source database: the old CREATE TABLE shape.
      const legacy = new Database(path);
      legacy
        .prepare(
          `CREATE TABLE smart_wallets (address TEXT PRIMARY KEY, score REAL, realized_pnl REAL, win_rate REAL, roi REAL, volume REAL, consistency REAL, is_whitelist INTEGER DEFAULT 0, updated_at INTEGER)`,
        )
        .run();
      legacy
        .prepare(
          "INSERT INTO smart_wallets (address, is_whitelist) VALUES ('0xauto', 0), ('0xmanual', 1)",
        )
        .run();
      legacy.close();

      const db = openDb(path);
      const rows = db
        .prepare("SELECT address, source FROM smart_wallets ORDER BY address")
        .all() as { address: string; source: string | null }[];
      // Auto rows can only have come from leaderboard seeding — attributable.
      expect(rows.find((r) => r.address === "0xauto")?.source).toBe(
        "leaderboard",
      );
      // A manually-flagged row's origin is unknowable — stays honest NULL.
      expect(rows.find((r) => r.address === "0xmanual")?.source).toBeNull();
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("pool_pnl_reaudit v1：清退『高胜率但净亏损』的发现/分类渠道存量成员，记 purged:pnl（P0.4）", () => {
    const dir = mkdtempSync(join(tmpdir(), "whaledb-"));
    const path = join(dir, "t.sqlite");
    try {
      const legacy = openDb(path);
      legacy
        .prepare(
          `INSERT INTO smart_wallets (address, is_whitelist, source) VALUES
             ('0xloser', 0, 'discovered:early_winner'),
             ('0xearner', 0, 'discovered:splitter'),
             ('0xboard', 0, 'leaderboard'),
             ('0xnostats', 0, 'category:finance')`,
        )
        .run();
      legacy
        .prepare(
          `INSERT INTO wallet_stats (wallet, win_rate, realized_pnl, roi, settled_count, truncated) VALUES
             ('0xloser', 0.58, -87000, -0.1, 20, 0),
             ('0xearner', 0.60, 41000, 0.09, 20, 0),
             ('0xboard', 0.58, -87000, -0.1, 20, 0)`,
        )
        .run();
      // 模拟『数据先于新代码存在』的老库：首次 openDb 在空库上已写过版本
      // 标记，删掉它让重开时的门控真正跑在有数据的库上。
      legacy
        .prepare("DELETE FROM config WHERE key = 'pool_pnl_reaudit_v'")
        .run();
      legacy.close();

      const db = openDb(path);
      const pool = (
        db
          .prepare("SELECT address FROM smart_wallets ORDER BY address")
          .all() as {
          address: string;
        }[]
      ).map((r) => r.address);
      // 只清退『经质量闸入池且命中漏洞』的：0xloser 出局；
      // 0xearner 盈利留下；0xboard 全局榜来源不经此闸不动；
      // 0xnostats 无统计（证据不足）不动。
      expect(pool).toEqual(["0xboard", "0xearner", "0xnostats"]);
      const purge = db
        .prepare("SELECT reason FROM pool_purges WHERE address = '0xloser'")
        .get() as { reason: string };
      expect(purge.reason).toBe("purged:pnl");
      // 版本门控：重开库不重复执行（0xearner 不会因未来口径漂移被误伤）。
      db.close();
      const db2 = openDb(path);
      expect(
        (
          db2.prepare("SELECT COUNT(*) AS n FROM pool_purges").get() as {
            n: number;
          }
        ).n,
      ).toBe(1);
      db2.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("walkforward_reports", () => {
  it("建表且一次运行一行:插入/读回最新报告(报告是数据,进库不进 git)", () => {
    const db = openDb(":memory:");
    const ins = db.prepare(
      "INSERT INTO walkforward_reports (created_at, window_from, window_to, grid_size, config_json, report_json) VALUES (?, ?, ?, ?, ?, ?)",
    );
    ins.run(100, 1, 2, 210, '{"seed":1}', '{"tiers":[]}');
    ins.run(200, 1, 3, 420, '{"seed":1}', '{"tiers":[1]}');
    const latest = db
      .prepare(
        "SELECT * FROM walkforward_reports ORDER BY created_at DESC, id DESC LIMIT 1",
      )
      .get() as Record<string, unknown>;
    expect(latest.grid_size).toBe(420);
    expect(JSON.parse(latest.report_json as string).tiers).toEqual([1]);
  });
});
