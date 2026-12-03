import { describe, expect, it } from "vitest";
import {
  buildGapStatsReport,
  NO_PREV_BUCKET,
  utcDay,
} from "../../lib/orders/gapStats";
import {
  betweenLines,
  c1Text,
  c3Basis,
  c3Text,
  coverageText,
  distributionRows,
  durationText,
  gapBucketLabel,
  gapEmptyText,
  gapHeadline,
  gateReasonText,
  isEmptyGaps,
  missingDaysText,
  missingPct,
  shareLines,
  qualifiedLines,
  smallOnlyLines,
  verdictLabel,
  verdictTone,
  windowText,
  withShare,
} from "./orderGapView";

// 「成交间隔」卡片的文案。报告用造出来的每日计数现算，整句逐字比较。

const DAY = 86_400;
const D3 = Date.UTC(2026, 11, 3) / 1000;
const NOW = D3 + 6 * 3_600; // 今天是 12 月 3 日
const day = (n: number) => utcDay(D3 + n * DAY);
const SEVEN = [-7, -6, -5, -4, -3, -2, -1].map(day);

type Row = {
  day: string;
  kind: string;
  bucket: string;
  n: number;
  usd: number;
};
const row = (
  d: string,
  kind: string,
  bucket: string,
  n: number,
  usd = 0,
): Row => ({ day: d, kind, bucket, n, usd });
const covered = (d: string, processed: number, missing = 0): Row[] => [
  row(d, "cover", "processed", processed),
  ...(missing > 0 ? [row(d, "cover", "missing", missing)] : []),
  row(d, "cover", "rounds", 288),
];
// 七天记全：按笔数 60 秒就过、按金额要到 90 秒；第 3 条按 90 秒是 2 / 10。
const counts: Row[] = [
  row(SEVEN[0], "gap", "1-5", 50, 100_000),
  row(SEVEN[2], "gap", "31-60", 40, 40_000),
  row(SEVEN[5], "gap", "61-90", 3, 12_000),
  row(SEVEN[6], "gap", "91-120", 1, 2_000),
  row(SEVEN[1], "gap", NO_PREV_BUCKET, 6, 46_000),
  row(SEVEN[1], "sess90", "all", 30, 400_000),
  row(SEVEN[1], "sess90", "qualified", 12, 300_000),
  row(SEVEN[1], "sess90", "anchored", 10, 260_000),
  row(SEVEN[1], "sess90", "small_only", 2, 40_000),
  row(SEVEN[1], "sess90", "alertable_fills", 11, 200_000),
  row(SEVEN[1], "sess120", "anchored", 10, 260_000),
  row(SEVEN[1], "sess120", "small_only", 9, 90_000),
  row(SEVEN[1], "sess120", "alertable_fills", 11, 200_000),
];
const full = buildGapStatsReport({
  rows: [...SEVEN.flatMap((d) => covered(d, DAY)), ...counts],
  nowSec: NOW,
});

