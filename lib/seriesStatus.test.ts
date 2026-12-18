import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { FLOW_SETTLE_SEC } from "./flowBuckets";
import { KALSHI_LABEL } from "./kalshi";
import { KALSHI_RUN_KEY, KALSHI_STALE_AFTER_SEC } from "./kalshiSweep";
import {
  BOARDS_LABEL,
  BOARDS_RUN_KEY,
  BOARDS_STALE_AFTER_SEC,
} from "./officialBoards";
import { HOURLY_OI_TOP } from "./seriesOi";
import { FIRST_HOUR_KEY, HOUR_SEC, ROLLED_HOUR_KEY } from "./seriesRollup";
import {
  FLOW_DUE_AFTER_SEC,
  FLOW_STALE_AFTER_SEC,
  FLOW_WINDOW_HOURS,
  GATE_A_COMPLETE_RATIO,
  GATE_A_DAYS,
  OI_STALE_AFTER_SEC,
  OI_STALE_MIN_SWEEPS,
  readSeriesStatus,
  WIPEOUT_EMPTY_MIN_MARKETS,
  WIPEOUT_STALE_AFTER_SEC,
} from "./seriesStatus";
import {
  WIPEOUT_GAPS_KEY,
  WIPEOUT_RUN_KEY,
  WIPEOUT_SINCE_KEY,
  WIPEOUT_STEP_SEC,
} from "./settleWipeout";
import { YIELD_RUN_KEY, YIELD_STALE_AFTER_SEC } from "./yieldSweep";
import {
  REWARDS_LABEL,
  REWARDS_RUN_KEY,
  REWARDS_STALE_AFTER_SEC,
} from "./rewards";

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
      oi: { top: 0, readThisHour: 0, readLastHour: 0, lastReadAt: null },
      oiStale: false,
      flow: {
        firstHour: null,
        lastRunAt: null,
        lastSettled: null,
        expected: 0,
        settled: 0,
      },
      flowStale: false,
      wipeout: {
        lastRunAt: null,
        since: null,
        gaps: 0,
        lastGap: null,
        markets24h: 0,
        unreadable24h: 0,
        cost24h: 0,
        withHolders24h: 0,
        lastClosedAt: null,
      },
      wipeoutStale: false,
      wipeoutEmpty: false,
      yieldRun: null,
      yieldStale: false,
      boardsRun: null,
      boardsStale: false,
      clarifyRun: null,
      clarifyStale: false,
      mmRun: null,
      mmStale: false,
      kalshiRun: null,
      kalshiStale: false,
      gateA: {
        needDays: GATE_A_DAYS,
        needRatio: GATE_A_COMPLETE_RATIO,
        days: 0,
        ratio: null,
        verdict: "none",
      },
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
    call.run(now - 300, "hourlyOi", 60, 3, 1);
    call.run(now - 300, "wipeoutList", 1, 0, 0);
    call.run(now - 300, "wipeoutHolders", 4, 1, 0);
    call.run(now - 300, "negRiskSums", 15, 0, 0);
    call.run(now - 300, "tailBooks", 300, 0, 4);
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
      { label: "hourlyOi", calls: 60, rateLimited: 3, errors: 1 },
      { label: "marketSnapshot", calls: 30, rateLimited: 1, errors: 2 },
      { label: "negRiskSums", calls: 15, rateLimited: 0, errors: 0 },
      { label: "tailBooks", calls: 300, rateLimited: 0, errors: 4 },
      { label: "wipeoutHolders", calls: 4, rateLimited: 1, errors: 0 },
      { label: "wipeoutList", calls: 1, rateLimited: 0, errors: 0 },
    ]);
    // 全站读数那一格比 40 分钟还早:过期。
    expect(readSeriesStatus(db, T0 + 40 * 60 + 1).globalStale).toBe(true);
    db.close();
  });
});

// ---------------------------------------------------------------- 逐小时未平仓量

