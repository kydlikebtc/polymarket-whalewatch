import { describe, expect, it } from "vitest";
import type { PerpsLiqHour } from "../../lib/perps/liqBoard";
import {
  bucketTotal,
  liqBuckets,
  liqDayTicks,
  localBucketKey,
  type LiqBarWidth,
  type LiqBucket,
} from "./liqView";

// 永续爆仓柱的分段（Z6）。合并用的「哪一段」默认按访客的时区；这里换成按 UTC 分，测试不看机器的时区。

const D = 1_797_552_000; // 2026-12-18 00:00 UTC
const utcKey = (h: number, w: LiqBarWidth) =>
  w === 4
    ? `${Math.floor(h / 86_400)}|${Math.floor((h % 86_400) / 14_400)}`
    : String(Math.floor(h / 86_400));

const hr = (
  hour: number,
  longUsd: number | null,
  shortUsd: number | null = longUsd == null ? null : 0,
  count: number | null = longUsd == null ? null : 1,
  partial = false,
): PerpsLiqHour => ({ hour, longUsd, shortUsd, count, partial });

describe("liqBuckets", () => {
  it("one bar per hour: longs up, shorts down, unread hours have no bar", () => {
    const out = liqBuckets(
      [hr(D, 100, 20, 3), hr(D + 3600, null), hr(D + 7200, 0, 0, 0, true)],
      1,
    );
    expect(out).toEqual([
      {
        t0: D,
        t1: D + 3600,
        buy: 100,
        sell: 20,
        count: 3,
        partial: false,
        hours: 1,
        readHours: 1,
      },
      {
        t0: D + 3600,
        t1: D + 7200,
        buy: null,
        sell: null,
        count: null,
        partial: false,
        hours: 1,
        readHours: 0,
      },
      {
        t0: D + 7200,
        t1: D + 10_800,
        buy: 0,
        sell: 0,
        count: 0,
        partial: true,
        hours: 1,
        readHours: 1,
      },
    ]);
  });

  it("merges 4-hour bars and marks cut, unread and running ones as a lower bound", () => {
    // 02:00–13:00 UTC：第一段只有 2 小时（被窗口切掉），第二段有一小时没读到，第三段全读到，最后一段在走。
    const hours = [
      hr(D + 2 * 3600, 10),
      hr(D + 3 * 3600, 5, 5, 2),
      hr(D + 4 * 3600, 1),
      hr(D + 5 * 3600, null),
      hr(D + 6 * 3600, 2, 8, 4),
      hr(D + 7 * 3600, 0, 0, 0),
      hr(D + 8 * 3600, 3),
      hr(D + 9 * 3600, 3),
      hr(D + 10 * 3600, 3),
      hr(D + 11 * 3600, 3),
      hr(D + 12 * 3600, 7, 1, 1, true),
    ];
    const out = liqBuckets(hours, 4, utcKey);
    expect(
      out.map((b) => [
        (b.t0 - D) / 3600,
        (b.t1 - D) / 3600,
        b.buy,
        b.sell,
        b.count,
        b.partial,
      ]),
    ).toEqual([
      [2, 4, 15, 5, 3, true],
      [4, 8, 3, 8, 5, true],
      [8, 12, 12, 0, 4, false],
      [12, 13, 7, 1, 1, true],
    ]);
    // 合起来的多空和明细一样多。
    const sum = (f: (h: PerpsLiqHour) => number | null) =>
      hours.reduce((a, h) => a + (f(h) ?? 0), 0);
    expect(out.reduce((a, b) => a + (b.buy ?? 0), 0)).toBe(
      sum((h) => h.longUsd),
    );
    expect(out.reduce((a, b) => a + (b.sell ?? 0), 0)).toBe(
      sum((h) => h.shortUsd),
    );
  });

  it("keeps a day with no hour read as no bar, not a zero", () => {
    const hours = [
      ...Array.from({ length: 24 }, (_, i) => hr(D + i * 3600, null)),
      ...Array.from({ length: 24 }, (_, i) => hr(D + 86_400 + i * 3600, 1)),
    ];
    const out = liqBuckets(hours, 24, utcKey);
    expect(out.map((b) => [b.buy, b.count, b.partial])).toEqual([
      [null, null, false],
      [24, 24, false],
    ]);
  });
});

describe("liqDayTicks and localBucketKey", () => {
  /** 当地时间 12-15 0 点起的第 h 个小时。 */
  const local = (h: number) => new Date(2026, 11, 15, h).getTime() / 1000;
  const bucket = (t0: number): LiqBucket => ({
    t0,
    t1: t0 + 3600,
    buy: 0,
    sell: 0,
    count: 0,
    hours: 1,
    readHours: 1,
  });

  it("labels each new local day, and the first bar too when there are few", () => {
    const hourly = Array.from({ length: 72 }, (_, h) => bucket(local(h)));
    expect(liqDayTicks(hourly)).toEqual([24, 48]);
    const daily = [0, 24, 48].map((h) => bucket(local(h)));
    expect(liqDayTicks(daily)).toEqual([0, 1, 2]);
  });

  it("groups hours by local day and 4-hour block", () => {
    expect(localBucketKey(local(3), 4)).toBe(localBucketKey(local(0), 4));
    expect(localBucketKey(local(4), 4)).not.toBe(localBucketKey(local(3), 4));
    expect(localBucketKey(local(23), 24)).toBe(localBucketKey(local(0), 24));
    expect(localBucketKey(local(24), 24)).not.toBe(
      localBucketKey(local(23), 24),
    );
  });
});

describe("bucketTotal", () => {
  it("is null for a bar never read", () => {
    expect(bucketTotal(liqBuckets([hr(D, 4, 6)], 1)[0])).toBe(10);
    expect(bucketTotal(liqBuckets([hr(D, null)], 1)[0])).toBeNull();
  });
});