describe("orderGapView", () => {
  it("空表：只写一句话，不画 0", () => {
    const r = buildGapStatsReport({ rows: [], nowSec: NOW });
    expect(isEmptyGaps(r)).toBe(true);
    expect(gapEmptyText(r)).toBe(
      "还没有数据：引擎的共识循环每 5 分钟攒一轮计数，部署后几分钟就有第一批读数；满 7 个记全的 UTC 日才判闸门 A。",
    );
    expect(gapEmptyText(r)).not.toMatch(/0 笔|0\.0%/);
    expect(gateReasonText(r)).toBe("还没有读数，三条都先不下结论。");
    expect(isEmptyGaps(full)).toBe(false);
  });

  it("缺口占比：不到 0.05% 写「不到 0.1%」，其余照常", () => {
    expect(missingPct(300 / (7 * DAY))).toBe("不到 0.1%");
    expect(missingPct(0.0006)).toBe("0.1%");
    expect(missingPct(0)).toBe("0.0%");
    expect(missingPct(null)).toBe("—");
  });

  it("时长：秒、分钟、小时", () => {
    expect(durationText(45)).toBe("45 秒");
    expect(durationText(300)).toBe("5 分钟");
    expect(durationText(5_400)).toBe("1.5 小时");
    expect(durationText(7 * DAY)).toBe("168.0 小时");
  });

  it("七天记全：读哪几天、覆盖那一行、判定", () => {
    expect(windowText(full)).toBe("读 11-26 到 12-02（UTC）7 个记全了的整天");
    expect(coverageText(full)).toBe(
      "处理了 168.0 小时的成交，没有缺口；共 2,016 轮。",
    );
    expect(missingDaysText(full)).toBeNull();
    expect(gateReasonText(full)).toBeNull();
    expect(c1Text(full)).toBe("按笔数 60 秒，按金额 90 秒，取 90 秒");
    expect(c3Text(full)).toBe(
      "按 90 秒：全小单 2 张，含过门槛单笔 10 张 = 20.0%",
    );
    expect(c3Basis(full)).toBe("间隔取第 1 条的结果");
    expect(gapHeadline(full)).toBe(
      "100 笔能进合单的成交，$200,000，其中 11 笔单独过提醒门槛。间隔不超过 120 秒的占 94.0%（按金额 77.0%）。闸门 A 第 1 条：过，间隔取 90 秒。",
    );
    expect(
      [full.gateA.c1.verdict, full.gateA.c2.verdict, full.gateA.c3.verdict].map(
        (v) => [verdictLabel(v), verdictTone(v)],
      ),
    ).toEqual([
      ["过", "up"],
      ["还没有读数", "muted"],
      ["过", "up"],
    ]);
    expect(verdictLabel("fail")).toBe("不过");
    expect(verdictTone("fail")).toBe("down");
    expect(verdictLabel("insufficient")).toBe("数据不足");
    expect(verdictTone("insufficient")).toBe("muted");
  });

  it("验收 3：有缺口的一天写出来，缺口占比写在覆盖那一行", () => {
    const r = buildGapStatsReport({
      rows: [
        ...SEVEN.slice(1).flatMap((d) => covered(d, DAY)),
        ...covered(SEVEN[0], DAY - 300, 300),
        row(SEVEN[0], "cover", "truncated_rounds", 1),
        ...counts,
      ],
      nowSec: NOW,
    });
    expect(coverageText(r)).toBe(
      "处理了 167.9 小时的成交，缺口 5 分钟（占不到 0.1%）；共 2,016 轮，其中 1 轮窗口被截断。",
    );
    expect(missingDaysText(r)).toBe(
      "有缺口的日子：11-26 缺 5 分钟。缺口是窗口没盖住、或者往前看不够的那段时间，不当成 0；占比超过一成时闸门 A 不下结论。",
    );
    expect(r.gateA.sufficient).toBe(true);
  });

  it("缺口超过一成、不满 7 天：写明为什么不下结论", () => {
    const gappy = buildGapStatsReport({
      rows: [
        ...SEVEN.slice(1).flatMap((d) => covered(d, DAY)),
        ...covered(SEVEN[0], 0, DAY),
        ...counts,
      ],
      nowSec: NOW,
    });
    expect(gateReasonText(gappy)).toBe(
      "缺口占（处理加缺口）时长的 14.3%，超过 10%，第 1、3 条先写「数据不足」。",
    );
    expect(c3Basis(gappy)).toBe("第 1 条没有结论，间隔按默认的 120 秒");
    expect(c3Text(gappy)).toBe(
      "按 120 秒：全小单 9 张，含过门槛单笔 10 张 = 90.0%",
    );
    const partial = buildGapStatsReport({
      rows: [
        ...covered(SEVEN[5], 3_600),
        ...covered(SEVEN[6], DAY),
        ...covered(day(0), 3_600),
      ],
      nowSec: NOW,
    });
    expect(windowText(partial)).toBe(
      "还不满 7 个记全了的整天（目前 1 个），先读已有的 12-01 到 12-03（UTC，今天还没记完）",
    );
    expect(gateReasonText(partial)).toBe(
      "还不满 7 个记全了的整天（目前 1 个），第 1、3 条先写「数据不足」；下面的读数只是参考。",
    );
    // 有覆盖行、还没有成交：第 1 条写「还没有成交」，第 3 条算不出比例。
    expect(c1Text(partial)).toBe("还没有成交");
    expect(c3Text(partial)).toBe(
      "按 120 秒：全小单 0 张，含过门槛单笔 0 张，算不出比例",
    );
    expect(gapHeadline(partial)).toBe("0 笔能进合单的成交，$0。");
  });

  it("第 1 条只有一样找得到 g：写出另一样四个都不满足，不取值", () => {
    const r = buildGapStatsReport({
      rows: [
        ...SEVEN.flatMap((d) => covered(d, DAY)),
        // 按笔数每档的 g 到 2g 都只有 2% 到 4%；按金额每档都在两成以上。
        row(SEVEN[0], "gap", "1-5", 90, 10_000),
        row(SEVEN[0], "gap", "61-90", 2, 40_000),
        row(SEVEN[0], "gap", "121-180", 2, 40_000),
        row(SEVEN[0], "gap", "181-240", 2, 40_000),
        row(SEVEN[0], "gap", "301-360", 2, 40_000),
        row(SEVEN[0], "gap", "361-600", 2, 10_000),
      ],
      nowSec: NOW,
    });
    expect(c1Text(r)).toBe("按笔数 60 秒，按金额 四个都不满足");
    expect(gapHeadline(r)).toContain(
      "闸门 A 第 1 条：不过，四个候选间隔都不满足。",
    );
  });

  it("候选间隔表：占比两行，g 到 2g 标出不到 5% 的那一样", () => {
    const c60 = full.candidates[0];
    expect(shareLines(c60.within)).toEqual(["笔数 90.0%", "金额 70.0%"]);
    expect(betweenLines(c60, full)).toEqual({
      lines: ["笔数 4.0%", "金额 7.0%"],
      under: [true, false],
    });
    const c90 = full.candidates[1];
    expect(qualifiedLines(c90)).toEqual(["12 张", "$300,000"]);
    expect(smallOnlyLines(c90)).toEqual([
      "2 张",
      "全小单 / 含过门槛单笔 = 20.0%",
    ]);
    const c180 = full.candidates[3];
    expect(smallOnlyLines(c180)).toEqual([
      "0 张",
      "含过门槛单笔 0 张，算不出比例",
    ]);
    expect(withShare("4,136", 0.21)).toBe("4,136 · 21.0%");
    expect(withShare("$0", null)).toBe("$0");
    const empty = buildGapStatsReport({ rows: [], nowSec: NOW });
    expect(shareLines(empty.candidates[0].within)).toEqual([
      "笔数 —",
      "金额 —",
    ]);
    expect(betweenLines(empty.candidates[0], empty).under).toEqual([
      false,
      false,
    ]);
  });

  it("分布表：每个桶一行，累计到这一档；最后一行是没有上一笔、没有累计", () => {
    const rows = distributionRows(full);
    expect(rows).toHaveLength(16);
    expect(rows.map((r) => r.label).slice(0, 3)).toEqual([
      "同一秒",
      "1–5 秒",
      "6–15 秒",
    ]);
    expect(rows[14].label).toBe("3,601 秒以上");
    const r60 = rows.find((r) => r.key === "31-60")!;
    expect(r60).toMatchObject({
      n: 40,
      shareN: 0.4,
      cumN: 0.9,
      cumUsd: 0.7,
    });
    const last = rows[rows.length - 1];
    expect(last).toMatchObject({
      key: "none",
      label: "窗口里没有上一笔",
      n: 6,
      shareN: 0.06,
      cumN: null,
      cumUsd: null,
    });
    // 累计到最后一个桶，加上没有上一笔的，正好是全部。
    expect((rows[14].cumN ?? 0) + (last.shareN ?? 0)).toBeCloseTo(1, 10);
    expect(gapBucketLabel({ lo: 0, hi: 0 })).toBe("同一秒");
  });
});
