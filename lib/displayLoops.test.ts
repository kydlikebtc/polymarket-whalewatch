import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { readDisplayLoops, type DisplayLoopStatus } from "./displayLoops";
import { markEngineStart } from "./heartbeat";
import { utcDay } from "./oiSnapshot";

const H = 3600;
const DAY = 86_400;
// 2027-01-15 00:00 UTC
const D0 = Date.UTC(2027, 0, 15) / 1000;

let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

const setConfig = (key: string, value: unknown) =>
  db
    .prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)")
    .run(key, JSON.stringify(value));

const snapshotRun = (over: Record<string, unknown> = {}) =>
  setConfig("smart_positions_run", {
    startedAt: D0 + 10 * H,
    finishedAt: D0 + 10 * H + 120,
    pool: 320,
    skippedMm: 4,
    ok: 318,
    failed: 2,
    truncated: 1,
    rows: 4_100,
    firstError: "positions 500",
    ...over,
  });

const position = (wallet: string, fetchedAt: number) =>
  db
    .prepare(
      `INSERT INTO smart_positions (wallet, condition_id, outcome_index, size, cost_usd, value_usd, fetched_at)
       VALUES (?, ?, 0, 10, 5, 6, ?)`,
    )
    .run(wallet, `0x${"1".repeat(64)}`, fetchedAt);

const comboRun = (over: Record<string, unknown> = {}) =>
  setConfig("combo_poll", {
    startedAt: D0 + 10 * H,
    finishedAt: D0 + 10 * H + 3,
    ok: true,
    error: null,
    pages: 1,
    inserted: 2,
    gap: false,
    newestTs: D0 + 10 * H - 30,
    lastOkAt: D0 + 10 * H + 3,
    detailsOk: 4,
    detailsFailed: 1,
    refreshed: 0,
    purgedAt: null,
    ...over,
  });

const oiRun = (over: Record<string, unknown> = {}) =>
  setConfig("oi_snapshot", {
    day: utcDay(D0),
    startedAt: D0 + 30 * 60,
    finishedAt: D0 + 50 * 60,
    passes: 2,
    markets: 4_000,
    stored: 3_990,
    failed: 10,
    missing: 0,
    complete: false,
    waitedForDaily: true,
    negRiskTries: 1,
    negRiskPending: 0,
    error: "oi 500",
    ...over,
  });

const oiReading = (day: string, cid: string, readAt: number) =>
  db
    .prepare(
      "INSERT INTO market_oi (snap_day, condition_id, value, read_at) VALUES (?, ?, 1000, ?)",
    )
    .run(day, cid, readAt);

const loopOf = (now: number, loop: string): DisplayLoopStatus => {
  const r = readDisplayLoops(db, now);
  const l = r.loops.find((x) => x.loop === loop);
  if (!l) throw new Error(`no ${loop}`);
  return l;
};

