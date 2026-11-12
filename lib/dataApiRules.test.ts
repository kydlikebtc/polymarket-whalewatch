import { describe, expect, it } from "vitest";
import {
  DATA_DEPTH,
  DATA_KEEP_DAYS,
  DATA_MARKET_INTERVALS,
  DATA_SITE_INTERVALS,
  historyWindow,
  maxDaysFor,
  parseCategory,
  parseHistoryParams,
  parseLimit,
} from "./dataApiRules";
import { SERIES_1H_KEEP_DAYS, SERIES_5M_KEEP_DAYS } from "./seriesRollup";

const H = 3600;
const D = 86_400;
const raw = (interval: string | null, days: string | null = null) => ({
  interval,
  days,
});

describe("分档", () => {
  it("免费日线 7 天,付费加小时线 90 天,dev 加 5 分钟快照、不限天数", () => {
    expect(DATA_DEPTH.free).toEqual({ intervals: ["1d"], maxDays: 7 });
    expect(DATA_DEPTH.paid).toEqual({ intervals: ["1d", "1h"], maxDays: 90 });
    expect(DATA_DEPTH.dev).toEqual({
      intervals: ["1d", "1h", "5m"],
      maxDays: null,
    });
  });

  it("每种粒度留多久和清理规则是同一份", () => {
    expect(DATA_KEEP_DAYS["5m"]).toBe(SERIES_5M_KEEP_DAYS);
    expect(DATA_KEEP_DAYS["1h"]).toBe(SERIES_1H_KEEP_DAYS);
    expect(DATA_KEEP_DAYS["1d"]).toBeNull();
  });

  it("上限取这一档、留多久、参数上限里最小的", () => {
    expect(maxDaysFor("free", "1d")).toBe(7);
    expect(maxDaysFor("paid", "1h")).toBe(90);
    expect(maxDaysFor("dev", "5m")).toBe(14);
    expect(maxDaysFor("dev", "1h")).toBe(400);
    expect(maxDaysFor("dev", "1d")).toBe(3650);
  });
});

describe("parseLimit / parseCategory", () => {
  it("不给用默认值;不是 1..max 的整数回 400,不悄悄换成默认值", () => {
    expect(parseLimit(null, 100, 1000)).toEqual({ ok: true, value: 100 });
    expect(parseLimit("", 100, 1000)).toEqual({ ok: true, value: 100 });
    expect(parseLimit("1000", 100, 1000)).toEqual({ ok: true, value: 1000 });
    for (const bad of ["0", "1001", "-1", "1.5", "abc", " 5"]) {
      expect(parseLimit(bad, 100, 1000), bad).toMatchObject({
        ok: false,
        status: 400,
      });
    }
  });

  it("品类去掉首尾空白;空的、太长的回 400", () => {
    expect(parseCategory(null)).toEqual({ ok: true, value: null });
    expect(parseCategory("  Sports ")).toEqual({ ok: true, value: "Sports" });
    expect(parseCategory("   ")).toMatchObject({ ok: false, status: 400 });
    expect(parseCategory("x".repeat(81))).toMatchObject({
      ok: false,
      status: 400,
    });
  });
});

describe("parseHistoryParams", () => {
  it("不给是日线 7 天;空串也算没给", () => {
    expect(
      parseHistoryParams(raw(null), "free", DATA_MARKET_INTERVALS),
    ).toEqual({ ok: true, value: { interval: "1d", days: 7, maxDays: 7 } });
    expect(
      parseHistoryParams(raw("", ""), "paid", DATA_MARKET_INTERVALS),
    ).toEqual({ ok: true, value: { interval: "1d", days: 7, maxDays: 90 } });
  });

  it("不认识、这条端点没有的粒度回 400;说明可以补一句", () => {
    expect(parseHistoryParams(raw("1w"), "dev", DATA_MARKET_INTERVALS)).toEqual(
      {
        ok: false,
        status: 400,
        error: "interval must be one of 1d, 1h, 5m",
      },
    );
    expect(
      parseHistoryParams(raw("5m"), "dev", DATA_SITE_INTERVALS, "only hourly"),
    ).toEqual({
      ok: false,
      status: 400,
      error: "interval must be one of 1d, 1h (only hourly)",
    });
  });

  it("这一档拿不到的粒度回 403,写明要哪一档(不悄悄降成日线)", () => {
    expect(
      parseHistoryParams(raw("1h"), "free", DATA_MARKET_INTERVALS),
    ).toEqual({
      ok: false,
      status: 403,
      error: "interval 1h needs a paid key (this caller is on the free plan)",
    });
    expect(
      parseHistoryParams(raw("5m"), "paid", DATA_MARKET_INTERVALS),
    ).toMatchObject({ status: 403, error: expect.stringContaining("dev key") });
  });

  it("天数超过上限截到上限;不是正整数回 400", () => {
    expect(
      parseHistoryParams(raw("1h", "365"), "paid", DATA_MARKET_INTERVALS),
    ).toEqual({ ok: true, value: { interval: "1h", days: 90, maxDays: 90 } });
    expect(
      parseHistoryParams(raw("5m", "30"), "dev", DATA_MARKET_INTERVALS),
    ).toEqual({ ok: true, value: { interval: "5m", days: 14, maxDays: 14 } });
    expect(
      parseHistoryParams(raw("1d", "99999"), "dev", DATA_MARKET_INTERVALS),
    ).toEqual({
      ok: true,
      value: { interval: "1d", days: 3650, maxDays: 3650 },
    });
    for (const bad of ["0", "-3", "2.5", "seven"]) {
      expect(
        parseHistoryParams(raw("1d", bad), "dev", DATA_MARKET_INTERVALS),
        bad,
      ).toEqual({
        ok: false,
        status: 400,
        error: "days must be a positive integer",
      });
    }
  });
});

describe("historyWindow", () => {
  const T = Date.UTC(2026, 10, 12, 5, 0, 0) / 1000; // 05:00 UTC

  it("还什么都没有是 null", () => {
    expect(historyWindow("1h", 7, null)).toBeNull();
  });

  it("小时线到卷到的那个整点为止", () => {
    // 卷到了 04:00 那一小时:through = 05:00。
    expect(historyWindow("1h", 2, T)).toEqual({ from: T - 2 * D, to: T });
    // through 落在整点之间(现在这一刻):取它之前的整点。
    expect(historyWindow("1h", 1, T + 1800)).toEqual({ from: T - D, to: T });
  });

  it("日线到最后一个过完的 UTC 日为止", () => {
    const day = Date.UTC(2026, 10, 12) / 1000;
    expect(historyWindow("1d", 7, T)).toEqual({ from: day - 7 * D, to: day });
    // 23:00 那一小时卷完,through 正好是次日 0 点:那一天算过完了。
    expect(historyWindow("1d", 1, day)).toEqual({ from: day - D, to: day });
  });

  it("5 分钟快照把最近写完的那一轮也算进去", () => {
    expect(historyWindow("5m", 1, T + 300)).toEqual({
      from: T + 600 - D,
      to: T + 600,
    });
    expect(historyWindow("5m", 1, T + 300 + 60)).toEqual({
      from: T + 600 - D,
      to: T + 600,
    });
  });

  it("窗口长度就是天数", () => {
    for (const interval of ["1d", "1h", "5m"] as const) {
      const w = historyWindow(interval, 3, T + 7 * H)!;
      expect(w.to - w.from).toBe(3 * D);
    }
  });
});
