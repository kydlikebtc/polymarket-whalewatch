import { describe, expect, it } from "vitest";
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
