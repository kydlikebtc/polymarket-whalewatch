import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { FIRST_HOUR_KEY, ROLLED_HOUR_KEY } from "./seriesRollup";
import {
  GATE_A_COMPLETE_RATIO,
  GATE_A_DAYS,
  readSeriesStatus,
} from "./seriesStatus";

// 2026-11-10 03:00:00 UTC,在 5 分钟格上。
const T0 = Date.UTC(2026, 10, 10, 3, 0, 0) / 1000;
const SLOT = 300;

function sweepRow(
  db: DB,
  ts: number,
  complete = 1,
  error: string | null = null,
  ms = 4000,
): void {
  db.prepare(
    `INSERT INTO series_sweep (ts, started_at, ms, pages, listed, stored, complete, error)
     VALUES (?, ?, ?, 10, 1000, 982, ?, ?)`,
  ).run(ts, ts + 20, ms, complete, error);
}

/** 从 from 起连着 n 格,每格一轮;skip 里的格子不写,partial 里的记成不完整。 */
function fill(
  db: DB,
  from: number,
  n: number,
  opts: { skip?: number[]; partial?: number[] } = {},
): void {
  db.transaction(() => {
    for (let i = 0; i < n; i++) {
      if (opts.skip?.includes(i)) continue;
      const bad = opts.partial?.includes(i) ?? false;
      sweepRow(db, from + i * SLOT, bad ? 0 : 1, bad ? "HTTP 502" : null);
    }
  })();
}

