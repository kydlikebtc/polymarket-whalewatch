import { describe, expect, it } from "vitest";
import {
  DEFAULT_ORDER_ENGINE,
  ORDER_ENGINE_LIMITS,
} from "../../lib/orders/config";
import type {
  GateOneReading,
  GateThreeReading,
} from "../../lib/orders/gapStats";
import {
  lagReading,
  type OrderEngineStatus,
  type OrderPushStats,
  type ShadowDay,
  type ShadowGate,
} from "../../lib/orders/shadow";
import {
  agoText,
  dayCoverageLines,
  dayLabel,
  engineHeadline,
  engineHint,
  engineTitle,
  formFromConfig,
  gateBasis,
  gateReading,
  lagIsSlow,
  lagOverText,
  lagText,
  lastRoundText,
  parseEngineForm,
  pushConfirmText,
  pushFailures,
  pushIdle,
  pushStateText,
  pushStatsLines,
  smallOnlyConfirmText,
  smallOnlyStateText,
  utcMinute,
  mainBasisConfirmText,
  mainBasisStateText,
  buildAccumConfirmText,
  buildAccumStateText,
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
  push: {
    opens: { sent: 0, folded: 0, failed: 0, waiting: 0, held: 0 },
    replies: { sent: 0, superseded: 0, failed: 0, waiting: 0 },
    edited: 0,
    discord: null,
  },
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

describe("合单推送（S12）", () => {
  const LIVE = { ...DEFAULT_ORDER_ENGINE, push: "on" as const };
  const OFF = { ...DEFAULT_ORDER_ENGINE, enabled: false };
  const gate1 = (over: Partial<GateOneReading> = {}): GateOneReading => ({
    c1: { byCount: 120, byUsd: 90, gapSec: 120, verdict: "pass" },
    fills: 4_210,
    reason: "ok",
    fullDays: 7,
    days: 7,
    maxMissing: 0.1,
    ...over,
  });
  const stats = (over: Partial<OrderPushStats> = {}): OrderPushStats => ({
    opens: { sent: 21, folded: 2, failed: 0, waiting: 1, held: 0 },
    replies: { sent: 6, superseded: 1, failed: 0, waiting: 0 },
    edited: 17,
    discord: { sent: 28, cancelled: 3, failed: 0, waiting: 0 },
    ...over,
  });

  it("标题和说明跟着引擎、推送的状态走；读数没到时只写「合单引擎」", () => {
    expect(engineTitle(null)).toBe("合单引擎");
    expect(engineTitle(status())).toBe("合单引擎 · 影子运行");
    expect(engineTitle(status({ config: LIVE }))).toBe(
      "合单引擎 · 合单推送开着",
    );
    expect(engineTitle(status({ config: OFF }))).toBe("合单引擎 · 关着");
    // push 存着 on、引擎关着：推送不生效，标题写关着。
    expect(engineTitle(status({ config: { ...LIVE, enabled: false } }))).toBe(
      "合单引擎 · 关着",
    );
    expect(engineHint(null)).toMatch(/影子运行：不发任何消息，逐笔提醒照旧。/);
    expect(engineHint(status({ config: LIVE }))).toMatch(
      /合单推送开着：Telegram 和 Discord 的大额提醒由合单发，先发后改，加码、撤退、反手发成回复；逐笔提醒只入库。/,
    );
    expect(engineHint(status({ config: OFF }))).toMatch(
      /引擎关着：什么都不合，逐笔提醒照旧。/,
    );
  });

  it("「合单推送」那一格：关着、开着从什么时候起、存着 on 但引擎关着", () => {
    expect(pushStateText(status())).toBe("关着：影子运行，逐笔推送照旧");
    expect(
      pushStateText(
        status({
          config: LIVE,
          pushSince: Date.parse("2026-12-09T02:00:00Z") / 1000,
        }),
      ),
    ).toBe("开着，从 2026-12-09 02:00 UTC 起");
    expect(pushStateText(status({ config: LIVE }))).toBe("开着");
    expect(pushStateText(status({ config: { ...LIVE, enabled: false } }))).toBe(
      "开着，但引擎关着，不生效",
    );
  });

  it("打开前的确认框写明闸门 A 第 1、2 条当前的读数和判定", () => {
    expect(
      pushConfirmText({ status: status(), gate1: gate1() }, "on").split("\n"),
    ).toEqual([
      "打开合单推送？",
      "",
      "下一轮（4 秒内）起 Telegram 和 Discord 的大额提醒改由合单推送发：同一张合单先发一条、之后原地编辑，加码、撤退、反手发成回复。逐笔提醒照常写进账本，不再推送；现在的影子链全部结束。",
      "",
      "闸门 A 当前的读数：",
      "第 1 条（合并间隔）：按笔数 120 秒，按金额 90 秒，取 120 秒。判定：过",
      "第 2 条（影子期通知覆盖率不低于 90%）：95.8%（通知写到 $890,765 / 账本 $929,592），读 12-03 到 12-09（UTC）7 个整天。判定：过",
    ]);
  });

  it("没有都过也能开，确认框写明；数据不足写出原因；引擎关着写明不生效", () => {
    const text = pushConfirmText(
      {
        status: status({
          config: OFF,
          gate: gate({
            window: "partial",
            days: ["2026-12-09", "2026-12-10"],
            fullDays: 1,
            verdict: "insufficient",
          }),
        }),
        gate1: gate1({
          c1: {
            byCount: 120,
            byUsd: null,
            gapSec: null,
            verdict: "insufficient",
          },
          reason: "under-7-days",
          fullDays: 3,
        }),
      },
      "on",
    ).split("\n");
    expect(text.slice(5)).toEqual([
      "第 1 条（合并间隔）：按笔数 120 秒，按金额 四个都不满足。判定：数据不足（还不满 7 个记全了的整天，目前 3 个）",
      "第 2 条（影子期通知覆盖率不低于 90%）：95.8%（通知写到 $890,765 / 账本 $929,592），影子期还不满 7 个整天（目前 1 个），先读 12-09 到 12-10（UTC）。判定：数据不足",
      "",
      "这两条没有都过：现在打开，就是在闸门 A 有结论之前开推送。",
      "",
      "合单引擎现在关着：推送要等引擎打开才生效。",
    ]);
    const empty = pushConfirmText(
      {
        status: status(),
        gate1: gate1({
          c1: {
            byCount: null,
            byUsd: null,
            gapSec: null,
            verdict: "insufficient",
          },
          fills: 0,
          reason: "empty",
          fullDays: 0,
        }),
      },
      "on",
    );
    expect(empty).toContain(
      "第 1 条（合并间隔）：还没有成交。判定：数据不足（还没有读数）",
    );
    expect(
      pushConfirmText(
        {
          status: status(),
          gate1: gate1({
            c1: {
              byCount: 120,
              byUsd: 120,
              gapSec: 120,
              verdict: "insufficient",
            },
            reason: "too-many-gaps",
          }),
        },
        "on",
      ),
    ).toContain("判定：数据不足（缺口超过 10%）");
    // 第 1 条不过（四个都不满足）：判定写不过，不写原因。
    expect(
      pushConfirmText(
        {
          status: status(),
          gate1: gate1({
            c1: { byCount: null, byUsd: null, gapSec: null, verdict: "fail" },
          }),
        },
        "on",
      ),
    ).toContain(
      "第 1 条（合并间隔）：按笔数 四个都不满足，按金额 四个都不满足。判定：不过\n",
    );
  });

  it("关掉前的确认框：回到逐笔推送，跟进中的链结束", () => {
    expect(
      pushConfirmText(
        { status: status({ config: LIVE }), gate1: gate1() },
        "off",
      ),
    ).toBe(
      "关掉合单推送？\n\n下一轮（4 秒内）起 Telegram 和 Discord 回到逐笔推送，冷却照常从账本算；跟进中的合单链全部结束，不再发加码、撤退、反手。合单引擎接着影子运行。",
    );
  });

  it("近 24 小时的投递计数：三行；失败合计；一条都没投递过时判定画「—」", () => {
    expect(pushStatsLines(stats())).toEqual([
      "Telegram 首发：发出 21 · 进折叠 2 · 失败 0 · 在等 1",
      "Telegram 回复：发出 6 · 被盖过 1 · 失败 0 · 在等 0",
      "改过 17 条消息 · Discord 发出 28 · 不发 3 · 失败 0 · 在排队 0",
    ]);
    const failing = stats({
      opens: { sent: 3, folded: 0, failed: 1, waiting: 0, held: 2 },
      replies: { sent: 1, superseded: 0, failed: 2, waiting: 1 },
      discord: null,
    });
    expect(pushStatsLines(failing)).toEqual([
      "Telegram 首发：发出 3 · 进折叠 0 · 失败 1 · 在等 0 · 全小单压着 2",
      "Telegram 回复：发出 1 · 被盖过 0 · 失败 2 · 在等 1",
      "改过 17 条消息 · Discord 没开",
    ]);
    expect(pushFailures(failing)).toBe(3);
    expect(pushFailures(stats())).toBe(0);
    expect(
      pushFailures(
        stats({ discord: { sent: 0, cancelled: 0, failed: 4, waiting: 0 } }),
      ),
    ).toBe(4);
    expect(pushIdle(stats())).toBe(false);
    expect(pushIdle(status().push)).toBe(true);
    expect(
      pushIdle({
        ...status().push,
        discord: { sent: 0, cancelled: 1, failed: 0, waiting: 0 },
      }),
    ).toBe(false);
  });
});

describe("全小单推送（S17 验收 4）", () => {
  const LIVE = { ...DEFAULT_ORDER_ENGINE, push: "on" as const };
  const gate3 = (over: Partial<GateThreeReading> = {}): GateThreeReading => ({
    c3: {
      gapSec: 120,
      smallOnly: 312,
      anchored: 1_484,
      ratio: 312 / 1_484,
      verdict: "pass",
    },
    c1Pass: true,
    defaultGapSec: 120,
    smallOnlyMax: 0.3,
    reason: "ok",
    fullDays: 7,
    days: 7,
    maxMissing: 0.1,
    ...over,
  });

  it("默认关；「全小单推送」那一格跟着两个开关走", () => {
    expect(DEFAULT_ORDER_ENGINE.smallOnlyPush).toBe(false);
    expect(smallOnlyStateText(status())).toBe(
      "关着：全小单合单只落库，首发压着，进来锚点成交才开口",
    );
    const on = { ...LIVE, smallOnlyPush: true };
    expect(smallOnlyStateText(status({ config: on }))).toBe(
      "开着：全小单合单按合单推送发出，标题行用 🧩",
    );
    expect(smallOnlyStateText(status({ config: { ...on, push: "off" } }))).toBe(
      "开着，但合单推送关着，不生效",
    );
    expect(
      smallOnlyStateText(status({ config: { ...on, enabled: false } })),
    ).toBe("开着，但引擎关着，不生效");
  });

  it("打开前的确认框写明闸门 A 第 3 条的读数和判定", () => {
    expect(
      smallOnlyConfirmText(
        { status: status({ config: LIVE }), gate3: gate3() },
        true,
      ).split("\n"),
    ).toEqual([
      "打开全小单推送？",
      "",
      "下一轮（4 秒内）起，没有一笔单独过门槛、合计过了门槛的全小单合单也按合单推送发出：标题行是 🧩，状态行末尾写明每笔都低于门槛；中途进来一笔过门槛的成交，原地改回 💰 或 🐳。已经压着的全小单链照旧压着。全小单合单的战绩单独记，不进逐笔和合单两种口径的战绩。",
      "",
      "闸门 A 第 3 条（全小单合单不超过含过门槛单笔合单的 30%）：按 120 秒：全小单 312 张，含过门槛单笔 1,484 张 = 21.0%，间隔取第 1 条的结果。判定：过",
    ]);
  });

  it("没过、数据不足也能开，确认框写明；合单推送或引擎关着写明不生效", () => {
    const fail = smallOnlyConfirmText(
      {
        status: status({ config: LIVE }),
        gate3: gate3({
          c3: {
            gapSec: 120,
            smallOnly: 600,
            anchored: 1_000,
            ratio: 0.6,
            verdict: "fail",
          },
        }),
      },
      true,
    ).split("\n");
    expect(fail.slice(4)).toEqual([
      "闸门 A 第 3 条（全小单合单不超过含过门槛单笔合单的 30%）：按 120 秒：全小单 600 张，含过门槛单笔 1,000 张 = 60.0%，间隔取第 1 条的结果。判定：不过",
      "",
      "这一条没有过：现在打开，就是在闸门 A 第 3 条通过之前开全小单推送。",
    ]);
    const thin = smallOnlyConfirmText(
      {
        status: status(),
        gate3: gate3({
          c3: {
            gapSec: 120,
            smallOnly: 0,
            anchored: 0,
            ratio: null,
            verdict: "insufficient",
          },
          c1Pass: false,
          reason: "under-7-days",
          fullDays: 2,
        }),
      },
      true,
    ).split("\n");
    expect(thin.slice(4)).toEqual([
      "闸门 A 第 3 条（全小单合单不超过含过门槛单笔合单的 30%）：按 120 秒：全小单 0 张，含过门槛单笔 0 张，算不出比例，第 1 条没有结论，间隔按默认的 120 秒。判定：数据不足（还不满 7 个记全了的整天，目前 2 个）",
      "",
      "这一条没有过：现在打开，就是在闸门 A 第 3 条通过之前开全小单推送。",
      "",
      "合单推送现在关着：全小单推送要等合单推送打开才生效。",
    ]);
    expect(
      smallOnlyConfirmText(
        {
          status: status({ config: { ...LIVE, enabled: false } }),
          gate3: gate3(),
        },
        true,
      ),
    ).toContain("合单引擎现在关着：全小单推送要等引擎打开才生效。");
  });

  it("关掉前的确认框：新触发的首发压着，已经发出去的照常跟进", () => {
    expect(
      smallOnlyConfirmText(
        {
          status: status({ config: { ...LIVE, smallOnlyPush: true } }),
          gate3: gate3(),
        },
        false,
      ),
    ).toBe(
      "关掉全小单推送？\n\n下一轮（4 秒内）起新触发的全小单合单只落库，首发压着，链上进来锚点成交时才开口。已经发出去的全小单合单照常原地编辑和跟进；战绩照常记。",
    );
  });
});

describe("主口径（闸门 B 之后）", () => {
  const gateB = (allOk: boolean) =>
    ({
      nowSec: NOW,
      windowDays: 30,
      since: NOW - 31 * 86_400,
      days: 31,
      daysOk: true,
      markets: allOk ? 120 : 80,
      marketsOk: allOk,
      wallets: [],
      walletsOk: true,
      unexplained: [],
      allOk,
      empty: false,
      rules: { minDays: 30, minMarkets: 100, topWallets: 20 },
    }) as unknown as Parameters<typeof mainBasisConfirmText>[1];

  it("状态一格写现在用哪种口径", () => {
    expect(mainBasisStateText(status())).toContain("逐笔");
    expect(
      mainBasisStateText(
        status({ config: { ...DEFAULT_ORDER_ENGINE, mainBasis: "order" } }),
      ),
    ).toContain("合单");
  });

  it("切到合单的确认框写明闸门 B 三条；没全过时建议先别切；读不到时写明", () => {
    const pass = mainBasisConfirmText("order", gateB(true));
    expect(pass).toContain("闸门 B：三条都过");
    expect(pass).toContain("已结算市场 120/100 个：过");
    expect(pass).not.toContain("先别切");
    const fail = mainBasisConfirmText("order", gateB(false));
    expect(fail).toContain("已结算市场 80/100 个：不过");
    expect(fail).toContain("先别切");
    expect(mainBasisConfirmText("order", null)).toContain("这次没读到");
    expect(mainBasisConfirmText("fill", null)).toContain("切回逐笔");
  });
});

describe("建仓层并进拆单累计", () => {
  it("状态一格：关着、开着、引擎关着", () => {
    expect(buildAccumStateText(status())).toContain("关着");
    expect(
      buildAccumStateText(
        status({ config: { ...DEFAULT_ORDER_ENGINE, buildAccum: true } }),
      ),
    ).toContain("跨天建仓");
    expect(
      buildAccumStateText(
        status({
          config: { ...DEFAULT_ORDER_ENGINE, buildAccum: true, enabled: false },
        }),
      ),
    ).toContain("不生效");
  });

  it("打开的确认框原样引用评估的结论；没说有超额时建议先别开；读不到时写明", () => {
    const yes = buildAccumConfirmText(true, "有超额：……");
    expect(yes).toContain("拆单累计评估的结论：有超额：……");
    expect(yes).not.toContain("先别开");
    expect(buildAccumConfirmText(true, "样本不足，还下不了结论")).toContain(
      "先别开",
    );
    expect(buildAccumConfirmText(true, null)).toContain("这次没读到");
    expect(buildAccumConfirmText(false, null)).toContain("关掉");
  });
});
