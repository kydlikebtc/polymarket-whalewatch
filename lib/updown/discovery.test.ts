import { afterEach, describe, expect, it, vi } from "vitest";
import {
  discoverMarkets,
  parseEventPayload,
  type DiscoveryTarget,
} from "./discovery";

// 2026-10-13 实测 gamma /events?slug=btc-updown-5m-1791878400 的形状(裁剪)。
const FIXTURE = [
  {
    id: "1175999",
    slug: "btc-updown-5m-1791878400",
    startDate: "2026-10-12T08:08:33.960147Z",
    markets: [
      {
        conditionId: "0x386ebd8a",
        slug: "btc-updown-5m-1791878400",
        outcomes: '["Up","Down"]',
        clobTokenIds: '["81240912","26183463"]',
        eventStartTime: "2026-10-13T08:00:00Z",
        endDate: "2026-10-13T08:05:00Z",
        feesEnabled: true,
        feeSchedule: { exponent: 1, rate: 0.07, takerOnly: true, rebateRate: 0.2 },
      },
    ],
  },
];
const TARGET: DiscoveryTarget = { coin: "btc", duration: "5m", windowStart: 1791878400 };

describe("parseEventPayload", () => {
  it("解析两边 token、窗口、费率(Up 在前、Down 在后)", () => {
    expect(parseEventPayload(FIXTURE, TARGET)).toEqual({
      conditionId: "0x386ebd8a",
      slug: "btc-updown-5m-1791878400",
      coin: "btc",
      duration: "5m",
      windowStart: 1791878400,
      windowEnd: 1791878700,
      upToken: "81240912",
      downToken: "26183463",
      feesEnabled: true,
      feeSchedule: { exponent: 1, rate: 0.07, takerOnly: true, rebateRate: 0.2 },
    });
  });

  it("窗口与推算不符 → null(eventStartTime 是建市后才确定的字段,必须核对)", () => {
    const bad = structuredClone(FIXTURE);
    bad[0].markets[0].eventStartTime = "2026-10-13T08:05:00Z";
    expect(parseEventPayload(bad, TARGET)).toBeNull();
  });

  it("outcomes 顺序不是 Up/Down → null;空数组 → null", () => {
    const swapped = structuredClone(FIXTURE);
    swapped[0].markets[0].outcomes = '["Down","Up"]';
    expect(parseEventPayload(swapped, TARGET)).toBeNull();
    expect(parseEventPayload([], TARGET)).toBeNull();
  });

  it("feeSchedule 缺失 → feeSchedule null、feesEnabled 照抄", () => {
    const noFee = structuredClone(FIXTURE);
    delete (noFee[0].markets[0] as { feeSchedule?: unknown }).feeSchedule;
    expect(parseEventPayload(noFee, TARGET)?.feeSchedule).toBeNull();
  });
});

describe("discoverMarkets", () => {
  it("逐个 slug 抓取:找到的进 found,空响应与抛错都进 missing(不互相拖累)", async () => {
    const calls: string[] = [];
    const fetcher = async (slug: string) => {
      calls.push(slug);
      if (slug.startsWith("btc-")) return FIXTURE;
      if (slug.startsWith("eth-")) return [];
      throw new Error("boom");
    };
    const r = await discoverMarkets(
      [
        TARGET,
        { coin: "eth", duration: "5m", windowStart: 1791878400 },
        { coin: "sol", duration: "5m", windowStart: 1791878400 },
      ],
      fetcher,
    );
    expect(calls).toEqual([
      "btc-updown-5m-1791878400",
      "eth-updown-5m-1791878400",
      "sol-updown-5m-1791878400",
    ]);
    expect(r.found.map((m) => m.coin)).toEqual(["btc"]);
    expect(r.missing).toEqual(["eth-updown-5m-1791878400", "sol-updown-5m-1791878400"]);
  });
});

describe("discoverMarkets 校验拒绝诊断", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // 去重表是模块级状态:btc 在本文件别处只走成功路径,xrp / doge 别处没用过 —— 用例之间互不干扰。
  it("gamma 有回应但核对不过 → 恰好一行 warn,带 slug 与 gamma 实际字段", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const swapped = structuredClone(FIXTURE);
    swapped[0].markets[0].outcomes = '["Down","Up"]';
    const r = await discoverMarkets([TARGET], async () => swapped);
    expect(r.missing).toEqual(["btc-updown-5m-1791878400"]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toBe(
      [
        "[updown] discovery rejected slug=btc-updown-5m-1791878400",
        "eventSlug=btc-updown-5m-1791878400",
        "marketSlug=btc-updown-5m-1791878400",
        "eventStartTime=2026-10-13T08:00:00Z",
        "endDate=2026-10-13T08:05:00Z",
        'outcomes=["Down","Up"]',
        "tokens=2",
      ].join(" "),
    );
  });

  it("同一 slug 第二次被拒 → 不追加 warn(按 slug 去重);缺失字段打 ?", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const target: DiscoveryTarget = {
      coin: "xrp",
      duration: "5m",
      windowStart: 1791878400,
    };
    // gamma 答了一个没有 markets 的事件:非空数组 → 算校验拒绝,不是「尚未上架」。
    const fetcher = async () => [{ id: "1175999" }];
    await discoverMarkets([target], fetcher);
    await discoverMarkets([target], fetcher);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toBe(
      [
        "[updown] discovery rejected slug=xrp-updown-5m-1791878400",
        "eventSlug=?",
        "marketSlug=?",
        "eventStartTime=?",
        "endDate=?",
        "outcomes=?",
        "tokens=?",
      ].join(" "),
    );
  });

  it("空数组(尚未上架)→ 不打 warn", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await discoverMarkets(
      [{ coin: "doge", duration: "5m", windowStart: 1791878400 }],
      async () => [],
    );
    expect(r.missing).toEqual(["doge-updown-5m-1791878400"]);
    expect(warn).not.toHaveBeenCalled();
  });
});
