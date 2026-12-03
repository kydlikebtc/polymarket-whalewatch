import { describe, expect, it } from "vitest";
import {
  buildFollowReport,
  FOLLOW_MIN_SAMPLE,
  type FollowRow,
} from "../../lib/orders/followReport";
import {
  delayCost,
  followEmptyText,
  followHeadline,
  followHitLines,
  followLedgerText,
  isEmptyFollow,
  minuteNotice,
  ppText,
  pricedLines,
  retentionGroupLabel,
  retentionLines,
  signedPct,
  tierHitLines,
  tierLabel,
  tierSourceText,
  wholeBatchLines,
} from "./orderFollowView";

// 「可跟性」卡片的文案（拆单聚合 P6）。报告用 buildFollowReport 现算，不手填读数。

const NOW = 1_796_300_000;
const SINCE = Date.UTC(2026, 11, 3, 9, 5) / 1000;

const row = (
  i: number,
  marks: Partial<FollowRow["marks"]>,
  resolutionPrice: number | null,
): FollowRow => ({
  conditionId: `0x${i}`,
  price: 0.5,
  createdAt: NOW - 86_400,
  marks: {
    "1m": null,
    "5m": null,
    "10m": null,
    "15m": null,
    "1h": null,
    "24h": null,
    ...marks,
  },
  resolved: resolutionPrice != null,
  resolutionPrice,
});

/** 40 条：鲸鱼价 50¢，10 分钟后 55¢，1 小时后 70¢；一半中一半不中；外加 2 条还在等。 */
function fullReport(minute = false) {
  const rows: FollowRow[] = [];
  for (let i = 0; i < 40; i++) {
    rows.push(
      row(
        i,
        {
          "10m": 0.55,
          "1h": 0.7,
          ...(minute ? { "1m": 0.51, "5m": 0.52, "15m": 0.56 } : {}),
        },
        i % 2,
      ),
    );
  }
  rows.push(row(98, { "10m": 0.55 }, null), row(99, {}, null));
  return buildFollowReport({
    rows,
    skipped: 1,
    nowSec: NOW,
    minuteSince: SINCE,
    elapsedMs: 42,
  });
}

const tierOf = (r: ReturnType<typeof fullReport>, key: string) => {
  const t = r.tiers.find((x) => x.key === key);
  if (!t) throw new Error(key);
  return t;
};

