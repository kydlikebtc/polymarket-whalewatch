import { describe, expect, it } from "vitest";
import type { HedgeSample } from "../../lib/hedgeLegs";
import { legParts, pushStateText, sampleSummary } from "./hedgeTagView";

const base: HedgeSample = {
  since: 0,
  checked: 0,
  tagged: 0,
  byKind: { same_market: 0, neg_risk: 0 },
  bySource: { alert: 0, holding: 0 },
  examples: [],
};

describe("hedgeTagView", () => {
  it("抽查那一句:没有买入、没有标记、有标记", () => {
    expect(sampleSummary(base)).toContain("抽查不到");
    expect(sampleSummary({ ...base, checked: 40 })).toBe(
      "最近 7 天最新 40 笔大额、聪明钱买入里，没有一笔会被标「可能是对冲腿」。",
    );
    expect(
      sampleSummary({
        ...base,
        checked: 200,
        tagged: 9,
        byKind: { same_market: 6, neg_risk: 3 },
        bySource: { alert: 7, holding: 2 },
      }),
    ).toBe(
      "最近 7 天最新 200 笔大额、聪明钱买入里，9 笔（5%）会被标「可能是对冲腿」：同一市场另一边 6 笔，互斥事件里别的选项 3 笔；反向腿来自本站提醒 7 笔、聪明钱池持仓 2 笔。",
    );
  });

  it("反向腿那一格和开关状态", () => {
    expect(
      legParts({
        kind: "same_market",
        source: "alert",
        conditionId: "0x1",
        title: "Rain",
        outcome: "Yes",
        usd: 30_000,
        at: 1,
      }),
    ).toEqual({ where: "同一市场另一边「Yes」", how: "提醒 $30K" });
    expect(
      legParts({
        kind: "neg_risk",
        source: "holding",
        conditionId: "0x2",
        title: "Candidate Y wins",
        outcome: "Yes",
        usd: 70_000,
        at: null,
      }),
    ).toEqual({
      where: "互斥事件「Candidate Y wins」Yes",
      how: "持仓成本 $70K",
    });
    expect(pushStateText(false)).toContain("/alerts 页照样标");
    expect(pushStateText(true)).toContain("⚖️ 可能是对冲腿");
  });
});
