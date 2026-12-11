import { describe, expect, it } from "vitest";
import type { MmInventoryRun, MmLeadReport } from "../../lib/mmInventory";
import { leadCells, leadHeadline, recordedNote } from "./mmLeadView";
import { mmLine } from "./seriesView";

const base: MmLeadReport = {
  since: 0,
  days: 30,
  recorded: { rows: 0, markets: 0, firstAt: null },
  readings: 0,
  markets: 0,
  same: 0,
  against: 0,
  flat: 0,
  hitRate: null,
  interval: null,
  avgTowardCents: null,
  enough: false,
  minMarkets: 30,
  minUsd: 5_000,
};

describe("mmLeadView", () => {
  it("卡顶结论:空表、没有够线的、都没动、样本不足、领先、反向、看不出", () => {
    expect(leadHeadline(base)).toContain("还没有读数");
    expect(
      leadHeadline({
        ...base,
        recorded: { rows: 50, markets: 50, firstAt: 1 },
      }),
    ).toBe(
      "最近 30 天还没有能回看的读数（要做市商净多至少 $5,000、24 小时后那一小时也读过）。",
    );
    expect(leadHeadline({ ...base, readings: 4, flat: 4 })).toBe(
      "最近 30 天 4 个读数，24 小时后价格都没动（±0.5¢ 以内）。",
    );
    const some = {
      ...base,
      readings: 20,
      markets: 12,
      same: 6,
      against: 12,
      flat: 2,
      hitRate: 1 / 3,
      interval: { lo: 0.15, hi: 0.58 },
    };
    expect(leadHeadline(some)).toBe(
      "最近 30 天，分出方向的读数里价格往做市商多的那边走的占 33%（95% 区间 15%–58%，按市场聚簇）。（只有 12 个市场，不到 30 个，样本不足，先别下结论）",
    );
    expect(
      leadHeadline({ ...some, enough: true, interval: { lo: 0.25, hi: 0.42 } }),
    ).toContain("做市商是被动接了盘、被吃了");
    expect(
      leadHeadline({ ...some, enough: true, interval: { lo: 0.55, hi: 0.7 } }),
    ).toContain("库存偏斜领先价格");
    expect(leadHeadline({ ...some, enough: true })).toContain("区间跨过 50%");
  });

  it("表格格子和记录那一句", () => {
    expect(
      leadCells({ ...base, readings: 3, avgTowardCents: -0.9333 }),
    ).toMatchObject({
      readings: "3",
      avg: "−0.93¢",
    });
    expect(leadCells(base).avg).toBe("—");
    expect(recordedNote(base)).toBe("mm_inventory 还是空的。");
    expect(
      recordedNote({
        ...base,
        recorded: { rows: 1_250, markets: 61, firstAt: 1_799_996_400 },
      }),
    ).toBe(
      "mm_inventory 里 1,250 行、61 个市场，最早一小时 01-15 07:00 UTC（存 90 天）。",
    );
  });

  it("行情快照卡上那条循环的一行", () => {
    expect(mmLine(null, 0)).toContain("还没跑过");
    const run: MmInventoryRun = {
      startedAt: 1_800_000_000,
      ms: 4_200,
      hour: 1_799_998_800,
      scope: 48,
      due: 48,
      asked: 25,
      stored: 24,
      failed: 1,
      withMm: 17,
      aborted: false,
      pruned: 0,
      error: "holders 429",
      lastOkAt: 1_800_000_000,
    };
    const line = mmLine(run, 1_800_000_060);
    expect(line).toContain(
      "这一小时还有 48 个没读，这一轮问了 25 个，存下 24 个（有已识别做市商的 17 个）",
    );
    expect(line).toContain("失败 1 次（holders 429）");
    expect(mmLine({ ...run, due: 0 }, 1_800_000_060)).toContain(
      "这一小时 48 个市场都读过了",
    );
  });
});
