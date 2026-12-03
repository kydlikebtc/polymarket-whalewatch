import { describe, expect, it } from "vitest";
import {
  DEFAULT_ORDER_ENGINE,
  ORDER_ENGINE_LIMITS,
} from "../../lib/orders/config";
import {
  lagReading,
  type OrderEngineStatus,
  type ShadowDay,
  type ShadowGate,
} from "../../lib/orders/shadow";
import {
  agoText,
  dayCoverageLines,
  dayLabel,
  engineHeadline,
  formFromConfig,
  gateBasis,
  gateReading,
  lagIsSlow,
  lagOverText,
  lagText,
  lastRoundText,
  parseEngineForm,
  utcMinute,
} from "./orderEngineView";

// 「管线」页签合单引擎卡片的展示逻辑。

const NOW = Date.parse("2026-12-10T08:00:00Z") / 1000;

const day = (d: string, over: Partial<ShadowDay> = {}): ShadowDay => ({
  day: d,
  full: true,
  inPeriod: true,
  orders: 0,
  opens: 0,
  smallOnly: 0,
  ledgerRows: 0,
  ledgerUsd: 0,
  coveredUsd: 0,
  coverage: null,
  lag: lagReading([]),
  ...over,
});

const gate = (over: Partial<ShadowGate> = {}): ShadowGate => ({
  window: "full",
  days: [
    "2026-12-03",
    "2026-12-04",
    "2026-12-05",
    "2026-12-06",
    "2026-12-07",
    "2026-12-08",
    "2026-12-09",
  ],
  fullDays: 7,
  ledgerUsd: 929_592,
  coveredUsd: 890_765,
  coverage: 0.9582,
  verdict: "pass",
  ...over,
});

const status = (over: Partial<OrderEngineStatus> = {}): OrderEngineStatus => ({
  nowSec: NOW,
  config: DEFAULT_ORDER_ENGINE,
  since: Date.parse("2026-12-03T06:20:00Z") / 1000,
  pushSince: null,
  lastBeat: NOW - 3,
  live: { openOrders: 2, activeChains: 23 },
  days: [
    day("2026-12-09"),
    day("2026-12-10", { full: false, orders: 26, opens: 23, smallOnly: 1 }),
  ],
  lag24h: lagReading([6, 6, 8]),
  gate: gate(),
  rules: {
    gateDays: 7,
    coverageMin: 0.9,
    lagWarnSec: 15,
    followMinGapSec: 60,
    smallOnlyPush: false,
  },
  declarations: [],
  ...over,
});

describe("设置表单", () => {
  it("从配置填表；保存前按范围校验，错了给一句能照着改的话", () => {
    const form = formFromConfig(DEFAULT_ORDER_ENGINE);
    expect(form).toEqual({
      enabled: true,
      gapSec: "120",
      maxSpanSec: "600",
      floorUsd: "2000",
    });
    expect(parseEngineForm(form, ORDER_ENGINE_LIMITS)).toEqual({
      ok: true,
      body: { enabled: true, gapSec: 120, maxSpanSec: 600, floorUsd: 2000 },
    });
    expect(
      parseEngineForm({ ...form, floorUsd: "5,000" }, ORDER_ENGINE_LIMITS),
    ).toMatchObject({
      ok: true,
      body: { floorUsd: 5000 },
    });
    expect(
      parseEngineForm({ ...form, gapSec: "9" }, ORDER_ENGINE_LIMITS),
    ).toEqual({
      ok: false,
      error: "间隔要填 10 到 600 之间的整数（秒）",
    });
    expect(
      parseEngineForm({ ...form, maxSpanSec: "" }, ORDER_ENGINE_LIMITS),
    ).toEqual({
      ok: false,
      error: "最长时长要填 60 到 3,600 之间的整数（秒）",
    });
    expect(
      parseEngineForm({ ...form, floorUsd: "2000.5" }, ORDER_ENGINE_LIMITS),
    ).toEqual({
      ok: false,
      error: "抓取下限要填 500 到 100,000 之间的整数（美元）",
    });
    expect(
      parseEngineForm(
        { ...form, gapSec: "300", maxSpanSec: "200" },
        ORDER_ENGINE_LIMITS,
      ),
    ).toEqual({
      ok: false,
      error: "最长时长不能短于间隔",
    });
  });
});

