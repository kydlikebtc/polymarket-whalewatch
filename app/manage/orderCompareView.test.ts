import { describe, expect, it } from "vitest";
import type { OrderCompareReport } from "../../lib/discovery";
import type {
  PoolOrderStyle,
  StyleCompareReport,
} from "../../lib/walletFingerprint";
import {
  channelCells,
  discoveryCompareEmpty,
  discoveryCompareLedger,
  dropText,
  fillOnlyLines,
  hammerSummary,
  hammerVerdict,
  medianText,
  styleCompareLedger,
} from "./orderCompareView";
import { pushTally } from "./shared";

// 「合单校准」分区两张对照卡片的展示(拆单聚合 S25,P23)和策略表「推送中 N / M 档」的分子分母。

const NOW = Date.UTC(2026, 11, 4, 6) / 1000;
const DAY = 86_400;

const report = (
  over: Partial<OrderCompareReport> = {},
): OrderCompareReport => ({
  nowSec: NOW,
  windowDays: 30,
  rule: { gapSec: 120, maxSpanSec: 600 },
  since: NOW - 40 * DAY,
  channels: [
    { channel: "splitter", byFill: 12, byOrder: 9, both: 9 },
    { channel: "insider", byFill: 4, byOrder: 5, both: 3 },
  ],
  fillOnly: [],
  ...over,
});

describe("发现通道卡片", () => {
  it("两条通道两种判法都是 0 才算空", () => {
    expect(discoveryCompareEmpty(report())).toBe(false);
    expect(
      discoveryCompareEmpty(
        report({
          channels: [
            { channel: "splitter", byFill: 0, byOrder: 0, both: 0 },
            { channel: "insider", byFill: 0, byOrder: 0, both: 0 },
          ],
        }),
      ),
    ).toBe(true);
  });

  it("记录不满 30 天时照实写从什么时候起", () => {
    expect(discoveryCompareLedger(report())).toBe(
      "近 30 天 · 合单：相邻成交间隔不超过 120 秒、首尾不超过 10 分钟",
    );
    expect(discoveryCompareLedger(report({ since: NOW - 2 * DAY }))).toBe(
      "从 12-02 06:00 UTC 起记录（还不满 30 天） · 合单：相邻成交间隔不超过 120 秒、首尾不超过 10 分钟",
    );
    expect(discoveryCompareLedger(report({ since: null }))).toMatch(
      /^还没开始记录 · /,
    );
  });

  it("五格:只有按单笔、只有按合单由三个数减出来", () => {
    const [splitter, insider] = report().channels;
    expect(channelCells(splitter)).toEqual({
      byFill: "12",
      byOrder: "9",
      both: "9",
      fillOnly: "3",
      orderOnly: "0",
    });
    expect(channelCells(insider)).toEqual({
      byFill: "4",
      byOrder: "5",
      both: "3",
      fillOnly: "1",
      orderOnly: "2",
    });
  });

  it("「只有按单笔才过」一行:几笔几张、平均每笔和每张", () => {
    expect(
      fillOnlyLines({
        address: "0xabc",
        channel: "splitter",
        conditionId: "0xc1",
        title: null,
        slug: null,
        outcome: null,
        fills: 5,
        orders: 1,
        avgFillUsd: 6_000,
        avgOrderUsd: 30_000,
        ts: NOW,
      }),
    ).toEqual({ shape: "5 笔 → 1 张", avg: "每笔 $6,000 · 每张 $30,000" });
  });
});

const style = (over: Partial<PoolOrderStyle> = {}): PoolOrderStyle => ({
  wallet: "0xa",
  alerts: 7,
  orders: 2,
  medUsd: 20_000,
  medOrderUsd: 60_000,
  hammerByFill: false,
  hammerByOrder: true,
  ...over,
});

describe("风格标签卡片", () => {
  it("判法:哪一种口径判了「重锤」", () => {
    expect(hammerVerdict(style())).toBe("只有按合单是重锤");
    expect(
      hammerVerdict(style({ hammerByFill: true, hammerByOrder: false })),
    ).toBe("只有按单笔是重锤");
    expect(hammerVerdict(style({ hammerByFill: true }))).toBe("两种都是");
    expect(hammerVerdict(style({ hammerByOrder: false }))).toBe("两种都不是");
  });

  it("提醒数和合单数带比例,两个中位数并排", () => {
    expect(dropText(style())).toBe("7 条 → 2 张 · 29%");
    expect(dropText(style({ alerts: 0, orders: 0 }))).toBe("0 条 → 0 张");
    expect(medianText(style())).toBe("每条 $20,000 · 每张 $60,000");
  });

  it("总数一行和口径一行", () => {
    const r: StyleCompareReport = {
      windowDays: 90,
      minAlerts: 5,
      hammerUsd: 50_000,
      rule: { gapSec: 120, maxSpanSec: 600 },
      wallets: 1_204,
      hammer: { byFill: 31, byOrder: 44, both: 29 },
      differs: 17,
      hammerDiffers: [],
      topDrops: [],
    };
    expect(hammerSummary(r)).toBe(
      "「重锤」（金额中位数不少于 $50,000）：按单笔 31 个，按合单 44 个，两种都判的 29 个；判得不一样的 17 个。",
    );
    expect(styleCompareLedger(r)).toBe(
      "近 90 天 · 风格表里的钱包 1,204 个（提醒至少 5 条） · 合单：相邻间隔不超过 120 秒、首尾不超过 10 分钟",
    );
  });
});

describe("pushTally", () => {
  it("影子档不算可推送的档:分子分母都不含它,手工改成推送中也不算", () => {
    expect(
      pushTally([
        { pushEnabled: true },
        { pushEnabled: false },
        { pushEnabled: true, shadow: true },
      ]),
    ).toEqual({ pushed: 1, total: 2, shadow: 1 });
    expect(pushTally([])).toEqual({ pushed: 0, total: 0, shadow: 0 });
  });
});