describe("readDisplayLoops", () => {
  it("新库、引擎从没跑过:四条都没有记录,判不了(不判过期)", () => {
    const r = readDisplayLoops(db, D0);
    expect(r.engineStartedAt).toBeNull();
    expect(r.loops.map((l) => l.loop)).toEqual([
      "smart_positions",
      "combos",
      "oi_snapshot",
      "settlement_watch",
    ]);
    for (const l of r.loops) {
      expect(l).toEqual({
        loop: l.loop,
        lastOkAt: null,
        ageSec: null,
        dueBy: null,
        stale: false,
        missing: true,
        run: null,
      });
    }
    expect(r.staleLoops).toEqual([]);
  });

  it("引擎起来了但还没有过一次成功:宽限与页面的过期线同长,过了才判过期", () => {
    const start = D0 + 10 * H;
    markEngineStart(db, start);
    // 持仓 3 小时、组合单 15 分钟。
    expect(loopOf(start + 3 * H, "smart_positions")).toMatchObject({
      dueBy: start + 3 * H,
      stale: false,
      missing: true,
    });
    expect(loopOf(start + 3 * H + 1, "smart_positions").stale).toBe(true);
    expect(loopOf(start + 15 * 60 + 1, "combos").stale).toBe(true);
    // 结算进度 30 分钟。
    expect(loopOf(start + 30 * 60, "settlement_watch").stale).toBe(false);
    expect(loopOf(start + 30 * 60 + 1, "settlement_watch").stale).toBe(true);
    // 未平仓量一天只在 UTC 0–6 点开拍:等到启动那天的下一天 UTC 4 点。
    const oi = loopOf(start + 10 * H, "oi_snapshot");
    expect(oi.dueBy).toBe(D0 + DAY + 4 * H - 1);
    expect(oi.stale).toBe(false);
    expect(loopOf(D0 + DAY + 4 * H, "oi_snapshot").stale).toBe(true);

    // 跑过但一直没成功(组合单成交流一次都没读到):不算 missing,照样按宽限判。
    comboRun({ ok: false, lastOkAt: null, detailsOk: 0, detailsFailed: 0 });
    expect(loopOf(start + 60, "combos")).toMatchObject({
      lastOkAt: null,
      missing: false,
      stale: false,
      run: { unit: "lookups", total: 0, failed: 0, wholeFailed: true },
    });
    expect(loopOf(start + 16 * 60, "combos").stale).toBe(true);
  });

  it("持仓快照:数据时刻取最新一张快照,不取上一轮;过期线 3 小时,恰好 3 小时不算", () => {
    position("0xa", D0 + 9 * H);
    position("0xb", D0 + 9 * H + 50);
    // 上一轮整轮失败:行还是上一张的。
    snapshotRun({ ok: 0, failed: 320 });
    const at = D0 + 9 * H + 50;
    expect(loopOf(at + 3 * H, "smart_positions")).toEqual({
      loop: "smart_positions",
      lastOkAt: at,
      ageSec: 3 * H,
      dueBy: at + 3 * H,
      stale: false,
      missing: false,
      run: {
        startedAt: D0 + 10 * H,
        finishedAt: D0 + 10 * H + 120,
        unit: "wallets",
        total: 320,
        failed: 320,
        wholeFailed: true,
      },
    });
    const r = readDisplayLoops(db, at + 3 * H + 1);
    expect(r.staleLoops).toEqual(["smart_positions"]);
    // 原始报错不出。
    expect(JSON.stringify(r)).not.toContain("positions 500");
  });

  it("持仓快照:池子是空的,那一轮照样算成了", () => {
    snapshotRun({ pool: 0, ok: 0, failed: 0, rows: 0 });
    expect(loopOf(D0 + 11 * H, "smart_positions")).toMatchObject({
      lastOkAt: D0 + 10 * H + 120,
      stale: false,
      run: { total: 0, wholeFailed: false },
    });
  });

  it("组合单:数据时刻是最近一次读到成交流;这一轮没读到但还没过 15 分钟,不算过期", () => {
    comboRun({
      ok: false,
      error: "trades 503",
      finishedAt: D0 + 10 * H + 600,
      lastOkAt: D0 + 10 * H,
    });
    expect(loopOf(D0 + 10 * H + 15 * 60, "combos")).toEqual({
      loop: "combos",
      lastOkAt: D0 + 10 * H,
      ageSec: 15 * 60,
      dueBy: D0 + 10 * H + 15 * 60,
      stale: false,
      missing: false,
      run: {
        startedAt: D0 + 10 * H,
        finishedAt: D0 + 10 * H + 600,
        unit: "lookups",
        total: 5,
        failed: 1,
        wholeFailed: true,
      },
    });
    expect(loopOf(D0 + 10 * H + 15 * 60 + 1, "combos").stale).toBe(true);
  });

  it("未平仓量:数据时刻是最新那天的读数时刻;过了下一天 UTC 4 点才算过期,与看板同一个时刻", () => {
    const day = utcDay(D0);
    oiReading(utcDay(D0 - DAY), "0xc1", D0 - DAY + 40 * 60);
    oiReading(day, "0xc1", D0 + 40 * 60);
    oiReading(day, "0xc2", D0 + 52 * 60);
    oiRun();
    const due = D0 + DAY + 4 * H - 1;
    expect(loopOf(D0 + 20 * H, "oi_snapshot")).toEqual({
      loop: "oi_snapshot",
      lastOkAt: D0 + 52 * 60,
      ageSec: 20 * H - 52 * 60,
      dueBy: due,
      stale: false,
      missing: false,
      run: {
        startedAt: D0 + 30 * 60,
        finishedAt: D0 + 50 * 60,
        unit: "markets",
        total: 4_000,
        failed: 10,
        wholeFailed: false,
      },
    });
    // 看板:latestDay < utcDay(now − 4h) 才算旧。两边在同一秒翻。
    for (const now of [due, due + 1]) {
      expect(loopOf(now, "oi_snapshot").stale).toBe(day < utcDay(now - 4 * H));
    }
    expect(loopOf(due + 1, "oi_snapshot").stale).toBe(true);

    // 这一天一个市场都还没存下:整轮没成。
    oiRun({ day: utcDay(D0 + DAY), stored: 0, failed: 4_000 });
    expect(loopOf(D0 + DAY + 2 * H, "oi_snapshot").run).toMatchObject({
      wholeFailed: true,
      failed: 4_000,
    });
  });

  it("结算进度:数据时刻是最近一轮成功的查询,过期线 30 分钟;这一轮全查失败算整轮没成,报错原文不出", () => {
    db.prepare(
      "INSERT OR REPLACE INTO config (key, value) VALUES ('settlement_watch_run', ?)",
    ).run(
      JSON.stringify({
        startedAt: D0 + 10 * H,
        finishedAt: D0 + 10 * H + 20,
        tracked: 50,
        due: 12,
        checked: 12,
        failed: 12,
        changes: 0,
        lastOkAt: D0 + 9 * H + 50 * 60,
        firstError: "fetchResolution 503 secret-detail",
      }),
    );
    const at = D0 + 9 * H + 50 * 60;
    expect(loopOf(at + 30 * 60, "settlement_watch")).toEqual({
      loop: "settlement_watch",
      lastOkAt: at,
      ageSec: 30 * 60,
      dueBy: at + 30 * 60,
      stale: false,
      missing: false,
      run: {
        startedAt: D0 + 10 * H,
        finishedAt: D0 + 10 * H + 20,
        unit: "markets",
        total: 12,
        failed: 12,
        wholeFailed: true,
      },
    });
    const r = readDisplayLoops(db, at + 30 * 60 + 1);
    expect(r.staleLoops).toContain("settlement_watch");
    expect(JSON.stringify(r)).not.toContain("secret-detail");
  });
});
