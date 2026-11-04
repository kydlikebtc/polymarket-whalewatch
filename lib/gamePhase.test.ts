import { describe, it, expect } from "vitest";
import {
  gamePhaseLine,
  isSportsMarket,
  kickoffUtc,
  phaseAt,
  phaseSpan,
  phaseSpanZh,
  phaseTextZh,
} from "./gamePhase";

const KICKOFF = Date.UTC(2026, 10, 4, 19, 0) / 1000; // 2026-11-04 19:00 UTC

describe("isSportsMarket —— 只标体育和电竞", () => {
  it("一级分类是 Sports 或 Esports", () => {
    expect(isSportsMarket("Sports", "NBA", null)).toBe(true);
    expect(isSportsMarket("Esports", null, null)).toBe(true);
  });

  it("事件标签里没有一级大类时一级落到联赛名上,联赛名也认", () => {
    expect(isSportsMarket("NBA", null, null)).toBe(true);
    expect(isSportsMarket("Crypto", "CS2", null)).toBe(true);
  });

  it("分类不知道时看 gamma 的费率类型", () => {
    expect(isSportsMarket(null, null, "sports_fees_v2")).toBe(true);
    expect(isSportsMarket("", null, "sports_fees_v2")).toBe(true);
    expect(isSportsMarket(null, null, "crypto_fees_v2")).toBe(false);
  });

  it("非体育(带 gameStartTime 的窗口盘也在这里)、或者什么都不知道 → false", () => {
    expect(isSportsMarket("Crypto", "Bitcoin", "crypto_fees_v2")).toBe(false);
    expect(isSportsMarket("Politics", null, "politics_fees")).toBe(false);
    expect(isSportsMarket(null, null, null)).toBe(false);
    expect(isSportsMarket(undefined, undefined, undefined)).toBe(false);
  });
});

describe("phaseAt —— 与赛前 / 滚球巨鲸同一条界线", () => {
  it("开赛之前是 pregame,开赛那一秒起是 inplay", () => {
    expect(phaseAt(KICKOFF, KICKOFF - 1)).toBe("pregame");
    expect(phaseAt(KICKOFF, KICKOFF)).toBe("inplay");
    expect(phaseAt(KICKOFF, KICKOFF + 3 * 3600)).toBe("inplay");
  });

  it("没有开赛时刻或时刻不可用 → null", () => {
    expect(phaseAt(null, KICKOFF)).toBeNull();
    expect(phaseAt(undefined, KICKOFF)).toBeNull();
    expect(phaseAt(Number.NaN, KICKOFF)).toBeNull();
    expect(phaseAt(KICKOFF, null)).toBeNull();
  });
});

describe("phaseSpan —— 分钟 / 小时 / 天三档,只看绝对值", () => {
  it("不到 1 小时写分钟,至少 1 分钟", () => {
    expect(phaseSpan(0)).toEqual({ unit: "min", n: 1 });
    expect(phaseSpan(-40 * 60)).toEqual({ unit: "min", n: 40 });
    expect(phaseSpan(59 * 60)).toEqual({ unit: "min", n: 59 });
  });

  it("满 1 小时改写小时,一位小数", () => {
    expect(phaseSpan(59.6 * 60)).toEqual({ unit: "h", n: 1 });
    expect(phaseSpan(-2.5 * 3600)).toEqual({ unit: "h", n: 2.5 });
    expect(phaseSpan(47.9 * 3600)).toEqual({ unit: "h", n: 47.9 });
  });

  it("满 48 小时改写天,取整", () => {
    expect(phaseSpan(48 * 3600)).toEqual({ unit: "d", n: 2 });
    expect(phaseSpan(-5.4 * 86400)).toEqual({ unit: "d", n: 5 });
  });

  it("中文读法", () => {
    expect(phaseSpanZh(40 * 60)).toBe("40 分钟");
    expect(phaseSpanZh(3600)).toBe("1 小时");
    expect(phaseSpanZh(2.5 * 3600)).toBe("2.5 小时");
    expect(phaseSpanZh(3 * 86400)).toBe("3 天");
  });
});

describe("Telegram 那一行", () => {
  it("赛前写距开赛多久,赛中写开赛多久,都带开赛的 UTC 时刻", () => {
    const pre = { phase: "pregame" as const, startTs: KICKOFF };
    const live = { phase: "inplay" as const, startTs: KICKOFF };
    expect(phaseTextZh(pre, KICKOFF - 2.5 * 3600)).toBe("赛前 2.5 小时");
    expect(phaseTextZh(live, KICKOFF + 40 * 60)).toBe("赛中 40 分钟");
    expect(kickoffUtc(KICKOFF)).toBe("11-04 19:00 UTC");
    expect(gamePhaseLine(pre, KICKOFF - 2.5 * 3600)).toBe(
      "🏟 赛前 2.5 小时 · 开赛 11-04 19:00 UTC",
    );
  });

  it("没有相位就不出这一行", () => {
    expect(gamePhaseLine(null, KICKOFF)).toBeNull();
    expect(gamePhaseLine(undefined, KICKOFF)).toBeNull();
  });
});
