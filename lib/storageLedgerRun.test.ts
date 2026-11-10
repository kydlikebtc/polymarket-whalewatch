import { afterAll, describe, expect, it, vi } from "vitest";
import { spawn } from "child_process";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { openDb, type DB } from "./db";
import { measuredToday, type StorageRunSummary } from "./storageLedger";
import {
  MEASURE_CHILD_MAX_FAILURES,
  createStorageMeasurer,
  runMeasureChild,
  type MeasureChild,
} from "./storageLedgerRun";

// 存储台账的子进程测量:假子进程测调度(起不来、没量成、超时、连着失败),最后真起一次
// scripts/measure-storage.ts 对着临时库量一遍 —— 引擎线上走的就是这条命令。

const dir = mkdtempSync(join(tmpdir(), "storage-ledger-run-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let seq = 0;
const freshDb = (): DB => openDb(join(dir, `t${++seq}.sqlite`));
const T0 = Date.parse("2026-11-10T00:30:00Z") / 1000;
const DAY = 86_400;

type Handler = (arg?: unknown) => void;

/** 假子进程:手动喂输出、手动让它退出。 */
function fakeChild() {
  const handlers = new Map<string, Handler[]>();
  const out: Handler[] = [];
  const err: Handler[] = [];
  let killed = 0;
  const child: MeasureChild = {
    on: (event, cb) => {
      handlers.set(event, [...(handlers.get(event) ?? []), cb]);
    },
    stdout: { on: (_e, cb) => void out.push(cb) },
    stderr: { on: (_e, cb) => void err.push(cb) },
    kill: () => {
      killed++;
    },
  };
  return {
    child,
    print: (text: string) => out.forEach((cb) => cb(text)),
    complain: (text: string) => err.forEach((cb) => cb(text)),
    emit: (event: "exit" | "error", arg?: unknown) =>
      (handlers.get(event) ?? []).forEach((cb) => cb(arg)),
    killed: () => killed,
  };
}

/** 在台账里记一行「这一天量过了」,像子进程量成了那样。 */
function markMeasured(db: DB, nowSec: number) {
  const day = new Date(nowSec * 1000).toISOString().slice(0, 10);
  db.prepare(
    `INSERT INTO storage_ledger_runs (day, started_at, finished_at, ms, page_size, page_count, freelist_count, backup_count, backup_bytes, tables, failed)
     VALUES (?, ?, ?, 10, 4096, 10, 0, 0, 0, 1, 0)`,
  ).run(day, nowSec, nowSec);
}

const summary = (over: Partial<StorageRunSummary> = {}): StorageRunSummary => ({
  day: "2026-11-10",
  tables: 96,
  failed: 0,
  firstError: null,
  ms: 12,
  dbBytes: 2 * 1024 * 1024,
  usedBytes: 1024 * 1024,
  ...over,
});

describe("runMeasureChild", () => {
  it("等到退出:退出码和输出末尾都带回来", async () => {
    const f = fakeChild();
    const p = runMeasureChild(() => f.child);
    f.print("[storage] 2026-11-10: 96 tables\n");
    f.emit("exit", 0);
    expect(await p).toEqual({
      spawned: true,
      exitCode: 0,
      timedOut: false,
      tail: "[storage] 2026-11-10: 96 tables",
    });
  });

  it("spawn 抛错、error 事件:算没起来;迟到的 exit 不翻案", async () => {
    expect(
      await runMeasureChild(() => {
        throw new Error("spawn npx ENOENT");
      }),
    ).toEqual({
      spawned: false,
      exitCode: null,
      timedOut: false,
      tail: "spawn npx ENOENT",
    });

    const f = fakeChild();
    const p = runMeasureChild(() => f.child);
    f.emit("error", new Error("spawn npx ENOENT"));
    f.emit("exit", 0);
    const r = await p;
    expect(r.spawned).toBe(false);
    expect(r.tail).toContain("ENOENT");
  });

  it("超时:杀掉,算没量成", async () => {
    vi.useFakeTimers();
    try {
      const f = fakeChild();
      const p = runMeasureChild(() => f.child, 1000);
      f.complain("still counting");
      vi.advanceTimersByTime(1001);
      const r = await p;
      expect(r).toEqual({
        spawned: true,
        exitCode: null,
        timedOut: true,
        tail: "still counting",
      });
      expect(f.killed()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("createStorageMeasurer", () => {
  it("今天量过了:不起子进程,给 null", async () => {
    const db = freshDb();
    try {
      markMeasured(db, T0);
      const spawnFn = vi.fn();
      const m = createStorageMeasurer({ spawn: spawnFn, nowSec: () => T0 });
      expect(await m.tick(db)).toBeNull();
      expect(spawnFn).not.toHaveBeenCalled();
    } finally {
      db.close();
    }
  });

  it("子进程量成了:回它打的那一行,带上库文件的路径去起", async () => {
    const db = freshDb();
    try {
      const paths: string[] = [];
      const m = createStorageMeasurer({
        nowSec: () => T0,
        spawn: (dbPath) => {
          paths.push(dbPath);
          const f = fakeChild();
          queueMicrotask(() => {
            markMeasured(db, T0);
            f.print(
              "[storage] 2026-11-10: 96 tables · 1.0 MB used of 2.0 MB · 40 ms\n",
            );
            f.emit("exit", 0);
          });
          return f.child;
        },
      });
      expect(await m.tick(db)).toEqual({
        via: "child",
        ok: true,
        line: "[storage] 2026-11-10: 96 tables · 1.0 MB used of 2.0 MB · 40 ms",
        warn: false,
      });
      expect(paths).toEqual([db.name]);
      // 同一天再问:量过了。
      expect(await m.tick(db)).toBeNull();
    } finally {
      db.close();
    }
  });

  it("有表没量到:那一行用 warn", async () => {
    const db = freshDb();
    try {
      const m = createStorageMeasurer({
        nowSec: () => T0,
        spawn: () => {
          const f = fakeChild();
          queueMicrotask(() => {
            markMeasured(db, T0);
            f.print(
              "[storage] 2026-11-10: 96 tables · 1.0 MB used of 2.0 MB · 40 ms · 1 failed (alerts: boom)\n",
            );
            f.emit("exit", 0);
          });
          return f.child;
        },
      });
      expect((await m.tick(db))?.warn).toBe(true);
    } finally {
      db.close();
    }
  });

  it("子进程起不来:当场进程内量,这一天不再起", async () => {
    const db = freshDb();
    try {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const inline = vi.fn(async () => {
        markMeasured(db, T0);
        return summary();
      });
      const spawnFn = vi.fn(() => {
        throw new Error("spawn npx ENOENT");
      });
      const m = createStorageMeasurer({
        spawn: spawnFn,
        nowSec: () => T0,
        inline,
      });
      const r = await m.tick(db);
      expect(r).toMatchObject({ via: "inline", ok: true, warn: false });
      expect(r!.line).toMatch(/^\[storage\] 2026-11-10: 96 tables/);
      expect(inline).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    } finally {
      db.close();
    }
  });

  it("子进程没量成:下一轮再起,同一天连着 3 次才退回进程内;第二天从子进程重新试", async () => {
    const db = freshDb();
    try {
      let now = T0;
      let spawned = 0;
      const inline = vi.fn(async () => {
        markMeasured(db, now);
        return summary();
      });
      const m = createStorageMeasurer({
        nowSec: () => now,
        inline,
        spawn: () => {
          spawned++;
          const f = fakeChild();
          queueMicrotask(() => {
            f.complain("Killed\n");
            f.emit("exit", 137);
          });
          return f.child;
        },
      });
      for (let i = 1; i <= MEASURE_CHILD_MAX_FAILURES; i++) {
        const r = await m.tick(db);
        expect(r).toEqual({
          via: "child",
          ok: false,
          line: `[storage] child measurement failed (exit 137, ${i}/${MEASURE_CHILD_MAX_FAILURES} today): Killed`,
          warn: true,
        });
        now += 3600;
      }
      expect(spawned).toBe(MEASURE_CHILD_MAX_FAILURES);
      expect(inline).not.toHaveBeenCalled();
      // 第 4 个小时:进程内量。
      expect(await m.tick(db)).toMatchObject({ via: "inline", ok: true });
      expect(inline).toHaveBeenCalledTimes(1);
      expect(spawned).toBe(MEASURE_CHILD_MAX_FAILURES);

      // 第二天:计数清零,先起子进程。
      now = T0 + DAY;
      expect(await m.tick(db)).toMatchObject({ via: "child", ok: false });
      expect(spawned).toBe(MEASURE_CHILD_MAX_FAILURES + 1);
    } finally {
      db.close();
    }
  });

  it("退出码是 0 但台账里没有今天那一行:算没量成", async () => {
    const db = freshDb();
    try {
      const m = createStorageMeasurer({
        nowSec: () => T0,
        spawn: () => {
          const f = fakeChild();
          queueMicrotask(() => f.emit("exit", 0));
          return f.child;
        },
      });
      expect(await m.tick(db)).toMatchObject({
        via: "child",
        ok: false,
        line: "[storage] child measurement failed (exited 0 but wrote no ledger row, 1/3 today)",
      });
    } finally {
      db.close();
    }
  });

  it("内存库、没给 spawn:一律进程内量", async () => {
    const mem = openDb(":memory:");
    try {
      const spawnFn = vi.fn();
      const a = createStorageMeasurer({ spawn: spawnFn, nowSec: () => T0 });
      expect(await a.tick(mem)).toMatchObject({ via: "inline", ok: true });
      expect(spawnFn).not.toHaveBeenCalled();
      expect(measuredToday(mem, T0)).toBe(true);
    } finally {
      mem.close();
    }
    const db = freshDb();
    try {
      const b = createStorageMeasurer({ spawn: null, nowSec: () => T0 });
      expect(await b.tick(db)).toMatchObject({ via: "inline", ok: true });
      expect(measuredToday(db, T0)).toBe(true);
    } finally {
      db.close();
    }
  });
});

describe("scripts/measure-storage.ts(真起一次)", () => {
  it("和引擎同一条命令:量完今天那一行在台账里,最后一行是日志", async () => {
    const db = freshDb();
    try {
      const m = createStorageMeasurer({
        spawn: (dbPath) =>
          spawn(
            "npx",
            ["--no-install", "tsx", "scripts/measure-storage.ts", dbPath],
            {
              cwd: process.cwd(),
              env: process.env,
              stdio: ["ignore", "pipe", "pipe"],
            },
          ),
      });
      const r = await m.tick(db);
      expect(r).toMatchObject({ via: "child", ok: true, warn: false });
      expect(r!.line).toMatch(
        /^\[storage\] \d{4}-\d{2}-\d{2}: \d+ tables · [\d.]+ MB used of [\d.]+ MB · \d+ ms$/,
      );
      const now = Math.floor(Date.now() / 1000);
      expect(measuredToday(db, now) || measuredToday(db, now - 60)).toBe(true);
      const rows = db
        .prepare("SELECT COUNT(*) AS n FROM storage_ledger")
        .get() as { n: number };
      expect(rows.n).toBeGreaterThan(50);
      // 再起一次:今天量过了,什么都不做。
      expect(await m.tick(db)).toBeNull();
    } finally {
      db.close();
    }
  }, 60_000);
});
