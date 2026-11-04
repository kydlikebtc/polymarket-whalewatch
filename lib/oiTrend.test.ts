import { describe, expect, it } from "vitest";
import { oiDirection, OI_FLAT_PCT, OI_MIN_CHANGE_USD } from "./oiRules";
import { dailyChanges, summarizeOiTrend, type OiSnapPoint } from "./oiTrend";

// 走势汇总是纯函数:市场卡的曲线和脉搏榜的「近 7 天」都靠它,口径钉在这里。

const pts = (start: string, values: (number | null)[]): OiSnapPoint[] => {
  const t0 = Date.parse(`${start}T00:00:00Z`);
  return values.flatMap((v, i) =>
    v == null
      ? []
      : [
          {
            day: new Date(t0 + i * 86_400_000).toISOString().slice(0, 10),
            value: v,
          },
        ],
  );
};

const summarize = (points: OiSnapPoint[], from: string, to: string) =>
  summarizeOiTrend(points, dailyChanges(points), from, to);

describe("oiDirection", () => {
  it("小市场按比例,大市场 $10k 就算(两条线取较低的)", () => {
    expect(OI_FLAT_PCT).toBe(0.01);
    expect(OI_MIN_CHANGE_USD).toBe(10_000);
    // $100k 的市场:线是 $1k
    expect(oiDirection(800, 100_000)).toBe("flat");
    expect(oiDirection(1_000, 100_000)).toBe("up");
    expect(oiDirection(-1_500, 100_000)).toBe("down");
    // $5M 的市场:1% 是 $50k,但 $10k 就算 —— 「涨得最多」榜上的行当天一定是涨
    expect(oiDirection(10_000, 5_000_000)).toBe("up");
    expect(oiDirection(9_999, 5_000_000)).toBe("flat");
    expect(oiDirection(-10_000, 5_000_000)).toBe("down");
  });

  it("起点是 0:动了就算;不动是平", () => {
    expect(oiDirection(5, 0)).toBe("up");
    expect(oiDirection(0, 0)).toBe("flat");
    expect(oiDirection(0, 100)).toBe("flat");
  });
});

describe("dailyChanges", () => {
  it("只配相邻两天都有读数的", () => {
    const p = pts("2026-11-01", [100, 150, null, 120, 90]);
    expect(dailyChanges(p)).toEqual([
      { day: "2026-11-01", oiStart: 100, oiEnd: 150, change: 50 },
      { day: "2026-11-04", oiStart: 120, oiEnd: 90, change: -30 },
    ]);
    expect(dailyChanges([])).toEqual([]);
    expect(dailyChanges(pts("2026-11-01", [1]))).toEqual([]);
  });
});

