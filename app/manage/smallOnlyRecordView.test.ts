import { describe, expect, it } from "vitest";
import {
  buildSmallOnlyRecord,
  type SmallOnlyRow,
} from "../../lib/orders/smallOnlyRecord";
import {
  isEmptySmallOnly,
  smallOnlyEmptyText,
  smallOnlyExcessCount,
  smallOnlyExcessLines,
  smallOnlyExpectedLines,
  smallOnlyGroupHint,
  smallOnlyGroupLabel,
  smallOnlyHitLines,
  smallOnlyLedgerText,
  smallOnlyNote,
  smallOnlyOrdersLines,
  smallOnlySettledLines,
} from "./smallOnlyRecordView";

// 全小单战绩卡片的展示（拆单聚合 S17 验收 3）：样本数和命中率，样本不足时写「样本不足」。

const T = Date.UTC(2026, 11, 3, 6) / 1000;

const row = (n: number, over: Partial<SmallOnlyRow> = {}): SmallOnlyRow => ({
  orderId: n,
  conditionId: `0xc${n % 12}`,
  outcomeIndex: 0,
  side: "BUY",
  vwap: 0.5,
  usd: 12_000,
  closedAt: T + n * 3_600,
  pushed: false,
  resolved: true,
  resolutionPrice: 1,
  won: true,
  checkedAt: T + 90_000,
  ...over,
});

describe("全小单战绩卡片", () => {
  it("一张都没有：只写一句话", () => {
    const r = buildSmallOnlyRecord({ rows: [], nowSec: T });
    expect(isEmptySmallOnly(r)).toBe(true);
    expect(smallOnlyEmptyText()).toContain("order_outcomes 里还没有全小单合单");
  });

  it("样本不足：命中率写「样本不足」，下面是分出输赢的张数和市场数；市场预期和超额是「—」", () => {
    const rows = [
      ...Array.from({ length: 12 }, (_, i) =>
        row(i + 1, { won: i < 8, resolutionPrice: i < 8 ? 1 : 0 }),
      ),
      row(13, { resolved: false, resolutionPrice: null, won: null }),
      row(14, {
        resolved: false,
        resolutionPrice: null,
        won: null,
        checkedAt: null,
      }),
    ];
    const r = buildSmallOnlyRecord({ rows, nowSec: T, elapsedMs: 3 });
    const [all, pushed] = r.groups;
    expect(isEmptySmallOnly(r)).toBe(false);
    expect(smallOnlyGroupLabel(all)).toBe("全部");
    expect(smallOnlyGroupHint(all)).toBe("推没推都算");
    expect(smallOnlyOrdersLines(all)).toEqual(["14 张", "12 个市场"]);
    expect(smallOnlySettledLines(all)).toEqual([
      "12 张",
      "还在等 2 张",
      "其中没查过 1 张",
    ]);
    expect(smallOnlyHitLines(all, r.rules.minSample)).toEqual({
      main: "样本不足",
      lines: ["分出输赢的 12 张", "12 个市场"],
    });
    expect(smallOnlyExpectedLines(all)).toBeNull();
    expect(smallOnlyExcessLines(all)).toBeNull();
    // 推送了的一组一张都没有。
    expect(smallOnlyGroupLabel(pushed)).toBe("推送了的");
    expect(smallOnlyHitLines(pushed, r.rules.minSample)).toEqual({
      main: "还没推送过",
      lines: [],
    });
    expect(smallOnlyLedgerText(r)).toBe(
      "全小单合单 14 张（12-03 07:00 到 12-03 20:00 UTC 收单，1 天），其中推送了 0 张；已结算 12 张，落在 12 个市场。还有 1 张没查过结算，结果回填循环每 10 分钟补一轮。这次算了 3 毫秒。",
    );
  });

  it("样本够：命中率、区间，市场预期和超额", () => {
    const rows = Array.from({ length: 40 }, (_, i) =>
      row(i + 1, {
        pushed: i < 10,
        won: i < 30,
        resolutionPrice: i < 30 ? 1 : 0,
      }),
    );
    const r = buildSmallOnlyRecord({ rows, nowSec: T });
    const all = r.groups[0];
    const hit = smallOnlyHitLines(all, r.rules.minSample);
    expect(hit.main).toBe("75.0%");
    expect(hit.lines[0]).toBe("40 张 · 12 个市场");
    expect(hit.lines[1]).toMatch(/^区间 \d+\.\d%–\d+\.\d%$/);
    expect(smallOnlyExpectedLines(all)).toEqual(["50.0%", "预期中 20.0 张"]);
    const excess = smallOnlyExcessLines(all)!;
    expect(excess[0]).toBe("+25.0 个百分点");
    expect(excess[1]).toBe("多中 10.0 张");
    expect(excess[3]).toMatch(/运气范围/);
    // 推送了的 10 张：样本不足。
    expect(smallOnlyHitLines(r.groups[1], r.rules.minSample).main).toBe(
      "样本不足",
    );
    expect(smallOnlyNote(r)).toContain("不到 30 张写「样本不足」");
  });

  it("多中、少中、持平", () => {
    expect(smallOnlyExcessCount(3.84)).toBe("多中 3.8 张");
    expect(smallOnlyExcessCount(-1.2)).toBe("少中 1.2 张");
    expect(smallOnlyExcessCount(0.02)).toBe("和预期持平");
  });
});
