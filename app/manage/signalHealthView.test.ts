import { describe, expect, it } from "vitest";
import { DEFAULT_CONDITIONS } from "../../lib/alertConditions";
import type {
  HealthWindow,
  SignalHealthReport,
  ThresholdSuggestion,
  TypeHealth,
} from "../../lib/signalHealth";
import {
  belowLines,
  centsText,
  excessRateText,
  headline,
  hitText,
  priceLabel,
  priceOutside,
  sizeOutside,
  sizeLabel,
  suggestionLines,
  verdictTone,
  zText,
} from "./signalHealthView";

// /manage「信号健康度」每一格写什么(下一轮脑暴 W8)。

const w = (over: Partial<HealthWindow> = {}): HealthWindow => ({
  settled: 80,
  wins: 41,
  implied: 37.2,
  excess: 3.8,
  sd: 4.4,
  markoutN: 90,
  markout: 0.012,
  markoutSd: 0.05,
  ...over,
});
const h = (over: Partial<TypeHealth> = {}): TypeHealth => ({
  type: "large",
  current: w(),
  baseline: w(),
  verdict: "ok",
  reasons: [],
  ...over,
});

describe("signalHealthView", () => {
  it("数字的写法", () => {
    expect(hitText(w())).toBe("41/80 中 · 预期 37.2");
    expect(excessRateText(w())).toBe("+4.8%");
    expect(excessRateText(w({ settled: 0 }))).toBe("—");
    expect(zText(w())).toBe("+0.9σ");
    expect(centsText(-0.0123)).toBe("−1.2¢");
    expect(centsText(null)).toBe("—");
    expect(sizeLabel({ lo: 10_000, hi: 25_000 })).toBe("$10k–$25k");
    expect(sizeLabel({ lo: 250_000, hi: null })).toBe("≥ $250k");
    expect(priceLabel({ lo: 0.2, hi: 0.5 })).toBe("20¢–50¢");
    expect(priceLabel({ lo: 0.95, hi: null })).toBe("≥ 95¢");
  });

  it("判定的颜色和原因,卡顶一句话", () => {
    expect(verdictTone("below")).toBe("bad");
    expect(verdictTone("ok")).toBe("ok");
    expect(verdictTone("thin")).toBe("idle");
    expect(
      belowLines({
        health: [
          h({ verdict: "below", reasons: ["vsMarket", "markout"] }),
          h({ type: "smart" }),
        ],
      }),
    ).toEqual([
      "大额:比市场同价位预期差出 2 倍运气尺度以上;1 小时 markout 比前 90 天低出 2 倍标准误以上。",
    ]);
    const report = (health: TypeHealth[]) =>
      ({ health }) as unknown as SignalHealthReport;
    expect(
      headline(report([h({ verdict: "below" }), h({ type: "smart" })])),
    ).toBe("大额掉到基线以下:看下面的原因和阈值建议。");
    expect(headline(report([h(), h({ type: "smart" })]))).toBe(
      "大额、聪明钱都在基线附近。",
    );
    expect(headline(report([h({ verdict: "thin" })]))).toContain("样本还不够");
  });

  it("阈值建议:样本不够先不建议;有建议写从多少改到多少;没有写不用动", () => {
    const base: ThresholdSuggestion = {
      days: 90,
      conditions: { minUsd: 10_000, minPrice: null, maxPrice: 0.95 },
      settled: 120,
      size: [],
      price: [],
      minUsd: null,
      minPrice: null,
      maxPrice: null,
      weakMiddle: [],
    };
    expect(suggestionLines({ ...base, settled: 12 })).toEqual([
      "近 90 天已结算的大额告警只有 12 条,样本不够,先不建议。",
    ]);
    expect(suggestionLines(base)).toEqual([
      "最小金额 $10k:不用动,没有哪一低档显著为负。",
      "价格上下限:不用动,两头的价格段都没有显著为负。",
    ]);
    const lines = suggestionLines({
      ...base,
      minUsd: 25_000,
      minPrice: 0.2,
      weakMiddle: [{ lo: 0.5, hi: 0.8 }],
    });
    expect(lines[0]).toContain("$10k → 可以考虑提到 $25k");
    expect(lines[1]).toContain("没设 → 可以考虑设成 20¢");
    expect(lines[2]).toContain("50¢–80¢");
    expect(DEFAULT_CONDITIONS.minUsd).toBe(10_000);
  });

  it("整档在现在的门槛外面:标出来,不算建议", () => {
    const s = {
      conditions: { minUsd: 10_000, minPrice: 0.1, maxPrice: 0.95 },
    };
    expect(sizeOutside(s, { lo: 0, hi: 10_000 })).toBe(true);
    expect(sizeOutside(s, { lo: 10_000, hi: 25_000 })).toBe(false);
    expect(sizeOutside(s, { lo: 250_000, hi: null })).toBe(false);
    expect(priceOutside(s, { lo: 0, hi: 0.1 })).toBe(true);
    expect(priceOutside(s, { lo: 0.1, hi: 0.2 })).toBe(false);
    expect(
      priceOutside(
        { conditions: { ...s.conditions, minPrice: 0.2 } },
        { lo: 0, hi: 0.2 },
      ),
    ).toBe(true);
    expect(priceOutside(s, { lo: 0.95, hi: null })).toBe(true);
    expect(priceOutside(s, { lo: 0.8, hi: 0.95 })).toBe(false);
    const bucket = { n: 168, excess: -20, sd: 6, z: -3.3, markout: 0.002 };
    const lines = suggestionLines({
      days: 90,
      conditions: { minUsd: 10_000, minPrice: null, maxPrice: 0.95 },
      settled: 400,
      size: [{ ...bucket, lo: 0, hi: 10_000, weak: true }],
      price: [],
      minUsd: null,
      minPrice: null,
      maxPrice: null,
      weakMiddle: [],
    });
    expect(lines[0]).toBe(
      "最小金额 $10k:不用动。显著为负的低档已经在门槛以下(门槛提高以前的告警),门槛以上没有。",
    );
  });
});
