import { describe, expect, it } from "vitest";
import type { VolumeDay, VolumeHistory } from "../../lib/volumeHistoryRules";
import {
  defaultVolumeRange,
  volumeBars,
  volumeDayStart,
  volumeRanges,
  volumeSummary,
  volumeWindow,
} from "./volumeView";

const dayAt = (i: number): string =>
  new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);

function day(
  i: number,
  usd: number | null,
  extra: Partial<VolumeDay> = {},
): VolumeDay {
  return {
    day: dayAt(i),
    usd,
    small: usd == null ? null : usd,
    mid: usd == null ? null : 0,
    whale: usd == null ? null : 0,
    fills: usd == null ? null : usd > 0 ? 1 : 0,
    partial: false,
    ...extra,
  };
}

function hist(values: readonly (number | null)[]): VolumeHistory {
  return {
    scope: "market",
    first: dayAt(0),
    last: dayAt(values.length - 1),
    days: values.map((v, i) => day(i, v)),
  };
}

describe("volumeRanges / volumeWindow", () => {
  it("比历史短的档才给,「全部」一直在", () => {
    expect(volumeRanges(hist(Array(10).fill(1)))).toEqual(["all"]);
    expect(volumeRanges(hist(Array(30).fill(1)))).toEqual(["all"]);
    expect(volumeRanges(hist(Array(31).fill(1)))).toEqual([30, "all"]);
    expect(volumeRanges(hist(Array(91).fill(1)))).toEqual([30, 90, "all"]);
  });

  it("一档是最近的那几天", () => {
    const h = hist(Array.from({ length: 40 }, (_, i) => i));
    const w = volumeWindow(h, 30);
    expect(w).toHaveLength(30);
    expect(w[0].usd).toBe(10);
    expect(w[29].usd).toBe(39);
    expect(volumeWindow(h, "all")).toBe(h.days);
  });
});

describe("defaultVolumeRange", () => {
  it("最短的、里面有成交的那一档", () => {
    const recent = Array<number>(100).fill(0);
    recent[99] = 5_000;
    expect(defaultVolumeRange(hist(recent))).toBe(30);
    const mid = Array<number>(100).fill(0);
    mid[20] = 5_000;
    expect(defaultVolumeRange(hist(mid))).toBe(90);
    const old = Array<number>(100).fill(0);
    old[5] = 5_000;
    expect(defaultVolumeRange(hist(old))).toBe("all");
  });

  it("一天成交都没有、或者全是不知道:「全部」", () => {
    expect(defaultVolumeRange(hist(Array(100).fill(0)))).toBe("all");
    expect(defaultVolumeRange(hist(Array(100).fill(null)))).toBe("all");
    expect(defaultVolumeRange(hist([]))).toBe("all");
  });
});

describe("volumeSummary", () => {
  it("只加有读数的天;不知道的、下限的另外数", () => {
    const s = volumeSummary([
      day(0, null),
      day(1, 100, { whale: 50, mid: 30, small: 20, fills: 3 }),
      day(2, 0, { partial: true }),
      day(3, 300, { whale: 0, mid: 200, small: 100, fills: 5 }),
    ]);
    expect(s).toMatchObject({
      days: 4,
      read: 3,
      missing: 1,
      partial: 1,
      usd: 400,
      whale: 50,
      mid: 230,
      small: 120,
      fills: 8,
      active: 2,
      whaleShare: 0.125,
      // 前面只有两天有读数,不到三天,不比。
      latestVsWeek: null,
    });
    expect(s.avg).toBeCloseTo(400 / 3, 6);
    expect(s.peak?.day).toBe(dayAt(3));
    expect(s.latest?.day).toBe(dayAt(3));
  });

  it("最近一天比前 7 个有读数的天的日均;跳过不知道的天", () => {
    const s = volumeSummary(
      [50, 100, 100, null, 100, 100, 100, 100, 100, 300].map((v, i) =>
        day(i, v),
      ),
    );
    // 往前数 7 个有读数的:七个 100(最早那个 50 不算)。
    expect(s.latestVsWeek).toBe(3);
    // 最后几天不知道:比的是最近一个有读数的天。
    const t = volumeSummary(
      [100, 100, 100, 200, null, null].map((v, i) => day(i, v)),
    );
    expect(t.latest?.day).toBe(dayAt(3));
    expect(t.latestVsWeek).toBe(2);
  });

  it("前面的日均是 0:不比", () => {
    const s = volumeSummary([0, 0, 0, 50].map((v, i) => day(i, v)));
    expect(s.latestVsWeek).toBeNull();
    expect(s.active).toBe(1);
  });

  it("一天读数都没有:合计 0,日均、最高、最近、占比都是 null", () => {
    for (const days of [[], [day(0, null), day(1, null)]]) {
      const s = volumeSummary(days);
      expect(s.usd).toBe(0);
      expect(s.avg).toBeNull();
      expect(s.peak).toBeNull();
      expect(s.latest).toBeNull();
      expect(s.latestVsWeek).toBeNull();
      expect(s.whaleShare).toBeNull();
    }
  });

  it("全是 0 的天:有读数但没有成交,占比是 null", () => {
    const s = volumeSummary([day(0, 0), day(1, 0)]);
    expect(s).toMatchObject({
      read: 2,
      usd: 0,
      active: 0,
      avg: 0,
      peak: null,
      whaleShare: null,
    });
    expect(s.latest?.day).toBe(dayAt(1));
  });
});

describe("volumeBars", () => {
  it("一天一段,从下往上是鲸鱼、中间、小单;不知道的那天 buy 是 null", () => {
    const b = volumeBars([
      day(0, 100, { whale: 50, mid: 30, small: 20, partial: true }),
      day(1, null),
    ]);
    const t0 = volumeDayStart(dayAt(0));
    expect(b.from).toBe(t0);
    expect(b.to).toBe(t0 + 2 * 86_400);
    expect(b.periods).toEqual([
      {
        t0,
        t1: t0 + 86_400,
        buy: 100,
        sell: null,
        partial: true,
        stack: [50, 30, 20],
      },
      {
        t0: t0 + 86_400,
        t1: t0 + 2 * 86_400,
        buy: null,
        sell: null,
        partial: false,
        stack: [0, 0, 0],
      },
    ]);
  });

  it("没有天:一天宽的空范围", () => {
    expect(volumeBars([])).toEqual({ from: 0, to: 86_400, periods: [] });
  });
});
