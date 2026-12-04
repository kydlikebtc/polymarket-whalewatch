import { describe, it, expect } from "vitest";
import {
  DEFAULT_TIERS_USD,
  replayKnownUsd,
  shouldNotifyAdd,
  tierOf,
  tierUsdOf,
} from "./tiers";

describe("tierOf", () => {
  it.each([
    [0, 0],
    [-5, 0],
    [Number.NaN, 0],
    [Number.POSITIVE_INFINITY, 0],
    [24_999.99, 0],
    [25_000, 1],
    [49_999, 1],
    [50_000, 2],
    [99_999, 2],
    [100_000, 3],
    [250_000, 4],
    [500_000, 5],
    [999_999, 5],
    [1_000_000, 6],
    [1_999_999, 6],
    [2_000_000, 7],
    [3_999_999, 7],
    [4_000_000, 8],
    [8_000_000, 9],
  ])("%s → 第 %s 档", (usd, tier) => {
    expect(tierOf(usd)).toBe(tier);
  });

  it("默认档位是 2.5 万到 100 万共六档", () => {
    expect(DEFAULT_TIERS_USD).toEqual([
      25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000,
    ]);
  });

  it("可以换一套档位", () => {
    expect(tierOf(15_000, [10_000, 20_000])).toBe(1);
    expect(tierOf(20_000, [10_000, 20_000])).toBe(2);
    expect(tierOf(40_000, [10_000, 20_000])).toBe(3);
    expect(tierOf(40_000, [])).toBe(0);
  });
});

describe("tierUsdOf", () => {
  it.each([
    [0, null],
    [1, 25_000],
    [3, 100_000],
    [6, 1_000_000],
    [7, 2_000_000],
    [9, 8_000_000],
  ])("第 %s 档的门槛是 %s", (tier, usd) => {
    expect(tierUsdOf(tier)).toBe(usd);
  });

  it("档位编号不是正整数时没有门槛", () => {
    expect(tierUsdOf(-1)).toBeNull();
    expect(tierUsdOf(1.5)).toBeNull();
    expect(tierUsdOf(Number.NaN)).toBeNull();
    expect(tierUsdOf(3, [])).toBeNull();
  });

  it("金额所在那一档的门槛不超过金额本身，换一套档位也一样", () => {
    for (const tiers of [DEFAULT_TIERS_USD, [10_000, 20_000]]) {
      for (const usd of [
        10_000, 19_999, 20_000, 39_999, 40_000, 140_000, 2_500_000,
      ]) {
        const t = tierOf(usd, tiers);
        const floor = tierUsdOf(t, tiers);
        if (t === 0) expect(floor).toBeNull();
        else {
          expect(floor).not.toBeNull();
          expect(floor!).toBeLessThanOrEqual(usd);
          expect(tierOf(floor!, tiers)).toBe(t);
        }
      }
    }
  });
});

describe("shouldNotifyAdd", () => {
  it.each([
    // 跨档且多出 25% 以上：通知
    [12_000, 27_000, true],
    [58_500, 202_140, true],
    [60_000, 102_000, true],
    // 不到 1.25 倍：哪条路都不通知
    [24_000, 26_000, false],
    [90_000, 102_000, false],
    [40_000, 49_999, false],
    // 刚好 1.25 倍并且跨档：通知
    [40_000, 50_000, true],
    // 同档、1.25 倍以上但没翻倍：不通知
    [50_000, 65_000, false],
    [60_000, 90_000, false],
    // 同档翻倍：多出至少 2.5 万才通知
    [26_000, 52_000, true], // 也跨档了
    [10_000, 20_000, false], // 翻倍但只多 1 万，也没跨档
    [1_100_000, 2_000_000, true], // 跨到 200 万这一档
    [2_100_000, 3_900_000, false], // 同档、不到翻倍
    // 已知为 0：累计到第一档才通知
    [0, 24_999, false],
    [0, 25_000, true],
  ])("已知 %s、累计 %s → %s", (known, cum, expected) => {
    expect(shouldNotifyAdd(known, cum)).toBe(expected);
  });

  it("同档翻倍、多出刚好 2.5 万：通知", () => {
    // 2.5 万到 5 万会跨档，用一套只有一档的档位单看翻倍这条路。
    expect(shouldNotifyAdd(25_000, 50_000, [1_000_000])).toBe(true);
    expect(shouldNotifyAdd(24_000, 48_000, [1_000_000])).toBe(false);
  });
});

describe("replayKnownUsd", () => {
  it("没有账本行时返回 null", () => {
    expect(replayKnownUsd([])).toBeNull();
  });

  it("只有一行：已知就是这一行", () => {
    expect(replayKnownUsd([{ ts: 100, usd: 12_000 }])).toEqual({
      known: 12_000,
      cum: 12_000,
    });
  });

  it("每一步累计一次，该通知时把已知推进到当时的累计", () => {
    // 1.2 万 → 2.7 万跨档（已知推进到 2.7 万）→ 3 万不够（已知不动）
    expect(
      replayKnownUsd([
        { ts: 100, usd: 12_000 },
        { ts: 200, usd: 15_000 },
        { ts: 300, usd: 3_000 },
      ]),
    ).toEqual({ known: 27_000, cum: 30_000 });
  });

  it("同一秒的行并成一步", () => {
    // 合成一步：已知 9 万。不合并的话已知会停在 6 万。
    const merged = replayKnownUsd([
      { ts: 100, usd: 60_000 },
      { ts: 100, usd: 30_000 },
    ]);
    expect(merged).toEqual({ known: 90_000, cum: 90_000 });
    expect(shouldNotifyAdd(merged!.known, merged!.cum + 12_000)).toBe(false);
    const split = replayKnownUsd([
      { ts: 100, usd: 60_000 },
      { ts: 101, usd: 30_000 },
    ]);
    expect(split).toEqual({ known: 60_000, cum: 90_000 });
    expect(shouldNotifyAdd(split!.known, split!.cum + 12_000)).toBe(true);
  });

  it("按成交时间排序，不看传入的顺序", () => {
    expect(
      replayKnownUsd([
        { ts: 300, usd: 3_000 },
        { ts: 100, usd: 12_000 },
        { ts: 200, usd: 15_000 },
      ]),
    ).toEqual({ known: 27_000, cum: 30_000 });
  });

  it("金额不是有限数的行跳过", () => {
    expect(
      replayKnownUsd([
        { ts: 100, usd: Number.NaN },
        { ts: 200, usd: 12_000 },
      ]),
    ).toEqual({ known: 12_000, cum: 12_000 });
    expect(replayKnownUsd([{ ts: 100, usd: Number.NaN }])).toBeNull();
  });
});