/** 总表的一行:序号当 condition id、字典 id 和排名用。 */
function latestRow(
  db: DB,
  n: number,
  seenAt: number,
  o: {
    rank?: number;
    short?: boolean;
    oi?: number | null;
    oiAt?: number | null;
  } = {},
): void {
  db.prepare(
    `INSERT INTO market_latest
       (condition_id, market_id, rank, seen_at, short_window, oi, oi_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    "0x" + n.toString(16),
    o.short ? null : n,
    o.rank ?? n,
    seenAt,
    o.short ? 1 : 0,
    o.oi ?? null,
    o.oiAt ?? null,
  );
}

function oiBar(db: DB, marketId: number, ts: number, oi: number | null): void {
  db.prepare(
    "INSERT INTO series_market_1h (market_id, ts, oi, n) VALUES (?, ?, ?, 0)",
  ).run(marketId, ts, oi);
}

describe("readSeriesStatus:逐小时未平仓量", () => {
  it("该读的市场里这一小时读了几个、上一小时读了几个、最近一次读数的时刻", () => {
    const db = openDb(":memory:");
    const now = T0 + 20 * 60;
    const seen = now - 60;
    latestRow(db, 1, seen, { oi: 500, oiAt: T0 + 150 });
    latestRow(db, 2, seen, { oi: 600, oiAt: T0 + 450 });
    // 上一小时读的,这一小时还没轮到。
    latestRow(db, 3, seen, { oi: 700, oiAt: T0 - 1_800 });
    latestRow(db, 4, seen);
    // 不在该读的范围里:排名在 500 以外、短周期盘、11 分钟没再见到的。
    latestRow(db, 5, seen, { rank: HOURLY_OI_TOP + 1, oiAt: T0 + 200 });
    latestRow(db, 6, seen, { short: true });
    latestRow(db, 7, now - 661, { oi: 900, oiAt: T0 + 900 });
    // 上一小时的小时线:1、3 有读数;4 那一行在,但 oi 是空的;5 不在范围里。
    oiBar(db, 1, T0 - HOUR_SEC, 480);
    oiBar(db, 3, T0 - HOUR_SEC, 700);
    oiBar(db, 4, T0 - HOUR_SEC, null);
    oiBar(db, 5, T0 - HOUR_SEC, 50);
    // 这一小时的小时线不算进「上一小时」。
    oiBar(db, 2, T0, 600);

    const s = readSeriesStatus(db, now);
    expect(s.oi).toEqual({
      top: 4,
      readThisHour: 2,
      readLastHour: 2,
      // 最近一次读数不限范围:只要有一个市场读到了,就说明这条循环在跑。
      lastReadAt: T0 + 900,
    });
    db.close();
  });

  it("快照照常在跑、却超过 90 分钟没有新读数:过期", () => {
    const db = openDb(":memory:");
    const now = T0 + 3 * HOUR_SEC;
    // 近 90 分钟每一格都有完整的一轮。
    fill(db, now - OI_STALE_AFTER_SEC, 18);
    latestRow(db, 1, now - 60, { oi: 5, oiAt: now - OI_STALE_AFTER_SEC });
    expect(readSeriesStatus(db, now).oiStale).toBe(false);
    db.prepare("UPDATE market_latest SET oi_at = oi_at - 1").run();
    expect(readSeriesStatus(db, now).oiStale).toBe(true);
    db.close();
  });

  it("一个读数都还没有:快照跑满 15 轮之后才算过期", () => {
    const db = openDb(":memory:");
    const now = T0 + 3 * HOUR_SEC;
    latestRow(db, 1, now - 60);
    fill(db, now - (OI_STALE_MIN_SWEEPS - 1) * SLOT, OI_STALE_MIN_SWEEPS - 1);
    expect(readSeriesStatus(db, now).oiStale).toBe(false);
    sweepRow(db, now - OI_STALE_MIN_SWEEPS * SLOT);
    expect(readSeriesStatus(db, now).oiStale).toBe(true);
    db.close();
  });

  it("快照自己停了、或者没有该读的市场:不另外报未平仓量过期", () => {
    const db = openDb(":memory:");
    const now = T0 + 3 * HOUR_SEC;
    // 快照 2 小时前就停了:近 90 分钟没有完整的轮次。
    fill(db, now - 4 * HOUR_SEC, 24);
    latestRow(db, 1, now - 60, { oi: 5, oiAt: now - 3 * HOUR_SEC });
    const stopped = readSeriesStatus(db, now);
    expect(stopped.stale).toBe(true);
    expect(stopped.oiStale).toBe(false);

    // 快照在跑,但总表里只有短周期盘。
    const db2 = openDb(":memory:");
    fill(db2, now - OI_STALE_AFTER_SEC, 18);
    latestRow(db2, 1, now - 60, { short: true });
    expect(readSeriesStatus(db2, now)).toMatchObject({
      oi: { top: 0 },
      oiStale: false,
    });
    db.close();
    db2.close();
  });
});

// ---------------------------------------------------------------- 大单资金流

/** 资金流一个小时的流水;默认读全并定稿。 */
function flowHour(
  db: DB,
  ts: number,
  o: {
    through?: number;
    updatedAt?: number;
    fills?: number;
    usd?: number;
  } = {},
): void {
  db.prepare(
    "INSERT INTO series_flow_hour (ts, through, fills, usd, updated_at) VALUES (?, ?, ?, ?, ?)",
  ).run(
    ts,
    o.through ?? ts + HOUR_SEC,
    o.fills ?? 100,
    o.usd ?? 1_000_000,
    o.updatedAt ?? ts + HOUR_SEC + FLOW_SETTLE_SEC,
  );
}

describe("readSeriesStatus:大单资金流", () => {
  it("最近定稿的小时、最近一次重算、近 24 个该定稿的小时里读全了几个", () => {
    const db = openDb(":memory:");
    // 03:20:02:00 那一小时刚过了该定稿的时刻(03:15)。
    const now = T0 + 20 * 60;
    // 30 个定稿的小时,到 02:00 那一小时为止;其中两个没读全。
    for (let i = 1; i <= 30; i++) flowHour(db, T0 - i * HOUR_SEC);
    // 05 小时前那一个:只读到一半(窗口被截短,后来再也没盖住它的开头)。
    db.prepare(
      "UPDATE series_flow_hour SET through = ts + 1800, updated_at = ts + 1800 WHERE ts = ?",
    ).run(T0 - 5 * HOUR_SEC);
    // 09 小时前那一个:读到了末尾,但没等到定稿那一次重算。
    db.prepare(
      "UPDATE series_flow_hour SET updated_at = ts + ? WHERE ts = ?",
    ).run(HOUR_SEC + 120, T0 - 9 * HOUR_SEC);
    // 02:00 那一小时:最新定稿的。
    db.prepare(
      "UPDATE series_flow_hour SET fills = 1284, usd = 18400000 WHERE ts = ?",
    ).run(T0 - HOUR_SEC);
    // 当前这一小时:5 分钟前重算过。
    flowHour(db, T0, { through: now - 300, updatedAt: now - 300, fills: 40 });

    const s = readSeriesStatus(db, now);
    expect(s.flow).toEqual({
      firstHour: T0 - 30 * HOUR_SEC,
      lastRunAt: now - 300,
      lastSettled: { ts: T0 - HOUR_SEC, fills: 1284, usd: 18_400_000 },
      expected: FLOW_WINDOW_HOURS,
      settled: FLOW_WINDOW_HOURS - 2,
    });
    expect(s.flowStale).toBe(false);
    db.close();
  });

  it("刚过完的小时在定稿的等待加一轮的间隔之内不算进「该定稿」", () => {
    const db = openDb(":memory:");
    for (let i = 1; i <= 3; i++) flowHour(db, T0 - i * HOUR_SEC);
    // 02:00 那一小时在 03:05 重算过一次(读全了),还没定稿。
    db.prepare("UPDATE series_flow_hour SET updated_at = ? WHERE ts = ?").run(
      T0 + 300,
      T0 - HOUR_SEC,
    );
    const before = readSeriesStatus(db, T0 + FLOW_DUE_AFTER_SEC - 1);
    expect(before.flow).toMatchObject({ expected: 2, settled: 2 });
    expect(before.flow.lastSettled?.ts).toBe(T0 - 2 * HOUR_SEC);
    // 到了该定稿的时刻还没定稿:算一个没读全的。
    const after = readSeriesStatus(db, T0 + FLOW_DUE_AFTER_SEC);
    expect(after.flow).toMatchObject({ expected: 3, settled: 2 });
    db.close();
  });

  it("记录不满 24 小时:只数有记录以来的小时", () => {
    const db = openDb(":memory:");
    flowHour(db, T0 - 2 * HOUR_SEC);
    flowHour(db, T0 - HOUR_SEC);
    flowHour(db, T0, { through: T0 + 900, updatedAt: T0 + 900 });
    const s = readSeriesStatus(db, T0 + 20 * 60);
    expect(s.flow).toMatchObject({
      firstHour: T0 - 2 * HOUR_SEC,
      expected: 2,
      settled: 2,
    });
    db.close();
  });

  it("只有当前这一小时:还没有该定稿的,也没有定稿的", () => {
    const db = openDb(":memory:");
    flowHour(db, T0, { through: T0 + 300, updatedAt: T0 + 300 });
    const s = readSeriesStatus(db, T0 + 400);
    expect(s.flow).toEqual({
      firstHour: T0,
      lastRunAt: T0 + 300,
      lastSettled: null,
      expected: 0,
      settled: 0,
    });
    db.close();
  });

  it("超过 30 分钟没重算:过期", () => {
    const db = openDb(":memory:");
    flowHour(db, T0, { through: T0 + 300, updatedAt: T0 + 300 });
    const at = T0 + 300 + FLOW_STALE_AFTER_SEC;
    expect(readSeriesStatus(db, at).flowStale).toBe(false);
    expect(readSeriesStatus(db, at + 1).flowStale).toBe(true);
    db.close();
  });
});

// ---------------------------------------------------------------- 结算清零记录

describe("readSeriesStatus:结算清零记录", () => {
  const setConfig = (db: DB, key: string, value: string | number): void => {
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      key,
      String(value),
    );
  };
  const wipeoutRow = (
    db: DB,
    n: number,
    closedAt: number,
    holders: number | null,
    cost: number | null,
  ): void => {
    db.prepare(
      `INSERT INTO settle_wipeout (condition_id, closed_at, read_at, loser, holders, cost)
       VALUES (?, ?, ?, 1, ?, ?)`,
    ).run("0x" + n.toString(16), closedAt, closedAt + 400, holders, cost);
  };

  it("近 24 小时结算的市场:记了几个、没读到名单的几个、清零的成本,最新的结算时刻", () => {
    const db = openDb(":memory:");
    setConfig(db, WIPEOUT_RUN_KEY, T0 - 120);
    setConfig(db, WIPEOUT_SINCE_KEY, T0 - 5 * 24 * HOUR_SEC);
    wipeoutRow(db, 1, T0 - 600, 80, 1_250_000);
    wipeoutRow(db, 2, T0 - 7200, 3, 34_567);
    wipeoutRow(db, 3, T0 - 9000, null, null); // 没读到名单
    wipeoutRow(db, 4, T0 - 9100, 0, 0); // 输的一侧没有人
    wipeoutRow(db, 5, T0 - 24 * HOUR_SEC, 9, 100); // 正好 24 小时前:算
    wipeoutRow(db, 6, T0 - 24 * HOUR_SEC - 1, 9, 999_999); // 更早的不算
    const s = readSeriesStatus(db, T0);
    expect(s.wipeout).toEqual({
      lastRunAt: T0 - 120,
      since: T0 - 5 * 24 * HOUR_SEC,
      gaps: 0,
      lastGap: null,
      markets24h: 5,
      unreadable24h: 1,
      cost24h: 1_284_667,
      withHolders24h: 3,
      lastClosedAt: T0 - 600,
    });
    expect(s.wipeoutStale).toBe(false);
    expect(s.wipeoutEmpty).toBe(false);
    db.close();
  });

  it("中间没列到的那几段:有几段、最近的是哪一段", () => {
    const db = openDb(":memory:");
    setConfig(db, WIPEOUT_RUN_KEY, T0);
    setConfig(db, WIPEOUT_SINCE_KEY, T0 - 90 * 24 * HOUR_SEC);
    setConfig(
      db,
      WIPEOUT_GAPS_KEY,
      JSON.stringify([
        [T0 - 900_000, T0 - 800_000],
        [T0 - 500_000, T0 - 400_000],
      ]),
    );
    const s = readSeriesStatus(db, T0);
    expect(s.wipeout.gaps).toBe(2);
    expect(s.wipeout.lastGap).toEqual({ from: T0 - 500_000, to: T0 - 400_000 });
    db.close();
  });

  it("读到名单的市场满 10 个、输的一侧却全是 0 人:提醒(上游可能只给赢的一侧了)", () => {
    const db = openDb(":memory:");
    setConfig(db, WIPEOUT_RUN_KEY, T0);
    for (let i = 1; i < WIPEOUT_EMPTY_MIN_MARKETS; i++) {
      wipeoutRow(db, i, T0 - 60 * i, 0, 0);
    }
    wipeoutRow(db, 50, T0 - 5000, null, null); // 没读到名单的不算数
    expect(readSeriesStatus(db, T0).wipeoutEmpty).toBe(false); // 才 9 个
    wipeoutRow(db, 51, T0 - 5100, 0, 0);
    expect(readSeriesStatus(db, T0).wipeoutEmpty).toBe(true);
    // 有一个市场名单上有人就不提醒。
    wipeoutRow(db, 52, T0 - 5200, 4, 900);
    expect(readSeriesStatus(db, T0).wipeoutEmpty).toBe(false);
    db.close();
  });

  it("跑成过、却超过 40 分钟没有再跑成一轮:过期;还没跑成过不算", () => {
    const db = openDb(":memory:");
    expect(readSeriesStatus(db, T0).wipeoutStale).toBe(false);
    setConfig(db, WIPEOUT_RUN_KEY, T0);
    const at = T0 + WIPEOUT_STALE_AFTER_SEC;
    expect(readSeriesStatus(db, at).wipeoutStale).toBe(false);
    expect(readSeriesStatus(db, at + 1).wipeoutStale).toBe(true);
    // 过期的线是连着四轮没跑成。
    expect(WIPEOUT_STALE_AFTER_SEC).toBe(4 * WIPEOUT_STEP_SEC);
    db.close();
  });
});

// ---------------------------------------------------------------- 尾盘年化与加总偏离

describe("readSeriesStatus:尾盘年化与加总偏离", () => {
  const setConfig = (db: DB, key: string, value: string): void => {
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      key,
      value,
    );
  };

  it("带上最近一轮;跑成过、却超过 40 分钟没再跑成算停了", () => {
    const db = openDb(":memory:");
    setConfig(
      db,
      YIELD_RUN_KEY,
      JSON.stringify({
        startedAt: T0,
        events: 150,
        eventsRead: 150,
        lastOkAt: T0 - 600,
      }),
    );
    const s = readSeriesStatus(db, T0);
    expect(s.yieldRun).toMatchObject({
      startedAt: T0,
      eventsRead: 150,
      lastOkAt: T0 - 600,
    });
    expect(s.yieldStale).toBe(false);
    expect(
      readSeriesStatus(db, T0 - 600 + YIELD_STALE_AFTER_SEC).yieldStale,
    ).toBe(false);
    expect(
      readSeriesStatus(db, T0 - 600 + YIELD_STALE_AFTER_SEC + 1).yieldStale,
    ).toBe(true);
    // 还没跑成过:不算停了(运营页另说「还没跑成过」)。
    setConfig(
      db,
      YIELD_RUN_KEY,
      JSON.stringify({ startedAt: T0, lastOkAt: null }),
    );
    expect(readSeriesStatus(db, T0 + 86_400).yieldStale).toBe(false);
    db.close();
  });
});

// ---------------------------------------------------------------- 官方盈利榜

describe("readSeriesStatus:官方盈利榜", () => {
  const setConfig = (db: DB, key: string, value: string): void => {
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      key,
      value,
    );
  };

  it("带上最近一轮;读到过、却超过 40 分钟没再读到一张算停了", () => {
    const db = openDb(":memory:");
    setConfig(
      db,
      BOARDS_RUN_KEY,
      JSON.stringify({
        startedAt: T0,
        ms: 900,
        ok: [],
        failed: ["day", "week", "month", "all"],
        rows: 0,
        error: "day: timeout",
        lastOkAt: T0 - 600,
      }),
    );
    const s = readSeriesStatus(db, T0);
    expect(s.boardsRun).toMatchObject({
      startedAt: T0,
      failed: ["day", "week", "month", "all"],
      lastOkAt: T0 - 600,
    });
    expect(s.boardsStale).toBe(false);
    expect(
      readSeriesStatus(db, T0 - 600 + BOARDS_STALE_AFTER_SEC).boardsStale,
    ).toBe(false);
    expect(
      readSeriesStatus(db, T0 - 600 + BOARDS_STALE_AFTER_SEC + 1).boardsStale,
    ).toBe(true);
    // 还没读到过:不算停了(运营页另说「还没读到过」)。
    setConfig(
      db,
      BOARDS_RUN_KEY,
      JSON.stringify({ startedAt: T0, lastOkAt: null }),
    );
    expect(readSeriesStatus(db, T0 + 86_400).boardsStale).toBe(false);
    db.close();
  });

  it("这条循环的上游调用也算进调用数", () => {
    const db = openDb(":memory:");
    db.prepare(
      `INSERT INTO upstream_calls (bucket, label, calls, rate_limited, errors)
       VALUES (?, ?, 4, 0, 1)`,
    ).run(T0 - 3600, BOARDS_LABEL);
    expect(readSeriesStatus(db, T0).upstream).toContainEqual(
      expect.objectContaining({ label: BOARDS_LABEL, calls: 4, errors: 1 }),
    );
    db.close();
  });
});

// ---------------------------------------------------------------- 跨平台价差(Kalshi)

describe("readSeriesStatus:跨平台价差", () => {
  const setConfig = (db: DB, key: string, value: string): void => {
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      key,
      value,
    );
  };

  it("带上最近一轮;读到过报价、却超过 40 分钟没再读到算停了;上游调用算进来", () => {
    const db = openDb(":memory:");
    setConfig(
      db,
      KALSHI_RUN_KEY,
      JSON.stringify({
        startedAt: T0,
        catalogEvents: 23_000,
        eventPairs: 120,
        quotedEvents: 0,
        quoteFailed: 10,
        lastOkAt: T0 - 600,
      }),
    );
    db.prepare(
      `INSERT INTO upstream_calls (bucket, label, calls, rate_limited, errors)
       VALUES (?, ?, 40, 2, 0)`,
    ).run(T0 - 3600, KALSHI_LABEL);
    const s = readSeriesStatus(db, T0);
    expect(s.kalshiRun).toMatchObject({
      startedAt: T0,
      catalogEvents: 23_000,
      quoteFailed: 10,
      lastOkAt: T0 - 600,
    });
    expect(s.kalshiStale).toBe(false);
    expect(s.upstream).toContainEqual(
      expect.objectContaining({
        label: KALSHI_LABEL,
        calls: 40,
        rateLimited: 2,
      }),
    );
    expect(
      readSeriesStatus(db, T0 - 600 + KALSHI_STALE_AFTER_SEC).kalshiStale,
    ).toBe(false);
    expect(
      readSeriesStatus(db, T0 - 600 + KALSHI_STALE_AFTER_SEC + 1).kalshiStale,
    ).toBe(true);
    // 还没读到过报价(目录还在翻):不算停了。
    setConfig(
      db,
      KALSHI_RUN_KEY,
      JSON.stringify({ startedAt: T0, catalogListing: true, lastOkAt: null }),
    );
    expect(readSeriesStatus(db, T0 + 86_400).kalshiStale).toBe(false);
    db.close();
  });
});

describe("readSeriesStatus:流动性奖励", () => {
  it("带上最近一轮;读到过、却超过 100 分钟没再读到算停了;上游调用算进来", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      REWARDS_RUN_KEY,
      JSON.stringify({
        startedAt: T0,
        ms: 16_000,
        pages: 15,
        kept: 7_258,
        totalRate: 93_956,
        complete: true,
        lastOkAt: T0 - 1800,
        lastCompleteAt: T0 - 1800,
      }),
    );
    db.prepare(
      `INSERT INTO upstream_calls (bucket, label, calls, rate_limited, errors)
       VALUES (?, ?, 15, 0, 1)`,
    ).run(T0 - 3600, REWARDS_LABEL);
    const s = readSeriesStatus(db, T0);
    expect(s.rewardsRun).toMatchObject({
      startedAt: T0,
      pages: 15,
      kept: 7_258,
      lastOkAt: T0 - 1800,
    });
    expect(s.rewardsStale).toBe(false);
    expect(s.upstream).toContainEqual(
      expect.objectContaining({ label: REWARDS_LABEL, calls: 15, errors: 1 }),
    );
    expect(
      readSeriesStatus(db, T0 - 1800 + REWARDS_STALE_AFTER_SEC).rewardsStale,
    ).toBe(false);
    expect(
      readSeriesStatus(db, T0 - 1800 + REWARDS_STALE_AFTER_SEC + 1)
        .rewardsStale,
    ).toBe(true);
    db.close();
  });

  it("还没跑过:null,不算停了", () => {
    const db = openDb(":memory:");
    const s = readSeriesStatus(db, T0);
    expect(s.rewardsRun).toBeNull();
    expect(s.rewardsStale).toBe(false);
    expect(s.rewardsBooks).toBeNull();
    db.close();
  });

  it("带上奖励估算(Z4)最近一次读盘口、算门槛的记录", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      "rewards_estimate_check",
      JSON.stringify({
        at: T0 - 600,
        asked: 200,
        read: 200,
        n: 98,
        rho: 0.946,
        passed: true,
      }),
    );
    expect(readSeriesStatus(db, T0).rewardsBooks).toMatchObject({
      at: T0 - 600,
      asked: 200,
      read: 200,
      n: 98,
      rho: 0.946,
      passed: true,
      failed: 0,
      error: null,
    });
    db.close();
  });
});