describe("summarizeOiTrend", () => {
  it("连涨:截至最后一天连续同向;首尾差和比例", () => {
    // 交易日 11-01 … 11-05,快照 11-01 … 11-06
    const p = pts(
      "2026-11-01",
      [100_000, 90_000, 95_000, 101_000, 120_000, 150_000],
    );
    const s = summarize(p, "2026-11-01", "2026-11-05");
    expect(s).toMatchObject({
      fromDay: "2026-11-01",
      toDay: "2026-11-05",
      firstSnapDay: "2026-11-01",
      lastSnapDay: "2026-11-06",
      oiFirst: 100_000,
      oiLast: 150_000,
      change: 50_000,
      changePct: 0.5,
      measuredDays: 5,
      upDays: 4,
      downDays: 1,
      flatDays: 0,
      streak: 4,
      streakDir: "up",
    });
  });

  it("记平的一天、缺读数的一天都打断连涨", () => {
    // 11-04 那天 +$500(不到 1%)记平
    const flat = pts(
      "2026-11-01",
      [100_000, 110_000, 120_000, 130_000, 130_500, 140_000],
    );
    expect(summarize(flat, "2026-11-01", "2026-11-05")).toMatchObject({
      upDays: 4,
      flatDays: 1,
      streak: 1,
      streakDir: "up",
    });
    // 11-03 的快照缺了:11-02、11-03 两天都算不出增减
    const gap = pts("2026-11-01", [
      100_000,
      110_000,
      null,
      130_000,
      140_000,
      150_000,
    ]);
    expect(summarize(gap, "2026-11-01", "2026-11-05")).toMatchObject({
      measuredDays: 3,
      upDays: 3,
      streak: 2,
      // 首尾差照算:未平仓量是存量
      change: 50_000,
    });
  });

  it("最后一天没有增减(这个市场掉出了快照集合):连涨是 0", () => {
    const p = pts("2026-11-01", [100_000, 120_000, 140_000]);
    expect(summarize(p, "2026-11-01", "2026-11-05")).toMatchObject({
      lastSnapDay: "2026-11-03",
      measuredDays: 2,
      streak: 0,
      streakDir: null,
      change: 40_000,
    });
  });

  it("连跌", () => {
    const p = pts("2026-11-01", [200_000, 210_000, 190_000, 170_000]);
    expect(summarize(p, "2026-11-01", "2026-11-03")).toMatchObject({
      streak: 2,
      streakDir: "down",
      change: -30_000,
      changePct: -0.15,
    });
  });

  it("最大一天占净增减那个方向的合计:钱是不是一天进来的", () => {
    // +90k、+5k、−20k、+5k:净 +80k,增量合计 100k,最大一天 90%
    const p = pts("2026-11-01", [100_000, 190_000, 195_000, 175_000, 180_000]);
    expect(summarize(p, "2026-11-01", "2026-11-04").topDay).toEqual({
      day: "2026-11-01",
      change: 90_000,
      share: 0.9,
    });
    // 净减:看减量
    const down = pts("2026-11-01", [100_000, 70_000, 75_000, 65_000]);
    expect(summarize(down, "2026-11-01", "2026-11-03").topDay).toEqual({
      day: "2026-11-01",
      change: -30_000,
      share: 0.75,
    });
    // 并列取更早的那天
    const tie = pts("2026-11-01", [100_000, 110_000, 120_000]);
    expect(summarize(tie, "2026-11-01", "2026-11-02").topDay?.day).toBe(
      "2026-11-01",
    );
  });

  it("最大一天不给:只有一天有增减、首尾持平、或那个方向一天都没有", () => {
    expect(
      summarize(pts("2026-11-01", [100, 200]), "2026-11-01", "2026-11-01")
        .topDay,
    ).toBeNull();
    expect(
      summarize(pts("2026-11-01", [100, 200, 100]), "2026-11-01", "2026-11-02")
        .topDay,
    ).toBeNull();
    // 净增全发生在缺读数的那几天里,算得出的两天都在减
    const p = pts("2026-11-01", [100_000, 90_000, 80_000, null, null, 200_000]);
    const s = summarize(p, "2026-11-01", "2026-11-05");
    expect(s.change).toBe(100_000);
    expect(s.topDay).toBeNull();
  });

  it("只取区间里的:读数在 [fromDay, toDay + 1],增减在 [fromDay, toDay]", () => {
    const p = pts("2026-10-30", [1, 2, 100_000, 120_000, 130_000, 500_000]);
    // 交易日 11-01 … 11-02:快照 11-01 … 11-03
    const s = summarize(p, "2026-11-01", "2026-11-02");
    expect(s).toMatchObject({
      firstSnapDay: "2026-11-01",
      lastSnapDay: "2026-11-03",
      oiFirst: 100_000,
      oiLast: 130_000,
      change: 30_000,
      measuredDays: 2,
      upDays: 2,
    });
  });

  it("一次读数:没有首尾差;一次都没有:全空", () => {
    expect(
      summarize(pts("2026-11-03", [5_000]), "2026-11-01", "2026-11-03"),
    ).toMatchObject({
      firstSnapDay: "2026-11-03",
      lastSnapDay: "2026-11-03",
      change: null,
      changePct: null,
      measuredDays: 0,
      streak: 0,
      topDay: null,
    });
    expect(summarize([], "2026-11-01", "2026-11-03")).toMatchObject({
      firstSnapDay: null,
      oiFirst: null,
      change: null,
      measuredDays: 0,
    });
  });

  it("第一次读数是 0:比例为 null", () => {
    const s = summarize(
      pts("2026-11-01", [0, 5_000]),
      "2026-11-01",
      "2026-11-01",
    );
    expect(s.change).toBe(5_000);
    expect(s.changePct).toBeNull();
    expect(s.upDays).toBe(1);
  });
});