describe("状态卡", () => {
  it("标题下那句话：影子期起点、今天的合单、链和没收单的", () => {
    expect(engineHeadline(status())).toBe(
      "影子运行，从 2026-12-03 06:20 UTC 起。今天（UTC）合了 26 张（其中全小单 1 张），新开 23 条链；23 条链在跟进，2 张还没收单。",
    );
    expect(engineHeadline(status({ since: null }))).toMatch(
      /^还没跑过第一轮。/,
    );
    // 合单推送开着：不再写「影子运行」，写这一段从什么时候开着。
    const live = { ...DEFAULT_ORDER_ENGINE, push: "on" as const };
    expect(
      engineHeadline(
        status({
          config: live,
          pushSince: Date.parse("2026-12-09T02:00:00Z") / 1000,
        }),
      ),
    ).toMatch(
      /^合单推送开着，从 2026-12-09 02:00 UTC 起。今天（UTC）合了 26 张/,
    );
    expect(engineHeadline(status({ config: live }))).toMatch(/^合单推送开着。/);
    expect(
      engineHeadline(
        status({ config: { ...DEFAULT_ORDER_ENGINE, enabled: false } }),
      ),
    ).toBe(
      "合单引擎关着：抓取下限和逐笔提醒都和引擎上线前一样，合单的几张表不再写入。",
    );
  });

  it("闸门 A 第 2 条：覆盖率和分子分母、读的是哪几天", () => {
    expect(gateReading(gate())).toBe(
      "95.8%（通知写到 $890,765 / 账本 $929,592）",
    );
    // 往下取到 0.1%：没过的 89.97% 不写成 90.0%；正好 90% 照写。
    expect(gateReading(gate({ coverage: 0.89975, verdict: "fail" }))).toMatch(
      /^89\.9%/,
    );
    expect(gateReading(gate({ coverage: 0.9 }))).toMatch(/^90\.0%/);
    expect(gateReading(gate({ coverage: 1 }))).toMatch(/^100\.0%/);
    expect(gateBasis(gate(), 7)).toBe("读 12-03 到 12-09（UTC）7 个整天");
    const partial = gate({
      window: "partial",
      days: ["2026-12-09", "2026-12-10"],
      fullDays: 1,
      verdict: "insufficient",
    });
    expect(gateBasis(partial, 7)).toBe(
      "影子期还不满 7 个整天（目前 1 个），先读 12-09 到 12-10（UTC）",
    );
    expect(
      gateReading(
        gate({ window: "empty", coverage: null, ledgerUsd: 0, coveredUsd: 0 }),
      ),
    ).toBe("合单引擎没在跑，没有影子期读数");
    expect(gateBasis(gate({ window: "empty", days: [] }), 7)).toBe(
      "满 7 个整天才下结论",
    );
    expect(
      gateReading(
        gate({
          window: "partial",
          ledgerUsd: 0,
          coveredUsd: 0,
          coverage: null,
        }),
      ),
    ).toBe("影子期里还没有大额提醒，算不出覆盖率");
  });

  it("延迟：三个数和超过宽限的占比；没有成交是 null；超过一成算慢", () => {
    const l = lagReading([5, 6, 7, 8, 9, 10, 11, 12, 13, 40]);
    expect(lagText(l)).toBe("中位 9 秒 · 九成 13 秒 · 最长 40 秒");
    expect(lagOverText(l)).toBe("超过 15 秒 10.0%（1 / 10 笔）");
    expect(lagIsSlow(l)).toBe(false);
    expect(lagIsSlow(lagReading([5, 20, 30]))).toBe(true);
    expect(lagText(lagReading([]))).toBeNull();
    expect(lagOverText(lagReading([]))).toBeNull();
  });

  it("每天一行：不在影子期里的覆盖率是「—」；日期标出今天和不是整天的", () => {
    expect(
      dayCoverageLines(
        day("2026-12-09", {
          coverage: 0.5,
          coveredUsd: 10_000,
          ledgerUsd: 20_000,
        }),
      ),
    ).toEqual(["50.0%", "$10,000 / $20,000"]);
    expect(dayCoverageLines(day("2026-12-09", { inPeriod: false }))).toBeNull();
    expect(dayCoverageLines(day("2026-12-09", { coverage: null }))).toBeNull();
    expect(dayLabel(day("2026-12-10", { full: false }), "2026-12-10")).toBe(
      "12-10（今天）",
    );
    expect(dayLabel(day("2026-12-09"), "2026-12-10")).toBe("12-09");
    expect(dayLabel(day("2026-12-03", { full: false }), "2026-12-10")).toBe(
      "12-03（不是整天）",
    );
    expect(
      dayLabel(
        day("2026-12-02", { full: false, inPeriod: false }),
        "2026-12-10",
      ),
    ).toBe("12-02（影子期外）");
  });

  it("时刻和多久以前", () => {
    expect(utcMinute(NOW)).toBe("2026-12-10 08:00 UTC");
    expect(agoText(null, NOW)).toBe("从没跑过");
    expect(agoText(NOW - 3, NOW)).toBe("3 秒前");
    expect(agoText(NOW - 600, NOW)).toBe("10 分钟前");
    expect(agoText(NOW - 5_400, NOW)).toBe("1.5 小时前");
    // 「引擎上一轮」：关着时心跳照打，注明引擎不读不写；从没跑过就只写从没跑过。
    expect(lastRoundText(status())).toBe("3 秒前");
    const off = { ...DEFAULT_ORDER_ENGINE, enabled: false };
    expect(lastRoundText(status({ config: off }))).toBe(
      "3 秒前（引擎关着：只打心跳，不读不写）",
    );
    expect(lastRoundText(status({ config: off, lastBeat: null }))).toBe(
      "从没跑过",
    );
  });
});
