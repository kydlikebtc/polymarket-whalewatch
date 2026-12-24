import { afterAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { COMBO_KEEP_DAYS } from "./comboRules";
import { openDb, type DB } from "./db";
import { FLOW_KEEP_DAYS } from "./flowBuckets";
import { OI_KEEP_DAYS } from "./oiSnapshot";
import { SERIES_1H_KEEP_DAYS } from "./seriesRollup";
import { WIPEOUT_LOSER_KEEP_DAYS } from "./settleWipeout";
import { DAILY_KEEP_DAYS } from "./smartPositions";
import {
  DISK_ALERT_DAY_KEY,
  LEDGER_KEEP_DAYS,
  RETENTION_GRACE_DAYS,
  RETENTION_RULES,
  STALE_AFTER_SEC,
  diskAlertText,
  loadStorageReport,
  PERMANENT_TABLES,
  permanentLine,
  maybeDiskAlert,
  maybeMeasureStorage,
  measureStorage,
  measuredToday,
  oldestToSec,
  pickGrowthBase,
  retentionLine,
  runLogLine,
  utcDay,
} from "./storageLedger";
import { DISK_LOW_RATIO, diskFreeRatio, diskLow } from "./storageRules";

// 存储台账:真库(临时文件),dbstat 真量,零 mock。

const dir = mkdtempSync(join(tmpdir(), "storage-ledger-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let seq = 0;
const freshDb = (): DB => openDb(join(dir, `t${++seq}.sqlite`));
const noPause = async () => {};
const DAY = 86_400;
const T0 = Date.parse("2026-11-06T00:30:00Z") / 1000;
const dayStart = (day: string) => Date.parse(`${day}T00:00:00Z`) / 1000;

function count(db: DB, table: string): number {
  return (
    db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get() as { n: number }
  ).n;
}

function seedArchives(db: DB) {
  const fill = db.prepare(
    `INSERT INTO combo_fills (key, tx_hash, wallet, combo_id, position_id, side, size, price, usd, ts)
     VALUES (?, 'tx', '0xw', 'c1', 'p1', 'BUY', 1, 0.5, 2000, ?)`,
  );
  fill.run("k1", T0 - 10 * DAY);
  fill.run("k2", T0 - 5 * DAY);
  fill.run("k3", T0 - DAY);
  const daily = db.prepare(
    `INSERT INTO smart_positions_daily (day, condition_id, outcome_index, wallets, value_usd, cost_usd, size, snapshot_ts)
     VALUES (?, ?, 0, 2, 100, 90, 10, ?)`,
  );
  daily.run("2026-11-03", "0xa", T0);
  daily.run("2026-11-05", "0xb", T0);
  db.prepare(
    "INSERT INTO market_oi (snap_day, condition_id, value, read_at) VALUES ('2026-11-04', '0xa', 1000, ?)",
  ).run(T0);
}

describe("measureStorage", () => {
  it("每张表都量到:行数是 COUNT(*),各表体积加上空闲页正好是整库,索引算在自己的表上", async () => {
    const db = freshDb();
    try {
      seedArchives(db);
      // 造一些空闲页:写一批大行再删掉一半。
      const ins = db.prepare(
        "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)",
      );
      db.transaction(() => {
        for (let i = 0; i < 400; i++) ins.run(`d${i}`, "x".repeat(900), T0);
      })();
      db.prepare("DELETE FROM alerts WHERE id % 2 = 0").run();

      const m = await measureStorage(db, {
        nowSec: () => T0,
        pause: noPause,
        backupDir: null,
      });
      expect(m.failed).toBe(0);
      expect(m.firstError).toBeNull();

      const tables = (
        db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND rootpage > 0",
          )
          .all() as { name: string }[]
      ).map((r) => r.name);
      const byName = new Map(m.tables.map((t) => [t.name, t]));
      expect(new Set(byName.keys())).toEqual(
        new Set(["sqlite_schema", ...tables]),
      );
      for (const name of tables) {
        expect(byName.get(name)?.rows, name).toBe(count(db, name));
      }
      expect(byName.get("alerts")?.rows).toBe(200);

      const { pageSize, pageCount, freelistCount } = m.totals;
      expect(freelistCount).toBeGreaterThan(0);
      const sum = m.tables.reduce((s, t) => s + (t.bytes ?? 0), 0);
      expect(sum + freelistCount * pageSize).toBe(pageCount * pageSize);

      // combo_fills:主键自动索引 + 三个索引都算在它身上。
      const combo = byName.get("combo_fills")!;
      expect(combo.indexBytes).toBe(4 * pageSize);
      expect(combo.bytes).toBe(combo.indexBytes! + pageSize);
      expect(byName.get("seen_trades")?.indexBytes).toBe(pageSize);

      // 最老一行:按秒的取最小值,按天的取那天 0 点;空表、没登记的表 null。
      expect(combo.oldestSec).toBe(T0 - 10 * DAY);
      expect(byName.get("smart_positions_daily")?.oldestSec).toBe(
        dayStart("2026-11-03"),
      );
      expect(byName.get("market_oi")?.oldestSec).toBe(dayStart("2026-11-04"));
      expect(byName.get("seen_trades")?.oldestSec).toBeNull();
      expect(byName.get("alerts")?.oldestSec).toBeNull();
      expect(byName.get("alerts")?.measuredAt).toBe(T0);
    } finally {
      db.close();
    }
  });

  it("每量完一张表让出一次事件循环", async () => {
    const db = freshDb();
    try {
      let pauses = 0;
      const m = await measureStorage(db, {
        pause: async () => {
          pauses++;
        },
        backupDir: null,
      });
      expect(pauses).toBe(m.tables.length);
      expect(m.tables.length).toBeGreaterThan(90);
    } finally {
      db.close();
    }
  });

  it("库文件、WAL、备份目录(只认每日快照的文件名)和磁盘都记下", async () => {
    const db = freshDb();
    const backups = join(dir, `backups-${seq}`);
    mkdirSync(backups);
    writeFileSync(join(backups, "data-2026-11-01.sqlite"), Buffer.alloc(100));
    writeFileSync(join(backups, "data-2026-11-02.sqlite"), Buffer.alloc(50));
    writeFileSync(join(backups, "notes.txt"), Buffer.alloc(999));
    try {
      const m = await measureStorage(db, {
        pause: noPause,
        backupDir: backups,
      });
      expect(m.totals.backupCount).toBe(2);
      expect(m.totals.backupBytes).toBe(150);
      expect(m.totals.fileBytes).toBeGreaterThan(0);
      expect(m.totals.walBytes).not.toBeNull();
      expect(m.totals.diskTotalBytes).toBeGreaterThan(0);
      expect(m.totals.diskFreeBytes).toBeLessThanOrEqual(
        m.totals.diskTotalBytes!,
      );
      // 默认看库文件旁边的 backups/:这个临时库旁边没有快照。
      const d = await measureStorage(db, { pause: noPause });
      expect(d.totals.backupCount).toBe(0);
    } finally {
      db.close();
    }
  });

  it("内存库:没有文件、WAL、磁盘可报,表照样量", async () => {
    const db = openDb(":memory:");
    try {
      const m = await measureStorage(db, { pause: noPause });
      expect(m.totals).toMatchObject({
        fileBytes: null,
        walBytes: null,
        backupCount: 0,
        diskFreeBytes: null,
        diskTotalBytes: null,
      });
      expect(m.failed).toBe(0);
    } finally {
      db.close();
    }
  });

  it("一张表量不了只记在那张表上,别的表照常", async () => {
    const db = freshDb();
    try {
      // 年龄列不见了:取最老一行那一步出错。
      db.exec("DROP TABLE market_oi; CREATE TABLE market_oi (x INTEGER)");
      const m = await measureStorage(db, { pause: noPause, backupDir: null });
      expect(m.failed).toBe(1);
      expect(m.firstError).toMatch(/^market_oi: .*snap_day/);
      const oi = m.tables.find((t) => t.name === "market_oi");
      expect(oi).toMatchObject({ rows: null, bytes: null, indexBytes: null });
      expect(m.tables.find((t) => t.name === "alerts")?.rows).toBe(0);
    } finally {
      db.close();
    }
  });
});

describe("maybeMeasureStorage", () => {
  it("一个 UTC 日量一次,整天写进台账,删掉 90 天以前的", async () => {
    const db = freshDb();
    try {
      const old = utcDay(T0 - (LEDGER_KEEP_DAYS + 1) * DAY);
      const kept = utcDay(T0 - (LEDGER_KEEP_DAYS - 1) * DAY);
      for (const day of [old, kept]) {
        db.prepare(
          `INSERT INTO storage_ledger_runs (day, started_at, finished_at, ms, page_size, page_count, freelist_count, backup_count, backup_bytes, tables, failed)
           VALUES (?, ?, ?, 10, 4096, 10, 0, 0, 0, 1, 0)`,
        ).run(day, dayStart(day), dayStart(day));
        db.prepare(
          "INSERT INTO storage_ledger (day, name, row_count, bytes, index_bytes, measured_at) VALUES (?, 'alerts', 1, 4096, 0, ?)",
        ).run(day, dayStart(day));
      }

      const r = await maybeMeasureStorage(db, {
        nowSec: () => T0,
        pause: noPause,
      });
      expect(r).not.toBeNull();
      expect(r!.day).toBe("2026-11-06");
      expect(r!.failed).toBe(0);
      const rows = db
        .prepare("SELECT COUNT(*) AS n FROM storage_ledger WHERE day = ?")
        .get("2026-11-06") as { n: number };
      expect(rows.n).toBe(r!.tables);
      const run = db
        .prepare("SELECT * FROM storage_ledger_runs WHERE day = ?")
        .get("2026-11-06") as Record<string, number>;
      expect(run).toMatchObject({ started_at: T0, tables: r!.tables });
      expect(r!.dbBytes).toBe(run.page_count * run.page_size);
      expect(runLogLine(r!)).toMatch(
        /^\[storage\] 2026-11-06: \d+ tables · [\d.]+ MB used of [\d.]+ MB · \d+ ms$/,
      );

      const days = (
        db
          .prepare("SELECT day FROM storage_ledger_runs ORDER BY day")
          .all() as { day: string }[]
      ).map((d) => d.day);
      expect(days).toEqual([kept, "2026-11-06"]);
      expect(
        db
          .prepare("SELECT COUNT(*) AS n FROM storage_ledger WHERE day = ?")
          .get(old),
      ).toEqual({ n: 0 });

      // 同一天再问:不量。第二天:再量一次。
      expect(
        await maybeMeasureStorage(db, {
          nowSec: () => T0 + 3600,
          pause: noPause,
        }),
      ).toBeNull();
      const next = await maybeMeasureStorage(db, {
        nowSec: () => T0 + DAY,
        pause: noPause,
      });
      expect(next?.day).toBe("2026-11-07");
    } finally {
      db.close();
    }
  });
});

// ---------------------------------------------------------------- 报告

function putRun(
  db: DB,
  day: string,
  startedAt: number,
  pages: { count: number; free: number },
) {
  db.prepare(
    `INSERT INTO storage_ledger_runs (day, started_at, finished_at, ms, page_size, page_count, freelist_count, file_bytes, wal_bytes, backup_count, backup_bytes, disk_free_bytes, disk_total_bytes, tables, failed)
     VALUES (?, ?, ?, 1200, 4096, ?, ?, ?, 0, 7, 1000, 50, 100, 7, 0)`,
  ).run(
    day,
    startedAt,
    startedAt + 2,
    pages.count,
    pages.free,
    pages.count * 4096,
  );
}

function putRow(
  db: DB,
  day: string,
  name: string,
  rows: number | null,
  bytes: number | null,
  oldestSec: number | null = null,
  measuredAt = dayStart(day) + 1800,
) {
  db.prepare(
    "INSERT INTO storage_ledger (day, name, row_count, bytes, index_bytes, oldest_sec, measured_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run(
    day,
    name,
    rows,
    bytes,
    bytes == null ? null : 0,
    oldestSec,
    measuredAt,
  );
}

describe("loadStorageReport", () => {
  it("还没量过:空报告,登记的表都是「没量到」", () => {
    const db = freshDb();
    try {
      const r = loadStorageReport(db, T0);
      expect(r).toMatchObject({
        run: null,
        stale: false,
        days: 0,
        growth: null,
        tables: [],
      });
      expect(r.retention).toHaveLength(RETENTION_RULES.length);
      expect(r.retention.every((l) => l.verdict === "unmeasured")).toBe(true);
      expect(r.permanent.map((l) => l.table)).toEqual(
        PERMANENT_TABLES.map((p) => p.table),
      );
      expect(
        r.permanent.every((l) => l.rows == null && l.yearBytes == null),
      ).toBe(true);
    } finally {
      db.close();
    }
  });

  it("逐表按体积排,增速和 7 天前那次比,新表从 0 算,保留期逐张判", () => {
    const db = freshDb();
    try {
      const D0 = "2026-11-06";
      const at = (day: string) => dayStart(day) + 1800;
      putRun(db, D0, at(D0), { count: 300, free: 20 });
      putRun(db, "2026-11-03", at("2026-11-03"), { count: 290, free: 20 });
      putRun(db, "2026-10-30", at("2026-10-30"), { count: 260, free: 10 });
      putRun(db, "2026-10-28", at("2026-10-28"), { count: 250, free: 10 });

      putRow(db, D0, "alerts", 1000, 400_000);
      putRow(db, D0, "brand_new", 5, 8192);
      putRow(
        db,
        D0,
        "smart_positions_daily",
        200,
        120_000,
        dayStart("2026-11-03"),
      );
      putRow(db, D0, "combo_fills", 30, 40_000, at(D0) - 95 * DAY);
      putRow(db, D0, "market_oi", 50, 8192, at(D0) - 35.5 * DAY);
      putRow(db, D0, "seen_trades", 0, 4096, null);
      putRow(db, D0, "upstream_lag", null, null, null);
      putRow(db, D0, "sqlite_schema", 95, 12_288);
      putRow(db, D0, "orders", 70, 14_000);
      putRow(db, "2026-10-30", "orders", 0, 0);

      putRow(db, "2026-10-30", "alerts", 900, 380_000);
      putRow(db, "2026-10-30", "combo_fills", 25, 36_000);
      putRow(db, "2026-10-30", "smart_positions_daily", null, null);

      const r = loadStorageReport(db, at(D0) + 3600);
      expect(r.days).toBe(4);
      expect(r.stale).toBe(false);
      expect(r.run).toMatchObject({
        day: D0,
        dbBytes: 300 * 4096,
        freeBytes: 20 * 4096,
        usedBytes: 280 * 4096,
        backupCount: 7,
      });
      expect(r.growth).toEqual({
        baseDay: "2026-10-30",
        days: 7,
        usedBytes: (280 - 250) * 4096,
        dbBytes: (300 - 260) * 4096,
      });

      expect(r.tables.map((t) => t.name)).toEqual([
        "alerts",
        "smart_positions_daily",
        "combo_fills",
        "orders",
        "sqlite_schema",
        "brand_new",
        "market_oi",
        "seen_trades",
        "upstream_lag",
      ]);
      const t = new Map(r.tables.map((x) => [x.name, x]));
      expect(t.get("alerts")).toMatchObject({
        rowsDelta: 100,
        bytesDelta: 20_000,
        keepDays: null,
        archive: false,
        internal: false,
      });
      const total =
        400_000 + 8192 + 120_000 + 40_000 + 8192 + 4096 + 12_288 + 14_000;
      expect(t.get("alerts")?.share).toBeCloseTo(400_000 / total, 10);
      expect(t.get("brand_new")).toMatchObject({
        rowsDelta: 5,
        bytesDelta: 8192,
      });
      // 基准那天这张表没量到:变化判不了。
      expect(t.get("smart_positions_daily")).toMatchObject({
        rowsDelta: null,
        bytesDelta: null,
        keepDays: DAILY_KEEP_DAYS,
        archive: true,
      });
      expect(t.get("upstream_lag")).toMatchObject({
        rows: null,
        share: null,
        rowsDelta: null,
      });
      expect(t.get("sqlite_schema")?.internal).toBe(true);
      // 有意永久的表(W12):不判新旧,按 7 天的增速推一年。
      expect(t.get("orders")).toMatchObject({
        keepDays: null,
        permanent: true,
      });
      expect(t.get("alerts")?.permanent).toBe(false);
      const perm = new Map(r.permanent.map((x) => [x.table, x]));
      expect(perm.get("orders")).toMatchObject({
        rows: 70,
        bytes: 14_000,
        rowsDelta: 70,
        bytesDelta: 14_000,
        yearBytes: Math.round((14_000 / 7) * 365),
      });
      // 这一次没量到的(库里还没有这张表)是空,不是 0。
      expect(perm.get("order_params")).toMatchObject({
        rows: null,
        bytes: null,
        yearBytes: null,
      });

      const v = new Map(r.retention.map((x) => [x.table, x]));
      expect(r.retention.slice(0, 3).map((x) => x.table)).toEqual([
        "smart_positions_daily",
        "combo_fills",
        "market_oi",
      ]);
      const daily = v.get("smart_positions_daily")!;
      expect(daily.verdict).toBe("filling");
      const age = (at(D0) - dayStart("2026-11-03")) / DAY;
      expect(daily.ageDays).toBeCloseTo(age, 10);
      expect(daily.projectedBytes).toBe(
        Math.round((120_000 * DAILY_KEEP_DAYS) / age),
      );
      expect(v.get("combo_fills")).toMatchObject({
        verdict: "overdue",
        overdueDays: 95 - COMBO_KEEP_DAYS,
        projectedBytes: null,
      });
      expect(v.get("market_oi")).toMatchObject({
        verdict: "full",
        projectedBytes: null,
      });
      expect(v.get("seen_trades")?.verdict).toBe("empty");
      expect(v.get("upstream_lag")?.verdict).toBe("unmeasured");
      expect(v.get("accum_alerts")?.verdict).toBe("unmeasured");

      expect(
        loadStorageReport(db, at(D0) + 2 + STALE_AFTER_SEC + 1).stale,
      ).toBe(true);
    } finally {
      db.close();
    }
  });

  it("只量过一天:没有增速,逐表的变化都是空", () => {
    const db = freshDb();
    try {
      putRun(db, "2026-11-06", T0, { count: 10, free: 0 });
      putRow(db, "2026-11-06", "alerts", 3, 4096);
      const r = loadStorageReport(db, T0);
      expect(r.growth).toBeNull();
      expect(r.tables[0]).toMatchObject({ rowsDelta: null, bytesDelta: null });
    } finally {
      db.close();
    }
  });
});

describe("pickGrowthBase", () => {
  const run = (day: string, hour = 0) => ({
    day,
    started_at: dayStart(day) + hour * 3600,
  });
  it("最近一次往前至少 7 天里最近的那次;不满 7 天拿最早的那次", () => {
    expect(
      pickGrowthBase([
        run("2026-11-06"),
        run("2026-11-03"),
        run("2026-10-30"),
        run("2026-10-28"),
      ])?.day,
    ).toBe("2026-10-30");
    expect(
      pickGrowthBase([run("2026-11-06"), run("2026-11-04"), run("2026-10-29")])
        ?.day,
    ).toBe("2026-10-29");
    expect(
      pickGrowthBase([run("2026-11-06"), run("2026-11-05"), run("2026-11-03")])
        ?.day,
    ).toBe("2026-11-03");
  });
  it("只有一次,或两次隔不到 12 小时:不给", () => {
    expect(pickGrowthBase([run("2026-11-06")])).toBeNull();
    expect(pickGrowthBase([])).toBeNull();
    expect(
      pickGrowthBase([run("2026-11-06", 0.2), run("2026-11-05", 23.8)]),
    ).toBeNull();
  });
});

describe("retentionLine", () => {
  const rule = RETENTION_RULES.find((r) => r.table === "market_oi")!;
  const row = (ageDays: number, bytes = 1000) => ({
    name: "market_oi",
    row_count: 10,
    bytes,
    index_bytes: 0,
    oldest_sec: T0 - ageDays * DAY,
    measured_at: T0,
  });
  it("超出保留期 3 天以上才算超期", () => {
    expect(
      retentionLine(rule, row(OI_KEEP_DAYS + RETENTION_GRACE_DAYS)).verdict,
    ).toBe("full");
    expect(
      retentionLine(rule, row(OI_KEEP_DAYS + RETENTION_GRACE_DAYS + 0.1)),
    ).toMatchObject({ verdict: "overdue" });
  });
  it("攒满之前按开始到现在的平均日增估攒满时的体积;不到一天不估", () => {
    expect(retentionLine(rule, row(5, 1000))).toMatchObject({
      verdict: "filling",
      projectedBytes: 7000,
    });
    expect(retentionLine(rule, row(0.5))).toMatchObject({
      verdict: "filling",
      projectedBytes: null,
    });
    expect(retentionLine(rule, row(OI_KEEP_DAYS * 0.96)).verdict).toBe("full");
  });
});

describe("PERMANENT_TABLES", () => {
  it("合单那六张表、周报存档和开关改动记录都登记了,都在库里,和保留期登记不重叠(W12、W15)", () => {
    expect(PERMANENT_TABLES.map((p) => p.table)).toEqual([
      "orders",
      "order_chains",
      "order_events",
      "order_quotes",
      "order_outcomes",
      "order_params",
      "weekly_reports",
      "index_daily",
      "event_recaps",
      "billing_api_grants",
      "partners",
      "switch_log",
      "perps_instruments",
      "perps_stats_day",
      "settle_risk",
      "saved_screens",
      "user_wallets",
      "position_exit_rules",
      "perps_funding_rules",
      "perps_whale_rules",
      "perps_liq_rules",
      "ladder_alert_rules",
      "new_market_alert_rules",
      "holder_comment_events",
      "holder_comment_alert_rules",
      "user_wallet_groups",
      "user_wallet_group_members",
      "rewards_latest",
      "page_visits",
      "whale_stories",
    ]);
    const db = openDb(":memory:");
    try {
      const retention = new Set(RETENTION_RULES.map((r) => r.table));
      for (const p of PERMANENT_TABLES) {
        expect(retention.has(p.table), p.table).toBe(false);
        const cols = db.prepare(`PRAGMA table_info("${p.table}")`).all();
        expect(cols.length, p.table).toBeGreaterThan(0);
        expect(p.what.length, p.table).toBeGreaterThan(0);
        expect(p.why.length, p.table).toBeGreaterThan(0);
      }
    } finally {
      db.close();
    }
  });

  it("一年约长:增速不到一天、台账不够比、量不到都不推;缩了按 0", () => {
    const p = PERMANENT_TABLES[0];
    const t = { rows: 10, bytes: 4096, rowsDelta: 5, bytesDelta: 2048 };
    expect(permanentLine(p, t, { days: 2 }).yearBytes).toBe((2048 * 365) / 2);
    expect(permanentLine(p, t, { days: 0.6 }).yearBytes).toBeNull();
    expect(permanentLine(p, t, null).yearBytes).toBeNull();
    expect(
      permanentLine(p, { ...t, bytesDelta: null }, { days: 7 }).yearBytes,
    ).toBeNull();
    expect(
      permanentLine(p, { ...t, bytesDelta: -4096 }, { days: 7 }).yearBytes,
    ).toBe(0);
    expect(permanentLine(p, undefined, { days: 7 })).toMatchObject({
      rows: null,
      bytes: null,
      yearBytes: null,
    });
  });
});

describe("RETENTION_RULES", () => {
  it("登记的表和列都在库里,按天的列是 TEXT、按秒的是 INTEGER", () => {
    const db = openDb(":memory:");
    try {
      const seen = new Set<string>();
      for (const r of RETENTION_RULES) {
        expect(seen.has(r.table), r.table).toBe(false);
        seen.add(r.table);
        const cols = db.prepare(`PRAGMA table_info("${r.table}")`).all() as {
          name: string;
          type: string;
        }[];
        const col = cols.find((c) => c.name === r.column);
        expect(col, `${r.table}.${r.column}`).toBeDefined();
        expect(col!.type, `${r.table}.${r.column}`).toBe(
          r.unit === "day" ? "TEXT" : "INTEGER",
        );
        expect(r.keepDays, r.table).toBeGreaterThan(0);
      }
    } finally {
      db.close();
    }
  });

  it("存档表排在最前:规划里点名的三张,加上行情小时线、大单资金流、结算清零的钱包明细;保留期取各自模块的常量", () => {
    expect(
      RETENTION_RULES.filter((r) => r.archive).map((r) => [
        r.table,
        r.keepDays,
      ]),
    ).toEqual([
      ["smart_positions_daily", DAILY_KEEP_DAYS],
      ["combo_fills", COMBO_KEEP_DAYS],
      ["market_oi", OI_KEEP_DAYS],
      ["series_market_1h", SERIES_1H_KEEP_DAYS],
      ["series_flow_1h", FLOW_KEEP_DAYS],
      ["settle_wipeout_loser", WIPEOUT_LOSER_KEEP_DAYS],
    ]);
    expect([
      DAILY_KEEP_DAYS,
      COMBO_KEEP_DAYS,
      OI_KEEP_DAYS,
      SERIES_1H_KEEP_DAYS,
      FLOW_KEEP_DAYS,
      WIPEOUT_LOSER_KEEP_DAYS,
    ]).toEqual([180, 90, 35, 400, 400, 400]);
    // 存档表都在非存档表前面。
    const firstPlain = RETENTION_RULES.findIndex((r) => !r.archive);
    expect(RETENTION_RULES.slice(firstPlain).some((r) => r.archive)).toBe(
      false,
    );
  });

  it("行情快照的两张滚动表:5 分钟读数 14 天,每轮的流水 90 天", () => {
    const keep = (table: string) =>
      RETENTION_RULES.find((r) => r.table === table)?.keepDays;
    expect(keep("series_market_5m")).toBe(14);
    expect(keep("series_sweep")).toBe(90);
  });

  it("结算清零记录:钱包明细有保留期,每个市场的那一行汇总不登记(一直留)", () => {
    const tables = RETENTION_RULES.map((r) => r.table);
    expect(tables).toContain("settle_wipeout_loser");
    expect(tables).not.toContain("settle_wipeout");
  });

  it("资金流每个小时的流水和小时桶留一样久", () => {
    const keep = (table: string) =>
      RETENTION_RULES.find((r) => r.table === table)?.keepDays;
    expect(keep("series_flow_hour")).toBe(keep("series_flow_1h"));
  });
});

describe("oldestToSec", () => {
  it("按天的取那天 0 点(UTC),按秒的取整;认不出来给 null", () => {
    expect(oldestToSec("2026-11-03", "day")).toBe(dayStart("2026-11-03"));
    expect(oldestToSec("11/03", "day")).toBeNull();
    expect(oldestToSec(12345.9, "sec")).toBe(12345);
    expect(oldestToSec("abc", "sec")).toBeNull();
    expect(oldestToSec(null, "sec")).toBeNull();
  });
});

// ---------------------------------------------------------------- 磁盘余量通知

const GB = 1024 * 1024 * 1024;

/** 一次测量:磁盘剩 free / total(GB),库 1 GB,7 份备份共 7 GB。 */
function putDiskRun(
  db: DB,
  day: string,
  startedAt: number,
  free: number | null,
  total: number | null,
  pages = 262_144,
) {
  db.prepare(
    `INSERT INTO storage_ledger_runs (day, started_at, finished_at, ms, page_size, page_count, freelist_count, file_bytes, wal_bytes, backup_count, backup_bytes, disk_free_bytes, disk_total_bytes, tables, failed)
     VALUES (?, ?, ?, 1200, 4096, ?, 0, ?, 0, 7, ?, ?, ?, 7, 0)`,
  ).run(
    day,
    startedAt,
    startedAt + 2,
    pages,
    pages * 4096,
    7 * GB,
    free == null ? null : free * GB,
    total == null ? null : total * GB,
  );
}

describe("measuredToday", () => {
  it("只看这个 UTC 日有没有那一行", () => {
    const db = freshDb();
    try {
      expect(measuredToday(db, T0)).toBe(false);
      putRun(db, "2026-11-06", T0, { count: 10, free: 0 });
      expect(measuredToday(db, T0)).toBe(true);
      expect(measuredToday(db, T0 + 22 * 3600)).toBe(true);
      expect(measuredToday(db, T0 + DAY)).toBe(false);
    } finally {
      db.close();
    }
  });
});

describe("磁盘余量", () => {
  it("低于两成才算紧;读不到不算", () => {
    expect(DISK_LOW_RATIO).toBe(0.2);
    expect(diskFreeRatio({ diskFreeBytes: 5, diskTotalBytes: 25 })).toBe(0.2);
    expect(diskLow({ diskFreeBytes: 5, diskTotalBytes: 25 })).toBe(false);
    expect(diskLow({ diskFreeBytes: 4.9, diskTotalBytes: 25 })).toBe(true);
    expect(
      diskFreeRatio({ diskFreeBytes: null, diskTotalBytes: 25 }),
    ).toBeNull();
    expect(diskLow({ diskFreeBytes: null, diskTotalBytes: null })).toBe(false);
    expect(diskLow({ diskFreeBytes: 1, diskTotalBytes: 0 })).toBe(false);
  });

  it("通知正文:余量、库和备份、近几天的日增、哪天量的", () => {
    const db = freshDb();
    try {
      // 7 天前库 0.5 GB,今天 1 GB:平均每天长 73 MB。
      putDiskRun(db, "2026-10-30", T0 - 7 * DAY, 10, 25, 131_072);
      putDiskRun(db, "2026-11-06", T0, 3, 25);
      const text = diskAlertText(loadStorageReport(db, T0 + 60));
      expect(text).toBe(
        [
          "⚠️ 磁盘余量不足两成：剩 3.0 GB，共 25 GB（12%）",
          "数据库 1.0 GB，每日备份 7 份共 7.0 GB（和库在同一块盘上）",
          "近 7 天库里平均每天长 73 MB",
          "2026-11-06 量的。哪张表在长，看 /manage 健康度页的存储台账。",
        ].join("\n"),
      );
    } finally {
      db.close();
    }
  });

  it("余量够、读不到、还没量过:没有正文", () => {
    const db = freshDb();
    try {
      expect(diskAlertText(loadStorageReport(db, T0))).toBeNull();
      putDiskRun(db, "2026-11-05", T0 - DAY, null, null);
      expect(diskAlertText(loadStorageReport(db, T0))).toBeNull();
      putDiskRun(db, "2026-11-06", T0, 6, 25);
      expect(diskAlertText(loadStorageReport(db, T0))).toBeNull();
    } finally {
      db.close();
    }
  });

  it("一次测量只推一条;下一次测量还低再推;回到两成以上不推", async () => {
    const db = freshDb();
    try {
      const sent: string[] = [];
      const send = async (t: string) => {
        sent.push(t);
      };
      expect(await maybeDiskAlert(db, send, T0)).toBe(false); // 还没量过
      putDiskRun(db, "2026-11-06", T0, 3, 25);
      expect(await maybeDiskAlert(db, send, T0 + 60)).toBe(true);
      expect(await maybeDiskAlert(db, send, T0 + 3600)).toBe(false);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toContain("剩 3.0 GB");
      expect(
        db
          .prepare("SELECT value FROM config WHERE key = ?")
          .get(DISK_ALERT_DAY_KEY),
      ).toEqual({ value: "2026-11-06" });

      putDiskRun(db, "2026-11-07", T0 + DAY, 2, 25);
      expect(await maybeDiskAlert(db, send, T0 + DAY + 60)).toBe(true);
      expect(sent).toHaveLength(2);

      putDiskRun(db, "2026-11-08", T0 + 2 * DAY, 12, 25);
      expect(await maybeDiskAlert(db, send, T0 + 2 * DAY + 60)).toBe(false);
      expect(sent).toHaveLength(2);
    } finally {
      db.close();
    }
  });

  it("没有运维通知出口:不推,也不记「已通知」;发送失败同样不记", async () => {
    const db = freshDb();
    try {
      putDiskRun(db, "2026-11-06", T0, 3, 25);
      expect(await maybeDiskAlert(db, undefined, T0 + 60)).toBe(false);
      await expect(
        maybeDiskAlert(
          db,
          async () => {
            throw new Error("telegram down");
          },
          T0 + 60,
        ),
      ).rejects.toThrow("telegram down");
      expect(
        db
          .prepare("SELECT value FROM config WHERE key = ?")
          .get(DISK_ALERT_DAY_KEY),
      ).toBeUndefined();
      // 出口好了:补推。
      let n = 0;
      expect(
        await maybeDiskAlert(
          db,
          async () => {
            n++;
          },
          T0 + 3600,
        ),
      ).toBe(true);
      expect(n).toBe(1);
    } finally {
      db.close();
    }
  });
});
