import { describe, expect, it } from "vitest";
import type { WhaleFlowHours, WhaleTierWindow } from "../../lib/whaleFlow";
import { WHALE_GRID_HOURS, WHALE_WEEK_HOURS } from "../../lib/whaleFlowRules";
import {
  tierTable,
  WEEK_HOUR_LABELS,
  weekGrid,
  type LocalSlot,
} from "./whaleFlowView";

// 2026-11-09(周一)00:00 UTC。
const MON = Date.UTC(2026, 10, 9) / 1000;

/** 固定时差的「本地时间」:offsetH 小时。 */
const slotAt =
  (offsetH: number): LocalSlot =>
  (ts) => {
    const d = new Date((ts + offsetH * 3600) * 1000);
    return { day: (d.getUTCDay() + 6) % 7, hour: d.getUTCHours() };
  };

/** 4 周一小时一格:from 是 4 周前那个周一 0 点(UTC),值由 f(第几个小时) 给。 */
function hoursOf(f: (i: number) => number | null): WhaleFlowHours {
  const from = MON + 7 * 86_400 - WHALE_GRID_HOURS * 3600;
  const col = Array.from({ length: WHALE_GRID_HOURS }, (_, i) => f(i));
  return {
    from,
    byFloor: [col, col.map((v) => (v == null ? null : v / 2)), col],
  };
}

describe("tierTable", () => {
  const w = (o: Partial<WhaleTierWindow>): WhaleTierWindow => ({
    hours: 24,
    read: 24,
    before: 0,
    missing: 0,
    tiers: [
      { fills: 50, usd: 200_000 },
      { fills: 10, usd: 200_000 },
      { fills: 2, usd: 100_000 },
      { fills: 1, usd: 500_000 },
      { fills: 0, usd: 0 },
    ],
    total: { fills: 63, usd: 1_000_000 },
    ...o,
  });

  it("五档带上下限和金额占比;都读全了不是下限", () => {
    const t = tierTable(w({}));
    expect(t.rows.map((r) => [r.floor, r.ceil, r.share])).toEqual([
      [2_000, 10_000, 0.2],
      [10_000, 50_000, 0.2],
      [50_000, 100_000, 0.1],
      [100_000, 1_000_000, 0.5],
      [1_000_000, null, 0],
    ]);
    expect(t.total).toEqual({ fills: 63, usd: 1_000_000 });
    expect(t.lowerBound).toBe(false);
  });

  it("有小时没读全、或者还没分档:是下限;合计是 0 时没有占比", () => {
    expect(tierTable(w({ read: 20, missing: 4 })).lowerBound).toBe(true);
    expect(tierTable(w({ read: 20, before: 4 })).lowerBound).toBe(true);
    const empty = tierTable(
      w({
        tiers: Array.from({ length: 5 }, () => ({ fills: 0, usd: 0 })),
        total: { fills: 0, usd: 0 },
      }),
    );
    expect(empty.rows.every((r) => r.share === null)).toBe(true);
  });
});

describe("weekGrid", () => {
  it("4 周:每一格是这个星期几、这个钟点 4 个小时的平均", () => {
    // 第 i 个小时的金额 = 它是 4 周里的第几周(1–4)× 100。
    const h = hoursOf((i) => (Math.floor(i / 168) + 1) * 100);
    const g = weekGrid(h, 0, "4w", slotAt(0));
    expect(g.hours).toBe(WHALE_GRID_HOURS);
    expect(g.read).toBe(WHALE_GRID_HOURS);
    for (const row of g.cells) {
      for (const c of row) {
        expect(c.read).toBe(4);
        expect(c.slots).toBe(4);
        expect(c.mean).toBe(250);
      }
    }
    expect(g.totals[0]).toEqual({ usd: 24 * 250, partial: false, any: true });
    expect(g.max).toBe(250);
  });

  it("近 7 天:只看最后 168 个小时,一格就是那一个小时", () => {
    const h = hoursOf((i) => i);
    const g = weekGrid(h, 0, "7d", slotAt(0));
    expect(g.hours).toBe(WHALE_WEEK_HOURS);
    // 最后一周的周一 0 点是第 504 个小时。
    expect(g.cells[0][0]).toEqual({
      mean: 504,
      read: 1,
      slots: 1,
      last: h.from + 504 * 3600,
    });
    expect(g.cells[6][23].mean).toBe(671);
    expect(g.peak).toEqual({ day: 6, hour: 23 });
    expect(g.max).toBe(671);
  });

  it("按访客的时区折:UTC+8 的周一 8 点是 UTC 的周一 0 点", () => {
    const h = hoursOf((i) => (i % 168 === 0 ? 1_000 : 0));
    const g = weekGrid(h, 0, "4w", slotAt(8));
    expect(g.cells[0][8].mean).toBe(1_000);
    expect(g.cells[0][0].mean).toBe(0);
    expect(g.peak).toEqual({ day: 0, hour: 8 });
  });

  it("没读全的小时不算进平均;一格一个都没读到是 null,那一行的合计是下限", () => {
    // 周二 3 点(UTC)那一格只读到最后一周;周三 5 点四周都没读到。
    const h = hoursOf((i) => {
      const inWeek = i % 168;
      if (inWeek === 24 + 3) return i >= 504 ? 800 : null;
      if (inWeek === 48 + 5) return null;
      return 10;
    });
    const g = weekGrid(h, 0, "4w", slotAt(0));
    expect(g.cells[1][3]).toMatchObject({ mean: 800, read: 1, slots: 4 });
    expect(g.cells[2][5]).toMatchObject({ mean: null, read: 0, slots: 4 });
    expect(g.totals[2]).toEqual({ usd: 23 * 10, partial: true, any: true });
    expect(g.totals[1].partial).toBe(false);
    expect(g.read).toBe(WHALE_GRID_HOURS - 3 - 4);
  });

  it("读的是最小金额那一档的数", () => {
    const h = hoursOf(() => 100);
    expect(weekGrid(h, 1, "4w", slotAt(0)).cells[0][0].mean).toBe(50);
  });

  it("一个小时都没读到:没有最多的一格,每一行都没有数", () => {
    const g = weekGrid(
      hoursOf(() => null),
      0,
      "4w",
      slotAt(0),
    );
    expect(g.peak).toBeNull();
    expect(g.max).toBe(0);
    expect(g.totals.every((t) => !t.any && !t.partial)).toBe(true);
  });
});

describe("WEEK_HOUR_LABELS", () => {
  it("0、6、12、18 点写字", () => {
    expect(WEEK_HOUR_LABELS.filter((l) => l != null)).toEqual([
      "00:00",
      "06:00",
      "12:00",
      "18:00",
    ]);
    expect(WEEK_HOUR_LABELS).toHaveLength(24);
  });
});
