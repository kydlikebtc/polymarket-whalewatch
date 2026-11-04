import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  LAG_KEEP_SEC,
  MAX_SPANS,
  readUpstreamLagHistory,
  recordUpstreamLag,
} from "./upstreamLag";
import type { FreshnessVerdict, UpstreamStatusReport } from "./upstreamStatus";

const MIN = 60;
// 一个整分钟的时刻:引擎在每分钟第 5 秒问。
const T0 = 1_800_000_000 - (1_800_000_000 % MIN);

function report(
  checkedAt: number,
  verdict: FreshnessVerdict,
  lagSec: number | null = 1,
): UpstreamStatusReport {
  return {
    checkedAt,
    verdict,
    error: verdict === "unreachable" ? "dataApiStatus 503" : null,
    freshness:
      verdict === "unreachable"
        ? null
        : {
            computedAt: checkedAt - 5,
            reportedAgeSec: 5,
            lagSec,
            worst: "pnl",
            mechanisms: [],
            cursors: null,
            maxSyncedBlock: null,
            minSyncedBlock: null,
            mostLagged: null,
          },
    thresholds: { slowLagSec: 120, staleSnapshotSec: 600 },
  };
}

let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

const rows = () =>
  db.prepare("SELECT * FROM upstream_lag ORDER BY minute").all() as Record<
    string,
    unknown
  >[];

describe("recordUpstreamLag", () => {
  it("一分钟一行:同一分钟再记就覆盖;延迟和最慢的那类只在量到了时记", () => {
    recordUpstreamLag(db, report(T0 + 5, "ok", 1.5));
    recordUpstreamLag(db, report(T0 + 40, "slow", 300));
    recordUpstreamLag(db, report(T0 + MIN + 5, "stale_snapshot", 7));
    recordUpstreamLag(db, report(T0 + 2 * MIN + 5, "unreachable", null));
    expect(rows()).toEqual([
      {
        minute: T0,
        checked_at: T0 + 40,
        verdict: "slow",
        lag_sec: 300,
        worst: "pnl",
      },
      // 快照旧了:里面那个 7 秒说的不是现在,不记。
      {
        minute: T0 + MIN,
        checked_at: T0 + MIN + 5,
        verdict: "stale_snapshot",
        lag_sec: null,
        worst: null,
      },
      {
        minute: T0 + 2 * MIN,
        checked_at: T0 + 2 * MIN + 5,
        verdict: "unreachable",
        lag_sec: null,
        worst: null,
      },
    ]);
  });

  it("只留 24 小时:记新的一行时删掉整整 24 小时前那一分钟及更早的", () => {
    recordUpstreamLag(db, report(T0 - LAG_KEEP_SEC + 5, "ok"));
    recordUpstreamLag(db, report(T0 - LAG_KEEP_SEC + MIN + 5, "ok"));
    recordUpstreamLag(db, report(T0 + 5, "ok"));
    expect(rows().map((r) => r.minute)).toEqual([T0 - LAG_KEEP_SEC + MIN, T0]);
  });
});

