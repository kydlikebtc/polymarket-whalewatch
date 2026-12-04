import { describe, expect, it } from "vitest";
import type { GateBReport, GateBWallet } from "../../lib/orders/recordLayers";
import type { SignalRecord } from "../../lib/signalRecord";
import {
  diffText,
  explainText,
  gateBCriteria,
  gateBDeclarations,
  gateBEmptyText,
  gateBRuleLabel,
  gateBVerdict,
  layerBrief,
  shortWallet,
} from "./gateBView";

// 「合单校准」的闸门 B 卡片每一格写什么（拆单聚合 S23，P21）。
const DAY = 86_400;
const NOW = 1_802_800_000;

const rec = (settled: number, wins: number, implied: number): SignalRecord => ({
  settled,
  wins,
  implied,
  excess: wins - implied,
  sd: Math.sqrt(settled * 0.25),
});

const wallet = (
  w: string,
  fill: SignalRecord,
  order: SignalRecord,
  unexplained = 0,
): GateBWallet => ({
  wallet: w,
  fill,
  order,
  diff: order.excess - fill.excess,
  unexplained,
  explainable: unexplained === 0,
});

function report(over: Partial<GateBReport> = {}): GateBReport {
  return {
    nowSec: NOW,
    windowDays: 30,
    since: NOW - 12 * DAY - 100,
    days: 12,
    daysOk: false,
    markets: 42,
    marketsOk: false,
    wallets: [],
    walletsOk: false,
    unexplained: [],
    allOk: false,
    empty: true,
    rules: {
      minDays: 30,
      minMarkets: 100,
      topWallets: 20,
      gapSec: 120,
      maxSpanSec: 600,
    },
    ...over,
  };
}

describe("三条标准", () => {
  it("并排不满 30 天写还差几天；市场数；还没有钱包", () => {
    const [days, markets, wallets] = gateBCriteria(report());
    expect(days).toMatchObject({ key: "days", ok: false });
    expect(days.label).toBe("合单口径和逐笔并排满 30 天");
    expect(days.reading).toMatch(
      /^已并排 12 天（从 \d\d-\d\d \d\d:\d\d UTC 起），还差 18 天$/,
    );
    expect(markets).toMatchObject({
      label: "合单口径下已结算的市场不少于 100 个",
      reading: "42 个",
      ok: false,
    });
    expect(wallets).toMatchObject({ reading: "还没有钱包有样本", ok: false });
  });

  it("没有并排标记写还没开始并排；满了不写还差几天", () => {
    expect(gateBCriteria(report({ since: null, days: null }))[0].reading).toBe(
      "还没开始并排",
    );
    const ok = gateBCriteria(
      report({ since: NOW - 31 * DAY, days: 31, daysOk: true }),
    )[0];
    expect(ok.reading).not.toContain("还差");
    expect(ok.ok).toBe(true);
  });

  it("钱包那一条：全部解释得了，或者解释不了几个", () => {
    const a = wallet("0xa", rec(6, 6, 1.2), rec(1, 1, 0.2));
    const b = wallet("0xb", rec(2, 1, 1), rec(1, 1, 0.5), 1);
    expect(
      gateBCriteria(report({ wallets: [a], walletsOk: true, empty: false }))[2]
        .reading,
    ).toBe("列出 1 个，全部解释得了");
    expect(
      gateBCriteria(
        report({ wallets: [a, b], unexplained: [b], empty: false }),
      )[2].reading,
    ).toBe("列出 2 个，解释不了 1 个");
  });
});

describe("结论", () => {
  it("三条都过只说可以当主口径用，切不切由运营者定，默认不切", () => {
    expect(gateBVerdict(report({ allOk: true }))).toBe(
      "三条都过：合单口径可以当主口径用；切不切由运营者定，默认不切。",
    );
    expect(gateBVerdict(report())).toBe(
      "还有 3 条没过，合单口径先只并排看，不当主口径。",
    );
    expect(
      gateBVerdict(report({ daysOk: true, marketsOk: true, walletsOk: false })),
    ).toBe("还有 1 条没过，合单口径先只并排看，不当主口径。");
  });

  it("空库：还没有数据", () => {
    expect(gateBEmptyText()).toMatch(/^还没有数据/);
  });
});

describe("钱包表", () => {
  it("一层两行：样本和命中、预期和超额；没有样本是 null", () => {
    expect(layerBrief(rec(6, 6, 1.2))).toEqual([
      "6 个样本，中 6",
      "预期 1.2，超额 +4.8",
    ]);
    expect(layerBrief(rec(0, 0, 0))).toBeNull();
  });

  it("超额差、解释得了吗、短地址", () => {
    const w = wallet("0x" + "ab".repeat(20), rec(6, 6, 1.2), rec(1, 1, 0.2));
    expect(diffText(w)).toBe("−4.0");
    expect(explainText(w)).toBe("解释得了");
    expect(explainText({ ...w, unexplained: 2, explainable: false })).toBe(
      "解释不了 2 笔",
    );
    expect(shortWallet(w.wallet)).toBe("0xabab…abab");
  });

  it("口径写明合单的两个数和默认不切", () => {
    const d = gateBDeclarations(report());
    expect(d.join("")).toContain("120 秒");
    expect(d.join("")).toContain("10 分钟");
    expect(d[d.length - 1]).toContain("默认不切");
  });
});

describe("口径标签", () => {
  it("和成交页、钱包页、/record 同一句，间隔读报告带的合单规则（跟着合单引擎的配置）", () => {
    expect(gateBRuleLabel(report())).toBe(
      "合单：同一钱包、同一结果、同一方向，相邻成交间隔不超过 120 秒",
    );
    const r = report();
    expect(gateBRuleLabel({ ...r, rules: { ...r.rules, gapSec: 90 } })).toBe(
      "合单：同一钱包、同一结果、同一方向，相邻成交间隔不超过 90 秒",
    );
  });
});
