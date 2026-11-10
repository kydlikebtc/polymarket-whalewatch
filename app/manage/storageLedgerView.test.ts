import { describe, expect, it } from "vitest";
import type { RetentionLine, StorageRun } from "../../lib/storageLedger";
import {
  ageText,
  bytesText,
  diskLow,
  keepText,
  measuredLine,
  perDayBytes,
  shareText,
  signedBytes,
  signedRows,
  verdictView,
  windowLabel,
} from "./storageLedgerView";

const MB = 1024 * 1024;

const line = (over: Partial<RetentionLine>): RetentionLine => ({
  table: "market_oi",
  what: "每个市场每天一次的未平仓量",
  prunedBy: "未平仓量快照",
  keepDays: 35,
  archive: true,
  rows: 10,
  bytes: 4096,
  oldestSec: 0,
  ageDays: 3,
  verdict: "filling",
  projectedBytes: null,
  overdueDays: null,
  ...over,
});

const run = (over: Partial<StorageRun> = {}): StorageRun => ({
  day: "2026-11-06",
  startedAt: 1_000_000,
  finishedAt: 1_000_002,
  ms: 1430,
  tables: 95,
  failed: 0,
  firstError: null,
  pageSize: 4096,
  dbBytes: 300 * MB,
  freeBytes: 20 * MB,
  usedBytes: 280 * MB,
  fileBytes: 290 * MB,
  walBytes: 4 * MB,
  backupCount: 7,
  backupBytes: 2000 * MB,
  diskFreeBytes: 50,
  diskTotalBytes: 100,
  ...over,
});

describe("存储台账的格式", () => {
  it("字节:1024 进位,十以下留一位小数", () => {
    expect(bytesText(null)).toBe("—");
    expect(bytesText(0)).toBe("0 B");
    expect(bytesText(512)).toBe("512 B");
    expect(bytesText(1024)).toBe("1 KB");
    expect(bytesText(1536)).toBe("1.5 KB");
    expect(bytesText(12 * MB)).toBe("12 MB");
    expect(bytesText(1.2 * 1024 * MB)).toBe("1.2 GB");
  });

  it("变化带符号,零就写 0", () => {
    expect(signedBytes(0)).toBe("0");
    expect(signedBytes(2048)).toBe("+2 KB");
    expect(signedBytes(-3 * MB)).toBe("−3 MB");
    expect(signedBytes(null)).toBe("—");
    expect(signedRows(1234)).toBe("+1,234");
    expect(signedRows(-5)).toBe("−5");
    expect(signedRows(0)).toBe("0");
  });

  it("占比不到 0.1% 不写成 0", () => {
    expect(shareText(0.0005)).toBe("<0.1%");
    expect(shareText(0.123)).toBe("12.3%");
    expect(shareText(0)).toBe("0%");
    expect(shareText(null)).toBe("—");
  });

  it("窗口、保留期和年龄的说法", () => {
    expect(windowLabel(null)).toBe("近 7 天");
    const g = (days: number) => ({
      baseDay: "2026-10-30",
      days,
      usedBytes: 7 * MB,
      dbBytes: 0,
    });
    expect(windowLabel(g(7))).toBe("近 7 天");
    expect(windowLabel(g(3.04))).toBe("近 3 天");
    expect(windowLabel(g(0.9))).toBe("近 0.9 天");
    expect(perDayBytes(g(7))).toBe(MB);
    expect(keepText(1)).toBe("24 小时");
    expect(keepText(180)).toBe("180 天");
    expect(ageText(0.5)).toBe("12 小时");
    expect(ageText(3.04)).toBe("3 天");
    expect(ageText(35.46)).toBe("35.5 天");
    expect(ageText(null)).toBe("—");
  });

  it("只有超期是琥珀,说清楚清理挂在哪条循环上", () => {
    expect(verdictView(line({ verdict: "filling", ageDays: 3 }))).toEqual({
      text: "攒了 3 天，共 35 天",
      warn: false,
    });
    expect(verdictView(line({ verdict: "full" })).warn).toBe(false);
    expect(verdictView(line({ verdict: "empty" })).text).toBe("还没有数据");
    expect(verdictView(line({ verdict: "unmeasured" })).text).toBe("没量到");
    expect(
      verdictView(line({ verdict: "overdue", ageDays: 40, overdueDays: 5 })),
    ).toEqual({
      text: "超期 5 天",
      warn: true,
      note: "清理挂在「未平仓量快照」上，看它是不是停了",
    });
    // 其余状态没有那行说明。
    expect(verdictView(line({ verdict: "full" })).note).toBeUndefined();
  });

  it("卡头一行:哪天量的、多久以前、几张表、花了多久", () => {
    expect(measuredLine(run(), 1_000_000 + 2 * 3600)).toBe(
      "上次测量 2026-11-06（UTC，2 小时前），量了 95 张表，用了 1.4 秒。",
    );
    expect(measuredLine(run({ ms: 380 }), 1_000_000 + 30)).toBe(
      "上次测量 2026-11-06（UTC，1 分钟前），量了 95 张表，用了 380 毫秒。",
    );
  });

  it("磁盘剩不到两成才算紧(和引擎推运维通知是同一条线)", () => {
    expect(diskLow(run({ diskFreeBytes: 5, diskTotalBytes: 100 }))).toBe(true);
    expect(diskLow(run({ diskFreeBytes: 19, diskTotalBytes: 100 }))).toBe(true);
    expect(diskLow(run({ diskFreeBytes: 20, diskTotalBytes: 100 }))).toBe(
      false,
    );
    expect(diskLow(run())).toBe(false);
    expect(diskLow(run({ diskFreeBytes: null, diskTotalBytes: null }))).toBe(
      false,
    );
  });
});