describe("readUpstreamLagHistory", () => {
  it("空表:全 0,没有时段", () => {
    const h = readUpstreamLagHistory(db, T0 + 30);
    expect(h).toMatchObject({
      bucketSec: 60,
      fromSec: T0 - LAG_KEEP_SEC + MIN,
      firstAt: null,
      latestAt: null,
      thresholds: { slowLagSec: 120, staleSnapshotSec: 600 },
      summary: {
        expected: 0,
        recorded: 0,
        ok: 0,
        slow: 0,
        unmeasured: 0,
        missing: 0,
        medianLagSec: null,
        maxLagSec: null,
        maxLagAt: null,
      },
      spans: [],
      spanCount: 0,
      points: [],
    });
  });

  it("汇总、中位数与最大值只算量到了的分钟;相邻同类并成一段,新的在前", () => {
    // 10 分钟:ok ok slow slow (缺) 判不了 判不了 ok ok,这一分钟(第 9 分钟)还没记。
    const plan: (FreshnessVerdict | null)[] = [
      "ok",
      "ok",
      "slow",
      "slow",
      null,
      "stale_snapshot",
      "unreachable",
      "ok",
      "ok",
    ];
    const lags = [1, 3, 200, 500, 0, 7, 0, 2, 4];
    plan.forEach((v, i) => {
      if (v) recordUpstreamLag(db, report(T0 + i * MIN + 5, v, lags[i]));
    });
    const now = T0 + 9 * MIN + 2; // 第 9 分钟的第 2 秒:引擎还没问
    const h = readUpstreamLagHistory(db, now);
    expect(h.firstAt).toBe(T0);
    expect(h.latestAt).toBe(T0 + 8 * MIN);
    expect(h.summary).toEqual({
      expected: 9,
      recorded: 8,
      ok: 4,
      slow: 2,
      unmeasured: 2,
      missing: 1,
      // 量到了的:1 3 200 500 2 4 → 中位数 (3 + 4) / 2
      medianLagSec: 3.5,
      maxLagSec: 500,
      maxLagAt: T0 + 3 * MIN,
    });
    expect(h.spans).toEqual([
      {
        kind: "unmeasured",
        from: T0 + 5 * MIN,
        to: T0 + 6 * MIN,
        minutes: 2,
        maxLagSec: null,
      },
      {
        kind: "missing",
        from: T0 + 4 * MIN,
        to: T0 + 4 * MIN,
        minutes: 1,
        maxLagSec: null,
      },
      {
        kind: "slow",
        from: T0 + 2 * MIN,
        to: T0 + 3 * MIN,
        minutes: 2,
        maxLagSec: 500,
      },
    ]);
    expect(h.spanCount).toBe(3);
    // 第 4 分钟没有行,所以 points[4] 是第 5 分钟。
    expect(h.points[4]).toEqual({
      at: T0 + 5 * MIN,
      verdict: "stale_snapshot",
      lagSec: null,
      worst: null,
    });
    expect(h.points[2]).toEqual({
      at: T0 + 2 * MIN,
      verdict: "slow",
      lagSec: 200,
      worst: "pnl",
    });

    // 这一分钟记上之后,它也算进去,不再有缺的尾巴。
    recordUpstreamLag(db, report(T0 + 9 * MIN + 5, "ok", 1));
    expect(readUpstreamLagHistory(db, now + 10).summary).toMatchObject({
      expected: 10,
      recorded: 9,
      missing: 1,
    });
  });

  it("引擎停了:从最后一行到上一分钟记成一段「没记录」", () => {
    recordUpstreamLag(db, report(T0 + 5, "ok"));
    recordUpstreamLag(db, report(T0 + MIN + 5, "ok"));
    const h = readUpstreamLagHistory(db, T0 + 30 * MIN + 40);
    expect(h.summary).toMatchObject({ expected: 30, recorded: 2, missing: 28 });
    expect(h.spans).toEqual([
      {
        kind: "missing",
        from: T0 + 2 * MIN,
        to: T0 + 29 * MIN,
        minutes: 28,
        maxLagSec: null,
      },
    ]);
  });

  it("窗口:24 小时以前的和比现在还晚的行都不读;表里混进的怪结论当判不了", () => {
    const ins = db.prepare(
      "INSERT INTO upstream_lag (minute, checked_at, verdict, lag_sec, worst) VALUES (?, ?, ?, ?, ?)",
    );
    ins.run(T0 - LAG_KEEP_SEC, T0 - LAG_KEEP_SEC, "ok", 1, "pnl");
    ins.run(T0 - MIN, T0 - MIN, "weird", 9, "pnl");
    ins.run(T0, T0, "ok", 2, "pnl");
    ins.run(T0 + MIN, T0 + MIN, "ok", 3, "pnl");
    const h = readUpstreamLagHistory(db, T0 + 30);
    expect(h.points).toEqual([
      { at: T0 - MIN, verdict: "unmeasured", lagSec: null, worst: null },
      { at: T0, verdict: "ok", lagSec: 2, worst: "pnl" },
    ]);
    expect(h.summary).toMatchObject({ recorded: 2, ok: 1, unmeasured: 1 });
  });

  it(`时段最多给 ${MAX_SPANS} 段(最新的),spanCount 是全部`, () => {
    // 慢一分钟、正常一分钟,交替 12 次 → 12 段慢。
    for (let i = 0; i < 24; i++) {
      recordUpstreamLag(
        db,
        report(T0 + i * MIN + 5, i % 2 === 0 ? "slow" : "ok", 150 + i),
      );
    }
    const h = readUpstreamLagHistory(db, T0 + 23 * MIN + 30);
    expect(h.spanCount).toBe(12);
    expect(h.spans).toHaveLength(MAX_SPANS);
    expect(h.spans[0]).toMatchObject({
      kind: "slow",
      from: T0 + 22 * MIN,
      maxLagSec: 172,
    });
  });
});
