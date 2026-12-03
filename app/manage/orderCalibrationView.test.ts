import { describe, expect, it } from "vitest";
import { DEC03_ALERTABLE } from "../../lib/orders/fixtures/dec03";
import {
  buildOrderReplayReport,
  type HitRateReading,
  type ReplayFill,
} from "../../lib/orders/replay";
import {
  bucketsText,
  durationBucketLabel,
  emptyText,
  fillBucketLabel,
  gapLabel,
  hitText,
  isEmptyReplay,
  ledgerLine,
  multiFillsText,
  multiText,
  multiUsdText,
  noticesText,
  pct,
  replayHeadline,
  tookText,
  utcStamp,
} from "./orderCalibrationView";

// 「合单校准」卡片的文案。报告用 12 月 3 日的样本现算（假钱包），整句逐字比较。

const NOW = 1_796_266_000;
const fills: ReplayFill[] = DEC03_ALERTABLE.map((t) => ({
  wallet: t.proxyWallet,
  asset: t.asset,
  conditionId: t.conditionId,
  side: t.side,
  ts: t.timestamp,
  size: t.size,
  price: t.price,
  usd: t.size * t.price,
  resolved: false,
  resolutionPrice: null,
  won: null,
}));
const report = buildOrderReplayReport({
  fills,
  skipped: 0,
  nowSec: NOW,
  elapsedMs: 412,
});
const g120 = report.gaps[2];
const g30 = report.gaps[0];

describe("账本回放卡片的文案", () => {
  it("卡片标题那句话：默认 120 秒间隔下的合单数和两种规则的通知覆盖率", () => {
    expect(replayHeadline(report)).toBe(
      "按 120 秒间隔，35 笔合成 25 张合单，其中 4 张不止一笔。通知覆盖率：合单规则 95.8%（23 条首发、5 条加码），现有规则 61.3%（23 条推送）。",
    );
  });

  it("账本概况：笔数、金额、钱包、市场、起止时间（UTC）、用时", () => {
    expect(ledgerLine(report)).toBe(
      "近 30 天的账本：35 笔，$929,592，14 个钱包、17 个市场，12-03 01:19 到 12-03 02:38 UTC。这次算了 412 毫秒。",
    );
    expect(
      ledgerLine({
        ...report,
        ledger: { ...report.ledger, skipped: 3 },
        elapsedMs: null,
      }),
    ).toBe(
      "近 30 天的账本：35 笔，$929,592，14 个钱包、17 个市场，12-03 01:19 到 12-03 02:38 UTC。另有 3 行缺字段，没算进来。",
    );
  });

  it("每一档的格子：间隔、多笔合单、多笔里的成交和金额、通知条数", () => {
    expect([gapLabel(g120, report), gapLabel(g30, report)]).toEqual([
      "120 秒（默认）",
      "30 秒",
    ]);
    expect(multiText(g120)).toBe("4 张 · 16.0%");
    expect(multiFillsText(g120, report)).toBe("14 笔 · 40.0%");
    expect(multiUsdText(g120, report)).toBe("$514,761 · 55.4%");
    expect(noticesText(g120)).toBe("23 条首发 + 5 条加码");
    expect(multiText(g30)).toBe("5 张 · 17.9%");
  });

  it("笔数和时长的分布：只列有合单的桶", () => {
    expect(bucketsText(g120.fillCounts, fillBucketLabel)).toBe(
      "1 笔 21 · 2 笔 1 · 3–5 笔 3",
    );
    expect(bucketsText(g120.durations, durationBucketLabel)).toBe(
      "同一秒 1 · 31–60 秒 1 · 61–120 秒 2",
    );
    expect(bucketsText(g30.durations, durationBucketLabel)).toBe(
      "同一秒 1 · 1–30 秒 3 · 31–60 秒 1",
    );
  });

  it.each([
    [{ lo: 1, hi: 1 }, "1 笔"],
    [{ lo: 3, hi: 5 }, "3–5 笔"],
    [{ lo: 11, hi: null }, "11 笔以上"],
  ])("笔数桶 %o → %s", (b, want) => {
    expect(fillBucketLabel({ ...b, orders: 1, usd: 1 })).toBe(want);
  });

  it.each([
    [{ lo: 0, hi: 0 }, "同一秒"],
    [{ lo: 1, hi: 30 }, "1–30 秒"],
    [{ lo: 301, hi: null }, "301 秒以上"],
  ])("时长桶 %o → %s", (b, want) => {
    expect(durationBucketLabel({ ...b, orders: 1, usd: 1 })).toBe(want);
  });

  it("没有多笔合单时分布写不出来，给 null（调用方画 —）", () => {
    expect(
      bucketsText(
        g120.durations.map((b) => ({ ...b, orders: 0 })),
        durationBucketLabel,
      ),
    ).toBeNull();
  });
});

describe("命中率格子", () => {
  const h = (over: Partial<HitRateReading>): HitRateReading => ({
    n: 0,
    hits: 0,
    rate: null,
    lo: null,
    hi: null,
    markets: 0,
    pushes: 0,
    pending: 0,
    ...over,
  });

  it.each<[string, HitRateReading, { main: string; lines: string[] }]>([
    [
      "一个都没结算",
      h({ pending: 35 }),
      { main: "还没有结算的", lines: ["还在等 35 笔"] },
    ],
    ["空账本", h({}), { main: "还没有结算的", lines: [] }],
    [
      "样本不足：不给命中率",
      h({ n: 29, hits: 20, rate: 20 / 29, markets: 12, pending: 6 }),
      {
        main: "样本不足",
        lines: ["分出输赢的 29 笔 · 12 个市场", "还在等 6 笔"],
      },
    ],
    [
      "刚好到门槛：给命中率、样本和区间",
      h({ n: 30, hits: 18, rate: 0.6, lo: 0.41, hi: 0.76, markets: 14 }),
      { main: "60.0%", lines: ["30 笔 · 14 个市场", "区间 41.0%–76.0%"] },
    ],
  ])("%s", (_label, reading, want) => {
    expect(hitText(reading, 30, "笔")).toEqual(want);
  });

  it("合单口径的单位是张", () => {
    expect(hitText(h({ pending: 25 }), 30, "张").lines).toEqual([
      "还在等 25 张",
    ]);
  });
});

describe("空账本和格式", () => {
  it("空账本只写「还没有数据」，不写 0", () => {
    const empty = buildOrderReplayReport({
      fills: [],
      skipped: 0,
      nowSec: NOW,
    });
    expect(isEmptyReplay(empty)).toBe(true);
    expect(isEmptyReplay(report)).toBe(false);
    expect(emptyText(empty)).toBe(
      "还没有数据：近 30 天的账本里没有大额行。告警引擎记下大额成交之后，这里才有读数。",
    );
    expect(emptyText(empty)).not.toMatch(/\d+ (笔|张)|0\.0%/);
  });

  it("比例和时间", () => {
    expect(pct(0.9582)).toBe("95.8%");
    expect(pct(null)).toBeNull();
    expect(pct(Number.NaN)).toBeNull();
    expect(utcStamp(1796260759)).toBe("12-03 01:19");
    expect([tookText(21), tookText(999), tookText(1_520)]).toEqual([
      "21 毫秒",
      "999 毫秒",
      "1.5 秒",
    ]);
  });
});
