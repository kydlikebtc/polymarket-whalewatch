import { describe, expect, it } from "vitest";
import type { PerpsBoardRow } from "../../lib/perps/board";
import {
  countdownParts,
  filterPerpsRows,
  fundingAnnualText,
  fundingHistoryEarlier,
  fundingIntervalKey,
  fundingRateText,
  markGapText,
  parsePerpsCat,
  perpsCatCounts,
  perpsChartModel,
  perpsChartSince,
  perpsPriceText,
  whaleLongShare,
} from "./perpsView";

const row = (p: Partial<PerpsBoardRow>): PerpsBoardRow =>
  ({
    instrumentId: 1,
    symbol: "X",
    category: "crypto",
    whaleLongUsd: null,
    whaleShortUsd: null,
    ...p,
  }) as PerpsBoardRow;

describe("perps text", () => {
  it("writes prices by magnitude", () => {
    expect(perpsPriceText(98765.4)).toBe("$98,765");
    expect(perpsPriceText(3012.5)).toBe("$3,013");
    expect(perpsPriceText(12.345)).toBe("$12.35");
    expect(perpsPriceText(0.012345)).toBe("$0.01235");
    expect(perpsPriceText(null)).toBe("—");
  });

  it("writes funding per period and annualized with signs", () => {
    expect(fundingRateText(0.0001)).toBe("+0.0100%");
    expect(fundingRateText(-0.000025)).toBe("−0.0025%");
    expect(fundingRateText(0)).toBe("0.0000%");
    expect(fundingRateText(0.0000012)).toBe("+0.00012%");
    // 很小的费率不写成科学计数法（Z2）。
    expect(fundingRateText(2.2e-9)).toBe("+0.00000022%");
    expect(fundingRateText(-5e-8)).toBe("−0.000005%");
    expect(fundingRateText(1e-14)).toBe("0.0000%");
    expect(markGapText(0.00034)).toBe("+0.03%");
    expect(markGapText(-0.00002)).toBe("0.00%");
    expect(markGapText(null)).toBe("—");
    expect(fundingRateText(null)).toBe("—");
    expect(fundingAnnualText(0.876)).toBe("+88%");
    expect(fundingAnnualText(-0.054)).toBe("−5.4%");
    expect(fundingAnnualText(0)).toBe("0.0%");
    expect(fundingAnnualText(123.4)).toBe("+≥10,000%");
    expect(fundingAnnualText(12.345)).toBe("+1,235%");
  });

  it("names the funding interval", () => {
    expect(fundingIntervalKey(3600)).toEqual({ key: "每小时" });
    expect(fundingIntervalKey(8 * 3600)).toEqual({ key: "每 {n} 小时", n: 8 });
    expect(fundingIntervalKey(1800)).toEqual({ key: "每 {n} 分钟", n: 30 });
  });
});

describe("categories on the board", () => {
  it("counts only categories present, all first, fixed order", () => {
    const rows = [
      row({ category: "index" }),
      row({ category: "crypto" }),
      row({ category: "crypto" }),
    ];
    expect(perpsCatCounts(rows)).toEqual([
      { cat: "all", n: 3 },
      { cat: "crypto", n: 2 },
      { cat: "index", n: 1 },
    ]);
    expect(filterPerpsRows(rows, "crypto")).toHaveLength(2);
    expect(filterPerpsRows(rows, "all")).toHaveLength(3);
    expect(parsePerpsCat("equity")).toBe("equity");
    expect(parsePerpsCat("nope")).toBe("all");
  });

  it("whale long share is null without both sides or with zero total", () => {
    expect(whaleLongShare(row({ whaleLongUsd: 300, whaleShortUsd: 100 }))).toBe(
      0.75,
    );
    expect(whaleLongShare(row({ whaleLongUsd: 0, whaleShortUsd: 0 }))).toBe(
      null,
    );
    expect(whaleLongShare(row({}))).toBeNull();
  });
});

describe("perpsChartModel", () => {
  const H = 3600;
  const now = 1_797_465_600 + 10 * 86_400 + 1234;
  const nowHour = Math.floor(now / H) * H;

  it("starts at the first recorded hour and marks missing hours", () => {
    const pts = [
      { hour: nowHour - 2 * H, markClose: 10, oiUsd: 5, fundingRate: 0.0001 },
      { hour: nowHour, markClose: 11, oiUsd: 6, fundingRate: null },
    ];
    const m = perpsChartModel(pts, "7d", now, nowHour - 2 * H)!;
    expect(m.unit).toBe("hour");
    expect(m.periods).toHaveLength(3);
    expect(m.slots.map((s) => !!s.missing)).toEqual([false, true, false]);
    expect(m.price[1]).toBeNull();
    expect(m.price[2]).toEqual({ t: nowHour + H - 1, v: 11 });
    expect(m.funding).toEqual([0.01, null, null]);
    expect(m.read).toBe(2);
    expect(m.to).toBe(nowHour + H);
  });

  it("clips the start to the range", () => {
    const pts = [{ hour: nowHour, markClose: 1, oiUsd: 1, fundingRate: 0 }];
    const m = perpsChartModel(pts, "7d", now, nowHour - 20 * 86_400)!;
    expect(m.periods).toHaveLength(7 * 24);
  });

  it("draws all by day past 45 days, last hour of each day", () => {
    const since = nowHour - 60 * 86_400;
    const day0 = Math.floor(since / 86_400) * 86_400;
    const pts = [
      { hour: day0 + 3 * H, markClose: 1, oiUsd: null, fundingRate: null },
      { hour: day0 + 5 * H, markClose: 2, oiUsd: null, fundingRate: null },
    ];
    const m = perpsChartModel(pts, "all", now, since)!;
    expect(m.unit).toBe("day");
    expect(m.periods[0].markClose).toBe(2);
    expect(m.periods[0].t1 - m.periods[0].t0).toBe(86_400);
  });

  it("is null with nothing recorded", () => {
    expect(perpsChartModel([], "7d", now, null)).toBeNull();
  });
});

describe("Z2 即将开盘和资金费率补历史", () => {
  it("倒计时：时:分:秒，有天数时小时补两位，负数当 0", () => {
    expect(countdownParts(3 * 3600 + 5 * 60 + 9)).toEqual({
      days: 0,
      hms: "3:05:09",
    });
    expect(countdownParts(86_400 + 2 * 3600 + 7)).toEqual({
      days: 1,
      hms: "02:00:07",
    });
    expect(countdownParts(-5)).toEqual({ days: 0, hms: "0:00:00" });
  });

  it("曲线起点取本站记录和上游资金费率记录里早的那个", () => {
    expect(
      perpsChartSince({ recordedSince: 100, fundingHistorySince: 50 }),
    ).toBe(50);
    expect(
      perpsChartSince({ recordedSince: 100, fundingHistorySince: null }),
    ).toBe(100);
    expect(
      perpsChartSince({ recordedSince: null, fundingHistorySince: 7 }),
    ).toBe(7);
    expect(perpsChartSince({ recordedSince: null })).toBeNull();
    expect(fundingHistoryEarlier(100, 50)).toBe(true);
    expect(fundingHistoryEarlier(100, 100)).toBe(false);
    expect(fundingHistoryEarlier(null, 50)).toBe(true);
    expect(fundingHistoryEarlier(100, null)).toBe(false);
  });
});