describe("可跟性卡片的文案", () => {
  it("空账本只写一句话；账本概况写条数、已结算、市场、跳过的行和用时", () => {
    const empty = buildFollowReport({
      rows: [],
      skipped: 0,
      nowSec: NOW,
      minuteSince: SINCE,
    });
    expect(isEmptyFollow(empty)).toBe(true);
    expect(followEmptyText(empty)).toContain("近 30 天");
    const r = fullReport();
    expect(isEmptyFollow(r)).toBe(false);
    expect(followLedgerText(r)).toBe(
      "近 30 天买入的大额提醒 42 条，已结算 40 条，落在 42 个市场。另有 1 行缺字段，没算进来。这次算了 42 毫秒。",
    );
  });

  it("延迟和价格来源", () => {
    const r = fullReport();
    expect(r.tiers.map(tierLabel)).toEqual([
      "鲸鱼成交价",
      "晚 1 分钟",
      "晚 5 分钟",
      "晚 10 分钟",
      "晚 15 分钟",
      "晚 1 小时",
      "晚 24 小时",
    ]);
    expect(tierSourceText(tierOf(r, "whale"), r)).toBe("鲸鱼自己的成交价");
    expect(tierSourceText(tierOf(r, "10m"), r)).toBe("十分钟档，取最近的点");
    expect(tierSourceText(tierOf(r, "1m"), r)).toBe(
      "一分钟档，12-03 09:05 UTC 起的提醒",
    );
    expect(tierSourceText(tierOf(r, "1m"), { ...r, minuteSince: null })).toBe(
      "一分钟档，还没加列",
    );
  });

  it("有价格的提醒：条数；那一刻已经收盘、这一档不算的另起一行", () => {
    expect(pricedLines({ priced: 1_151, afterClose: 0 })).toEqual(["1,151 条"]);
    expect(pricedLines({ priced: 225, afterClose: 12 })).toEqual([
      "225 条",
      "另有 12 条已收盘",
    ]);
    expect(pricedLines({ priced: 0, afterClose: 3 })).toEqual([
      "0 条",
      "另有 3 条已收盘",
    ]);
  });

  it("百分比带符号，差写成百分点；null 不当 0", () => {
    expect(signedPct(0.0823)).toBe("+8.2%");
    expect(signedPct(-0.031)).toBe("−3.1%");
    expect(signedPct(0.0001)).toBe("0.0%");
    expect(signedPct(null)).toBeNull();
    expect(ppText(-0.019)).toBe("−1.9 个百分点");
    expect(ppText(0.004)).toBe("+0.4 个百分点");
    expect(ppText(0.0001)).toBe("持平");
    expect(ppText(null)).toBeNull();
  });

  it("命中率格子：够样本给读数和区间；不够写「样本不足」；还在等的另起一行", () => {
    const r = fullReport();
    const whale = followHitLines(tierOf(r, "whale").atTier, FOLLOW_MIN_SAMPLE);
    expect(whale.main).toBe("50.0%");
    expect(whale.lines[0]).toBe("40 条 · 40 个市场");
    expect(whale.lines[1]).toMatch(/^区间 \d+\.\d%–\d+\.\d%$/);
    expect(whale.lines[2]).toBe("还在等 2 条");
    const thin = buildFollowReport({
      rows: Array.from({ length: 5 }, (_, i) => row(i, { "1h": 0.6 }, 1)),
      skipped: 0,
      nowSec: NOW,
      minuteSince: SINCE,
    });
    const h = followHitLines(tierOf(thin, "1h").atTier, FOLLOW_MIN_SAMPLE);
    expect(h).toEqual({
      main: "样本不足",
      lines: ["分出输赢的 5 条 · 5 个市场"],
    });
    const none = followHitLines(tierOf(thin, "24h").atTier, FOLLOW_MIN_SAMPLE);
    expect(none).toEqual({ main: "还没有结算的", lines: [] });
  });

  it("一档一条价格都没有：写「还没有价格」", () => {
    const r = fullReport();
    expect(tierHitLines(tierOf(r, "1m"), FOLLOW_MIN_SAMPLE)).toEqual({
      main: "还没有价格",
      lines: [],
    });
    expect(tierHitLines(tierOf(r, "10m"), FOLLOW_MIN_SAMPLE).main).toBe(
      "50.0%",
    );
  });

  it("同一批按鲸鱼价、晚跟的代价", () => {
    const r = fullReport();
    const t10 = tierOf(r, "10m");
    // 同一批 40 条按 50¢：20 中各 +1、20 不中各 −1 → 0；按 55¢：20 × (1/0.55 − 1) − 20 → −9.1%
    expect(wholeBatchLines(t10)).toEqual(["回报 0.0%", "命中 50.0%"]);
    expect(delayCost(t10)).toBeCloseTo((20 * (1 / 0.55 - 1) - 20) / 40, 10);
    expect(ppText(delayCost(t10))).toBe("−9.1 个百分点");
    expect(wholeBatchLines(tierOf(r, "whale"))).toBeNull();
    expect(delayCost(tierOf(r, "whale"))).toBeNull();
    expect(wholeBatchLines(tierOf(r, "24h"))).toBeNull(); // 这一档一行都没有
  });

  it("保留率分组的格子：占比、条数、命中和回报；样本不足照写；没有行是 null", () => {
    const r = fullReport();
    const g = tierOf(r, "1h").retention ?? [];
    // 70¢：保留率 (0.3/0.7)/(0.5/0.5) = 43%，全部在「低于 50%」
    expect(retentionGroupLabel("lt50")).toBe("低于 50%（已跑远）");
    expect(retentionLines(g[3], FOLLOW_MIN_SAMPLE)).toEqual([
      "100.0%",
      "40 条",
      "命中 50.0% · 回报 −28.6%",
    ]);
    expect(retentionLines(g[0], FOLLOW_MIN_SAMPLE)).toEqual(["0.0%", "0 条"]);
    const t10 = tierOf(r, "10m").retention ?? [];
    // 55¢：保留率 82%，41 条（含 1 条还在等）
    expect(retentionLines(t10[1], FOLLOW_MIN_SAMPLE)?.slice(0, 2)).toEqual([
      "100.0%",
      "41 条",
    ]);
    expect(
      retentionLines(tierOf(r, "24h").retention?.[0] as never, 30),
    ).toBeNull();
    const thin = buildFollowReport({
      rows: Array.from({ length: 5 }, (_, i) => row(i, { "1h": 0.6 }, 1)),
      skipped: 0,
      nowSec: NOW,
      minuteSince: SINCE,
    });
    expect(
      retentionLines(tierOf(thin, "1h").retention?.[2] as never, 30), // 60¢：保留率 67%
    ).toEqual(["100.0%", "5 条", "样本不足（分出输赢 5）"]);
  });

  it("标题那句话：按鲸鱼价的回报，各档比同一批少多少；样本不够时直说", () => {
    const r = fullReport(true);
    // 只说到 15 分钟；1 小时那一档（−28.6 个百分点）留在表里当参考
    expect(followHeadline(r)).toBe(
      "按鲸鱼成交价买入，每 1 美元平均回报 0.0%（命中 50.0%）。晚跟比同一批按鲸鱼价买入：" +
        "1 分钟 −2.0 个百分点，5 分钟 −3.8 个百分点，10 分钟 −9.1 个百分点，15 分钟 −10.7 个百分点。",
    );
    expect(ppText(delayCost(tierOf(r, "1h")))).toBe("−28.6 个百分点");
    const thin = buildFollowReport({
      rows: [row(1, {}, 1)],
      skipped: 0,
      nowSec: NOW,
      minuteSince: SINCE,
    });
    expect(followHeadline(thin)).toBe(
      "已结算、分出输赢的提醒还不到 30 条，先不给命中率和回报。",
    );
  });

  it("一分钟三档还没有价格时给提示条；有了就不给", () => {
    expect(minuteNotice(fullReport())).toBe(
      "1、5、15 分钟三档从 12-03 09:05 UTC 起入库的提醒才有（成交 20 分钟之后的下一轮回填才取），现在还没有取到价格；要等这些提醒结算才有命中率和回报。",
    );
    expect(minuteNotice({ ...fullReport(), minuteSince: null })).toBe(
      "1、5、15 分钟三档还没有加列的记录，这三档都是空的。",
    );
    expect(minuteNotice(fullReport(true))).toBeNull();
  });
});
