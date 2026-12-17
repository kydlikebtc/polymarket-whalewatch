import { describe, expect, it } from "vitest";
import type { VerdictRecord } from "../../lib/followVerdict";
import {
  bucketText,
  invertedLine,
  thresholdLine,
  verdictRow,
} from "./followVerdictView";

const T0 = Date.UTC(2026, 11, 17, 12, 0) / 1000;

const rec = (over: Partial<VerdictRecord> = {}): VerdictRecord => ({
  version: 1,
  thresholds: null,
  lastDerive: null,
  groups: [],
  inverted: false,
  since: null,
  ms: 1,
  ...over,
});

describe("结论战绩卡", () => {
  it("门槛那一句：没推导过、样本不够、定了", () => {
    expect(thresholdLine(rec())).toContain("还没推导过");
    expect(
      thresholdLine(
        rec({ lastDerive: { at: T0, ok: false, rows: 20, markets: 12 } }),
      ),
    ).toBe(
      "追价门槛还没定：2026-12-17 12:00 UTC 试过一次，已结算、有 5 分钟价的提醒只有 12 个市场（要 30 个），6 小时后再试。之前所有结论都是「不评」。",
    );
    expect(
      thresholdLine(
        rec({
          thresholds: {
            version: 1,
            lower: 1,
            upper: 3,
            derivedAt: T0,
            rows: 900,
            markets: 310,
            overall: -0.012,
            buckets: [],
          },
        }),
      ),
    ).toBe(
      "规则 v1：追价 ≤ 1¢ 才可能可跟，> 3¢ 别追。2026-12-17 12:00 UTC 按 900 条提醒、310 个市场定下，之后不再改，要改升 v2。整体「5 分钟后跟」每 1 美元 −1.2%。",
    );
  });

  it("一行的格子；样本不足；区间", () => {
    const g = {
      verdict: "follow" as const,
      total: 50,
      settled: 40,
      markets: 35,
      winRate: 0.55,
      ret: { n: 40, markets: 35, ret: 0.031, lo: -0.02, hi: 0.08 },
      thin: false,
    };
    expect(verdictRow(g)).toEqual({
      label: "可跟",
      total: "50",
      settled: "40 · 35 个市场",
      win: "55.0%",
      ret: "+3.1%",
      sub: "95% 区间 −2.0% ~ +8.0%",
    });
    expect(
      verdictRow({
        ...g,
        thin: true,
        winRate: null,
        ret: { ...g.ret, ret: null },
      }),
    ).toMatchObject({ win: "—", ret: "—", sub: "样本不足（不到 30 个市场）" });
  });

  it("追价桶和判反的警告", () => {
    expect(bucketText({ lo: null, hi: 0, n: 5, markets: 4, ret: 0.1 })).toBe(
      "≤ 0¢：5 条 · 4 个市场 · +10.0%",
    );
    expect(bucketText({ lo: 15, hi: null, n: 0, markets: 0, ret: null })).toBe(
      "> 15¢：0 条 · 0 个市场 · —",
    );
    expect(bucketText({ lo: 1, hi: 2, n: 3, markets: 3, ret: -0.05 })).toBe(
      "1–2¢：3 条 · 3 个市场 · −5.0%",
    );
    expect(invertedLine(rec())).toBeNull();
    expect(invertedLine(rec({ inverted: true }))).toContain("判反了");
  });
});
