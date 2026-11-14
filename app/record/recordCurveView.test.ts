import { describe, expect, it } from "vitest";
import type { RecordHistory, RecordHistoryLine } from "../../lib/recordHistory";
import {
  curveColor,
  curveModel,
  curveMonths,
  curveTicks,
  MIN_DAYS,
  RANGE_DAYS,
} from "./recordCurveView";

const DAY = 86_400;
// 2026-11-14 08:00 UTC
const NOW = Date.UTC(2026, 10, 14, 8) / 1000;
const TODAY = Date.UTC(2026, 10, 14) / 1000;

const line = (
  id: number,
  days: RecordHistoryLine["days"],
  months: RecordHistoryLine["months"] = [],
): RecordHistoryLine => ({
  id,
  name: `S${id}`,
  source: "consensus",
  signals: days.reduce((a, d) => a + d.n, 0),
  pnl: days.reduce((a, d) => a + d.pnl, 0),
  days,
  months,
});

const hist = (lines: RecordHistoryLine[]): RecordHistory => ({
  updatedAt: NOW,
  stakeUsd: 100,
  lines,
  skipped: 0,
});

const month = (key: string, settled: number, wins: number, implied: number) => {
  const [y, m] = key.split("-").map(Number);
  return {
    month: key,
    from: Date.UTC(y, m - 1, 1) / 1000,
    to: Date.UTC(y, m, 1) / 1000,
    settled,
    wins,
    implied,
    sd: 1,
  };
};

describe("curveModel", () => {
  it("近 90 天:从左沿 0 起累计,范围外的结算不算进去;今天那格是没走完的", () => {
    const h = hist([
      line(1, [
        { t: TODAY - 200 * DAY, n: 3, pnl: 500 },
        { t: TODAY - 10 * DAY, n: 2, pnl: 120 },
        { t: TODAY, n: 1, pnl: -20 },
      ]),
    ]);
    const m = curveModel(h, "90d", NOW);
    expect(m.to).toBe(TODAY + DAY);
    expect(m.from).toBe(TODAY + DAY - RANGE_DAYS * DAY);
    expect(m.slots).toHaveLength(RANGE_DAYS);
    expect(m.slots.at(-1)?.partial).toBe(true);
    expect(m.slots.at(-2)?.partial).toBe(false);
    const l = m.lines[0];
    expect(l.signals).toBe(3);
    expect(l.total).toBe(100);
    expect(l.cum.at(-11)).toBe(120);
    expect(l.cum.at(-12)).toBe(0);
    expect(l.n.at(-1)).toBe(1);
    expect(l.points[0]).toEqual({ t: m.from, v: 0 });
    expect(l.points).toHaveLength(RANGE_DAYS + 1);
    expect(l.points.at(-1)).toEqual({ t: TODAY + DAY / 2, v: 100 });
    expect(m.any).toBe(true);
  });

  it("全部:从最早一笔结算那天起,至少 MIN_DAYS 天", () => {
    const old = hist([line(1, [{ t: TODAY - 200 * DAY, n: 1, pnl: 50 }])]);
    const a = curveModel(old, "all", NOW);
    expect(a.from).toBe(TODAY - 200 * DAY);
    expect(a.lines[0].total).toBe(50);
    const fresh = hist([line(1, [{ t: TODAY - 2 * DAY, n: 1, pnl: 50 }])]);
    expect(curveModel(fresh, "all", NOW).slots).toHaveLength(MIN_DAYS);
    expect(curveModel(hist([]), "all", NOW).any).toBe(false);
  });

  it("前 4 档系列色、其余灰,按数据层给的顺序(全部时间的条数)", () => {
    const h = hist([1, 2, 3, 4, 5].map((id) => line(id, [])));
    const m = curveModel(h, "90d", NOW);
    expect(m.lines.map((l) => l.colored)).toEqual([
      true,
      true,
      true,
      true,
      false,
    ]);
    expect(m.lines[4].color).toBe(curveColor(4));
    expect(curveColor(0)).toBe("var(--ww-series-1)");
    expect(curveColor(4)).toBe("var(--ww-series-other)");
    expect(m.any).toBe(false);
  });
});

describe("curveMonths", () => {
  const h = hist([
    line(
      1,
      [],
      [
        month("2026-06", 10, 6, 5),
        month("2026-09", 20, 12, 10.4),
        month("2026-11", 3, 2, 1.5),
      ],
    ),
    line(2, [], [month("2026-10", 8, 2, 4)]),
  ]);

  it("只留和时间范围交叠的月;算命中率、基准;本月没过完、样本不足各自标出", () => {
    const m = curveModel(h, "90d", NOW);
    const ms = curveMonths(h, 1, m, NOW);
    expect(ms.map((x) => x.month)).toEqual(["2026-09", "2026-11"]);
    expect(ms[0]).toMatchObject({ rate: 0.6, partial: false, small: false });
    expect(ms[0].bench).toBeCloseTo(0.52);
    expect(ms[1]).toMatchObject({ partial: true, small: true });
  });

  it("挑别的档就是那一档的月;没挑或挑的不存在用第一档;「全部」不按范围筛", () => {
    const m = curveModel(h, "all", NOW);
    expect(curveMonths(h, 2, m, NOW).map((x) => x.month)).toEqual(["2026-10"]);
    expect(curveMonths(h, null, m, NOW)).toHaveLength(3);
    expect(curveMonths(h, 99, m, NOW)).toHaveLength(3);
    expect(curveMonths(hist([]), null, m, NOW)).toEqual([]);
  });

  it("没有可评的条数时命中率是 null", () => {
    const z = hist([line(1, [], [month("2026-11", 0, 0, 0)])]);
    const [x] = curveMonths(z, 1, curveModel(z, "90d", NOW), NOW);
    expect(x.rate).toBeNull();
    expect(x.bench).toBeNull();
  });
});

describe("curveTicks", () => {
  it("每月 1 号那格", () => {
    const m = curveModel(hist([]), "90d", NOW);
    const ticks = curveTicks(m) ?? [];
    expect(ticks.length).toBeGreaterThanOrEqual(2);
    for (const i of ticks) {
      expect(new Date(m.slots[i].t0 * 1000).getUTCDate()).toBe(1);
    }
  });
});
