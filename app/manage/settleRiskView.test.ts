import { describe, expect, it } from "vitest";
import type { SettleRiskBacktest } from "../../lib/settleRisk";
import {
  settleRiskBaseLine,
  settleRiskRunLine,
  settleRiskTierRow,
} from "./settleRiskView";

const NOW = 1_900_000_000;
const run = {
  startedAt: NOW - 120,
  finishedAt: NOW - 100,
  markets: 500,
  high: 12,
  mid: 80,
  low: 408,
  exitRead: 60,
  exitFailed: 2,
  error: null,
};

describe("结算风险分回看卡的文字", () => {
  it("没跑过 / 跑过 / 过期", () => {
    expect(settleRiskRunLine(null, NOW, 5400).text).toContain("还没跑过");
    const ok = settleRiskRunLine(run, NOW, 5400);
    expect(ok.stale).toBe(false);
    expect(ok.text).toContain("500 个市场，高 12、中 80、低 408");
    expect(ok.text).toContain("（2 个没读到）");
    const old = settleRiskRunLine(run, NOW + 6000, 5400);
    expect(old.stale).toBe(true);
    expect(old.text).toContain("过期了");
  });

  it("一档一行;没有样本写横线", () => {
    expect(
      settleRiskTierRow({
        tier: "high",
        markets: 1200,
        troubled: 30,
        rate: 0.025,
      }),
    ).toEqual({ label: "高", markets: "1,200", troubled: "30", rate: "2.5%" });
    expect(
      settleRiskTierRow({ tier: "mid", markets: 0, troubled: 0, rate: null })
        .rate,
    ).toBe("—");
  });

  it("基准行:没有回看市场时说从哪天开始攒", () => {
    const empty = {
      markets: 0,
      troubled: 0,
      baseRate: null,
      tiers: [],
      thin: true,
      highLift: null,
      causes: { contested: 0, lateClarify: 0, leadLost: 0 },
      current: { high: 0, mid: 0, low: 0 },
      run: null,
    } satisfies SettleRiskBacktest;
    expect(settleRiskBaseLine(empty)).toContain("还没有");
    expect(
      settleRiskBaseLine({
        ...empty,
        markets: 10,
        troubled: 3,
        baseRate: 0.3,
        causes: { contested: 1, lateClarify: 1, leadLost: 1 },
      }),
    ).toContain("10 个市场里出事 3 个（30.0%）");
  });
});
