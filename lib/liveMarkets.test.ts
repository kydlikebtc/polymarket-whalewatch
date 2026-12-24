import { describe, expect, it } from "vitest";
import { inLivePriceBand, matchKey, onePerEvent } from "./liveMarkets";

const r = (conditionId: string, eventSlug: string | null) => ({
  conditionId,
  eventSlug,
});

describe("还没有结果的市场", () => {
  it("5¢ 到 95¢ 之间算(两头都含),没有价格的不算", () => {
    expect(inLivePriceBand(0.05)).toBe(true);
    expect(inLivePriceBand(1 - 0.05)).toBe(true);
    expect(inLivePriceBand(0.049)).toBe(false);
    expect(inLivePriceBand(0.951)).toBe(false);
    expect(inLivePriceBand(null)).toBe(false);
    expect(inLivePriceBand(undefined)).toBe(false);
  });
});

describe("一场只列一行", () => {
  it("副盘的事件和主盘是同一场;别的事件名里的日期不受影响", () => {
    const game = matchKey(r("0x1", "elc-bbr-bir-2026-12-26"));
    expect(matchKey(r("0x2", "elc-bbr-bir-2026-12-26-exact-score"))).toBe(game);
    expect(matchKey(r("0x3", "elc-bbr-bir-2026-12-26-more-markets"))).toBe(
      game,
    );
    expect(matchKey(r("0x4", "elc-bbr-bir-2026-12-27"))).not.toBe(game);
    // 事件名后面跟的是编号,不是副盘。
    expect(matchKey(r("0x5", "x-2026-06-26-20260625195253028"))).toBe(
      "x-2026-06-26-20260625195253028",
    );
    expect(matchKey(r("0x6", null))).toBe("0x6");
  });

  it("留最靠前的一行,顺序不变,more 是同一场另外还有几行", () => {
    expect(
      onePerEvent([r("a", "e1"), r("b", "e2"), r("c", "e1"), r("d", null)]),
    ).toEqual([
      { ...r("a", "e1"), more: 1 },
      { ...r("b", "e2"), more: 0 },
      { ...r("d", null), more: 0 },
    ]);
  });
});
