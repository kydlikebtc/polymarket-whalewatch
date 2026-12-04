import { describe, expect, it } from "vitest";
import { DICT } from "../../lib/i18n/dict";
import { translate } from "../../lib/i18n/core";
import { flowChartGapText } from "./flowChartText";

const zh = (s: string, p?: Record<string, string | number>) =>
  translate(DICT, "zh", s, p);
const en = (s: string, p?: Record<string, string | number>) =>
  translate(DICT, "en", s, p);

describe("资金流向页走势图上说空格和下限的几句", () => {
  it("按单笔：和改动前一字不差", () => {
    const g = flowChartGapText(false, null, zh);
    expect(g.empty).toBe("这一段本站没有读全的小时。");
    expect(g.summaryLower(3)).toBe("有 3 个小时没读全，数是下限");
    expect(g.tipMissing(true)).toBe("这一小时没读全，不知道");
    expect(g.tipMissing(false)).toBe("这一天的小时都没读全，不知道");
    expect(g.tipLower(20, 24)).toBe("读全了 20 / 24 个小时，数是下限");
    expect(g.legend(false)).toBe("绿柱往上是主动买入，红柱往下是主动卖出。");
    expect(g.legend(true)).toBe(
      "绿柱往上是主动买入，红柱往下是主动卖出；浅色的柱子是下限：那一段有小时没读全，或者还没过完。",
    );
  });

  it("按合单（验收 F1）：空格多半是读全了、没按合单分，说「没读全或没按合单分」", () => {
    const g = flowChartGapText(true, 1796270400, zh);
    expect(g.empty).toBe("这一段没有按合单分过的小时。");
    expect(g.summaryLower(3)).toBe("有 3 个小时没读全或没按合单分，数是下限");
    expect(g.tipMissing(true)).toBe("这一小时没读全或没按合单分，不知道");
    expect(g.tipMissing(false)).toBe(
      "这一天的小时都没读全或没按合单分，不知道",
    );
    expect(g.tipLower(20, 24)).toBe("按合单分了 20 / 24 个小时，数是下限");
    expect(g.legend(false)).toBe("绿柱往上是主动买入，红柱往下是主动卖出。");
    expect(g.legend(true)).toBe(
      "绿柱往上是主动买入，红柱往下是主动卖出；浅色的柱子是下限：那一段有小时没读全或没按合单分，或者还没过完。",
    );
  });

  it("按合单、一个按合单分过的小时都还没有：和说明条、指标卡同一句", () => {
    expect(flowChartGapText(true, null, zh).empty).toBe(
      "还没有按合单分过的小时：引擎换上这一版以后的第一轮就补上最近几个小时。",
    );
  });

  it("英文都有译文", () => {
    const g = flowChartGapText(true, 1796270400, en);
    const texts = [
      g.empty,
      g.summaryLower(3),
      g.tipMissing(true),
      g.tipMissing(false),
      g.tipLower(20, 24),
      g.legend(true),
      flowChartGapText(true, null, en).empty,
    ];
    for (const s of texts) expect(s).not.toMatch(/[一-鿿]/);
    expect(g.summaryLower(3)).toBe(
      "Hours not read in full or not split by order: 3, so this is a lower bound",
    );
  });
});
