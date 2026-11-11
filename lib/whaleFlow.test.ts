import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { FLOW_FLOOR_USD, FLOW_HOUR_LINES } from "./flowBuckets";
import { HOUR_SEC } from "./seriesRollup";
import { FILTER_MIN_USD_CHOICES } from "./siteFilterRules";
import {
  readWhaleFlow,
  tiersOfLines,
  WHALE_FLOW_STALE_SEC,
  WHALE_GRID_HOURS,
  WHALE_TIER_FLOORS,
} from "./whaleFlow";

// 2026-11-11 14:00:00 UTC。
const H = Date.UTC(2026, 10, 11, 14, 0, 0) / 1000;

/**
 * 一小时的流水。lines = 四条线 [$10k, $50k, $100k, $1M] 的 [笔数, 金额];null = 老的小时,
 * 四条线都没有;"old" = 补过列的老小时($10k、$50k 有,另两条没有)。
 */
function hour(
  db: DB,
  ts: number,
  o: {
    fills: number;
    usd: number;
    lines?: [number, number][] | null | "old";
    through?: number;
  },
): void {
  const lines =
    o.lines === undefined
      ? [
          [0, 0],
          [0, 0],
          [0, 0],
          [0, 0],
        ]
      : o.lines;
  const flat: (number | null)[] =
    lines === null
      ? Array(8).fill(null)
      : lines === "old"
        ? [0, 0, 0, 0, null, null, null, null]
        : lines.flat();
  db.prepare(
    `INSERT INTO series_flow_hour (ts, through, fills, usd, updated_at,
       fills_10k, usd_10k, fills_50k, usd_50k, fills_100k, usd_100k, fills_1m, usd_1m)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    ts,
    o.through ?? ts + HOUR_SEC,
    o.fills,
    o.usd,
    ts + HOUR_SEC + 600,
    ...flat,
  );
}

describe("五档和四条线对得上", () => {
  it("五档的下限是 $2,000 加上写入端的四条线;最小金额的三档都有对应的列", () => {
    // 页面读的是 lib/whaleFlowRules.ts 里写死的一份(不 import 写入端),这里对一遍。
    const lines = [FLOW_FLOOR_USD, ...FLOW_HOUR_LINES.map((l) => l.usd)];
    expect([...WHALE_TIER_FLOORS]).toEqual(lines);
    expect(lines).toEqual([2_000, 10_000, 50_000, 100_000, 1_000_000]);
    for (const min of FILTER_MIN_USD_CHOICES) expect(lines).toContain(min);
  });
});

describe("tiersOfLines", () => {
  it("相邻两条线相减是一档,最后一档就是最后那条线", () => {
    expect(
      tiersOfLines([
        { fills: 10, usd: 400_000 },
        { fills: 4, usd: 370_000 },
        { fills: 2, usd: 300_000 },
        { fills: 1, usd: 150_000 },
        { fills: 0, usd: 0 },
      ]),
    ).toEqual([
      { fills: 6, usd: 30_000 },
      { fills: 2, usd: 70_000 },
      { fills: 1, usd: 150_000 },
      { fills: 1, usd: 150_000 },
      { fills: 0, usd: 0 },
    ]);
  });

  it("一档里没有成交,金额就是 0(补的线四舍五入差出来的一两美元不算)", () => {
    expect(
      tiersOfLines([
        { fills: 2, usd: 20_001 },
        { fills: 2, usd: 20_000 },
      ]),
    ).toEqual([
      { fills: 0, usd: 0 },
      { fills: 2, usd: 20_000 },
    ]);
  });
});

describe("readWhaleFlow", () => {
  it("还没有大单读数:什么都是空的", () => {
    const db = openDb(":memory:");
    expect(readWhaleFlow(db, H)).toEqual({
      end: null,
      stale: false,
      since: null,
      tiersSince: null,
      windows: null,
      hours: null,
    });
    db.close();
  });

  it("到最近一个读全的整点为止:当前这一小时没读全,不算", () => {
    const db = openDb(":memory:");
    hour(db, H - 3 * HOUR_SEC, { fills: 5, usd: 30_000 });
    hour(db, H - 2 * HOUR_SEC, {
      fills: 3,
      usd: 50_000,
      lines: [
        [1, 40_000],
        [0, 0],
        [0, 0],
        [0, 0],
      ],
    });
    hour(db, H - HOUR_SEC, {
      fills: 9,
      usd: 1_500_000,
      lines: [
        [5, 1_480_000],
        [3, 1_400_000],
        [2, 1_300_000],
        [1, 1_100_000],
      ],
    });
    // 当前这一小时只读到 14:20。
    hour(db, H, { fills: 2, usd: 9_000, through: H + 1200 });
    const now = H + 25 * 60;
    const f = readWhaleFlow(db, now);
    expect(f.end).toBe(H);
    expect(f.stale).toBe(false);
    expect(f.since).toBe(H - 3 * HOUR_SEC);
    expect(f.tiersSince).toBe(H - 3 * HOUR_SEC);
    expect(f.windows!["1h"]).toEqual({
      hours: 1,
      read: 1,
      before: 0,
      missing: 0,
      tiers: [
        { fills: 4, usd: 20_000 },
        { fills: 2, usd: 80_000 },
        { fills: 1, usd: 100_000 },
        { fills: 1, usd: 200_000 },
        { fills: 1, usd: 1_100_000 },
      ],
      total: { fills: 9, usd: 1_500_000 },
    });
    // 4 小时:读到 3 个,最早那一个在本站开始记以前。
    const w4 = f.windows!["4h"];
    expect([w4.read, w4.before, w4.missing]).toEqual([3, 1, 0]);
    expect(w4.total).toEqual({ fills: 17, usd: 1_580_000 });
    expect(w4.tiers[0]).toEqual({
      fills: 4 + 2 + 5,
      usd: 20_000 + 10_000 + 30_000,
    });
    expect(w4.tiers[1]).toEqual({ fills: 2 + 1, usd: 80_000 + 40_000 });
    const w7 = f.windows!["7d"];
    expect([w7.hours, w7.read, w7.before, w7.missing]).toEqual([
      168, 3, 165, 0,
    ]);
    db.close();
  });

  it("开始记以后没读全、没有的小时是 missing;读全了才算", () => {
    const db = openDb(":memory:");
    hour(db, H - 4 * HOUR_SEC, { fills: 1, usd: 2_000 });
    // H-3h 没有;H-2h 只读到一半。
    hour(db, H - 2 * HOUR_SEC, {
      fills: 1,
      usd: 3_000,
      through: H - HOUR_SEC - 1800,
    });
    hour(db, H - HOUR_SEC, { fills: 1, usd: 4_000 });
    const f = readWhaleFlow(db, H + 300);
    const w = f.windows!["4h"];
    expect([w.read, w.before, w.missing]).toEqual([2, 0, 2]);
    expect(w.total).toEqual({ fills: 2, usd: 6_000 });
    db.close();
  });

  it("补过列的老小时:不进五档(算 before),热力格的三条线照样有", () => {
    const db = openDb(":memory:");
    hour(db, H - 3 * HOUR_SEC, { fills: 4, usd: 90_000, lines: "old" });
    hour(db, H - 2 * HOUR_SEC, { fills: 2, usd: 8_000, lines: null });
    hour(db, H - HOUR_SEC, { fills: 1, usd: 2_500 });
    const f = readWhaleFlow(db, H + 300);
    expect(f.since).toBe(H - 3 * HOUR_SEC);
    expect(f.tiersSince).toBe(H - HOUR_SEC);
    const w = f.windows!["4h"];
    expect([w.read, w.before, w.missing]).toEqual([1, 3, 0]);
    expect(w.total).toEqual({ fills: 1, usd: 2_500 });

    const g = f.hours!;
    expect(g.from).toBe(H - WHALE_GRID_HOURS * HOUR_SEC);
    expect(g.byFloor).toHaveLength(FILTER_MIN_USD_CHOICES.length);
    for (const col of g.byFloor) expect(col).toHaveLength(WHALE_GRID_HOURS);
    const last3 = (i: number) => g.byFloor[i].slice(-3);
    expect(last3(0)).toEqual([90_000, 8_000, 2_500]);
    // 补过的老小时有 $10k、$50k;连补都没补的(NULL)那一小时没有。
    expect(last3(1)).toEqual([0, null, 0]);
    expect(last3(2)).toEqual([0, null, 0]);
    // 更早的格子没有读数。
    expect(g.byFloor[0][0]).toBeNull();
    db.close();
  });

  it("最近一个读全的整点离现在超过 90 分钟:停了", () => {
    const db = openDb(":memory:");
    hour(db, H - HOUR_SEC, { fills: 1, usd: 2_000 });
    expect(readWhaleFlow(db, H + WHALE_FLOW_STALE_SEC).stale).toBe(false);
    expect(readWhaleFlow(db, H + WHALE_FLOW_STALE_SEC + 1).stale).toBe(true);
    db.close();
  });
});