describe("readSeriesStatus", () => {
  it("新库:还没跑过,什么都是空的,不算过期", () => {
    const db = openDb(":memory:");
    const s = readSeriesStatus(db, T0);
    expect(s).toMatchObject({
      firstSweepAt: null,
      lastSweep: null,
      lastCompleteAt: null,
      stale: false,
      latest: { markets: 0, shortWindow: 0, uncategorized: 0 },
      dictionary: 0,
      rolledHour: null,
      firstHour: null,
      global: null,
      globalStale: false,
      upstream: [],
      gateA: { days: 0, ratio: null, verdict: "none" },
    });
    expect(s.windows.map((w) => [w.hours, w.expected, w.ratio])).toEqual([
      [24, 0, null],
      [72, 0, null],
    ]);
    db.close();
  });

  it("跑了一小时:只数过完的格子,正在跑的这一格不算;天数不够是 short", () => {
    const db = openDb(":memory:");
    // 12 格过完了(其中一格没读完、一格没跑),第 13 格正在跑。
    fill(db, T0, 12, { skip: [5], partial: [7] });
    const now = T0 + 12 * SLOT + 40;
    const s = readSeriesStatus(db, now);
    expect(s.firstSweepAt).toBe(T0);
    expect(s.lastSweep).toMatchObject({
      ts: T0 + 11 * SLOT,
      complete: true,
      listed: 1000,
      stored: 982,
      pages: 10,
      error: null,
    });
    expect(s.lastCompleteAt).toBe(T0 + 11 * SLOT);
    expect(s.stale).toBe(false);
    expect(s.windows[0]).toEqual({
      hours: 24,
      expected: 12,
      complete: 10,
      partial: 1,
      missed: 1,
      ratio: 10 / 12,
      avgMs: 4000,
      maxMs: 4000,
    });
    expect(s.gateA.verdict).toBe("incomplete");
    expect(s.gateA.days).toBeCloseTo((12 * SLOT + 40) / 86_400, 6);
    db.close();
  });

  it("第一道关卡:满 3 天且完整的轮次不少于 99% 才算过", () => {
    const db = openDb(":memory:");
    const slots3d = (GATE_A_DAYS * 86_400) / SLOT; // 864
    // 记录了 3 天零 1 小时;最近 3 天里缺 8 格(864 格里 856 格完整 = 99.07%)。
    const from = T0 - GATE_A_DAYS * 86_400 - 3600;
    fill(db, from, slots3d + 12, {
      skip: [20, 21, 22, 23, 500, 501, 502, 503],
    });
    const s = readSeriesStatus(db, T0 + 30);
    const w = s.windows[1];
    expect(w).toMatchObject({
      hours: 72,
      expected: 864,
      complete: 856,
      missed: 8,
    });
    expect(w.ratio).toBeGreaterThanOrEqual(GATE_A_COMPLETE_RATIO);
    expect(s.gateA.verdict).toBe("ok");
    expect(s.windows[0]).toMatchObject({
      hours: 24,
      expected: 288,
      complete: 288,
    });

    // 再缺一格(855 / 864 = 98.96%):不过。
    db.prepare("DELETE FROM series_sweep WHERE ts = ?").run(T0 - 3600);
    expect(readSeriesStatus(db, T0 + 30).gateA.verdict).toBe("incomplete");
    db.close();
  });

  it("比例够、天数不够:short", () => {
    const db = openDb(":memory:");
    fill(db, T0 - 86_400, 288);
    const s = readSeriesStatus(db, T0 + 30);
    expect(s.gateA).toMatchObject({ ratio: 1, verdict: "short" });
    expect(s.gateA.days).toBeCloseTo(1, 2);
    // 不满 3 天时,3 天那一格只数有记录以来的这一天。
    expect(s.windows[1]).toMatchObject({ expected: 288, complete: 288 });
    db.close();
  });

  it("超过 20 分钟没有完整的一轮:过期;最近一轮带着它的报错", () => {
    const db = openDb(":memory:");
    fill(db, T0, 3);
    sweepRow(db, T0 + 3 * SLOT, 0, "gamma /markets/keyset page 4: HTTP 502");
    const last = T0 + 2 * SLOT;
    expect(readSeriesStatus(db, last + 20 * 60).stale).toBe(false);
    const s = readSeriesStatus(db, last + 20 * 60 + 1);
    expect(s.stale).toBe(true);
    expect(s.lastCompleteAt).toBe(last);
    expect(s.lastSweep).toMatchObject({
      ts: T0 + 3 * SLOT,
      complete: false,
      error: "gamma /markets/keyset page 4: HTTP 502",
    });
    db.close();
  });

  it("一轮完整的都还没有:从第一轮算起满 20 分钟才算过期", () => {
    const db = openDb(":memory:");
    sweepRow(db, T0, 0, "fetch failed");
    const early = readSeriesStatus(db, T0 + 90);
    expect(early.stale).toBe(false);
    expect(early.lastCompleteAt).toBeNull();
    expect(early.lastSweep).toMatchObject({
      complete: false,
      error: "fetch failed",
    });
    sweepRow(db, T0 + SLOT, 0, "fetch failed");
    expect(readSeriesStatus(db, T0 + 20 * 60).stale).toBe(false);
    expect(readSeriesStatus(db, T0 + 20 * 60 + 1).stale).toBe(true);
    db.close();
  });

  it("总表、字典、卷线进度、全站读数、上游计量", () => {
    const db = openDb(":memory:");
    fill(db, T0, 2);
    const now = T0 + 2 * SLOT + 30;
    const latest = db.prepare(
      `INSERT INTO market_latest (condition_id, rank, seen_at, short_window, category)
       VALUES (?, ?, ?, ?, ?)`,
    );
    latest.run("0x1", 1, now - 10, 0, "Sports");
    latest.run("0x2", 2, now - 10, 0, null);
    latest.run("0x3", 3, now - 10, 1, null);
    latest.run("0x4", 4, now - 3600, 0, null); // 一小时前见到的:不在这一轮里
    const market = db.prepare(
      "INSERT INTO series_market (condition_id, first_seen, updated_at) VALUES (?, 0, 0)",
    );
    for (const c of ["0x1", "0x2", "0x4"]) market.run(c);
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      ROLLED_HOUR_KEY,
      String(T0 - 3600),
    );
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      FIRST_HOUR_KEY,
      String(T0 - 7200),
    );
    db.prepare(
      "INSERT INTO series_global (ts, oi, pusd, read_at) VALUES (?, ?, ?, ?)",
    ).run(T0, 323549729, null, T0 + 25);
    const call = db.prepare(
      "INSERT INTO upstream_calls (bucket, label, calls, transient, rate_limited, errors, ms) VALUES (?, ?, ?, 0, ?, ?, 100)",
    );
    call.run(now - 600, "marketSnapshot", 20, 1, 0);
    call.run(now - 300, "marketSnapshot", 10, 0, 2);
    call.run(now - 300, "globalOi", 2, 0, 0);
    call.run(now - 300, "fetchTrades", 500, 9, 9); // 别的循环的不算
    call.run(now - 25 * 3600, "marketSnapshot", 999, 0, 0); // 超过 24 小时的不算

    const s = readSeriesStatus(db, now);
    expect(s.latest).toEqual({ markets: 3, shortWindow: 1, uncategorized: 1 });
    expect(s.dictionary).toBe(3);
    expect(s.rolledHour).toBe(T0 - 3600);
    expect(s.firstHour).toBe(T0 - 7200);
    expect(s.global).toEqual({
      ts: T0,
      oi: 323549729,
      pusd: null,
      readAt: T0 + 25,
    });
    expect(s.globalStale).toBe(false);
    expect(s.upstream).toEqual([
      { label: "globalOi", calls: 2, rateLimited: 0, errors: 0 },
      { label: "marketSnapshot", calls: 30, rateLimited: 1, errors: 2 },
    ]);
    // 全站读数那一格比 40 分钟还早:过期。
    expect(readSeriesStatus(db, T0 + 40 * 60 + 1).globalStale).toBe(true);
    db.close();
  });
});
