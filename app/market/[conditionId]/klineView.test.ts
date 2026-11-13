import { describe, expect, it } from "vitest";
import type { KlineBar, MarketKline } from "../../../lib/marketKlineRules";
import {
  klineModel,
  klineTicks,
  maxBarsFor,
  KLINE_MIN_BARS,
} from "./klineView";

const H0 = Date.UTC(2026, 10, 13, 0, 0, 0) / 1000;

const tiers = (a: number, b: number, c: number) => [
  { in: a, out: 0, n: 1 },
  { in: 0, out: b, n: 1 },
  { in: c, out: 0, n: 1 },
];

function bar(i: number, over: Partial<KlineBar> = {}): KlineBar {
  return {
    ts: H0 + i * 3600,
    o: 0.5,
    h: 0.52,
    l: 0.49,
    c: 0.51,
    vol: 1_000,
    n: 12,
    flow: { whole: 1, read: 1, span: 1, tiers: tiers(5_000, 20_000, 60_000) },
    ...over,
  };
}

function kline(bars: KlineBar[], over: Partial<MarketKline> = {}): MarketKline {
  return {
    conditionId: "0x",
    status: "ok",
    interval: "1h",
    outcome0: "Yes",
    outcome1: "No",
    negRisk: false,
    live: true,
    asOf: bars.at(-1)!.ts + 1200,
    from: bars[0].ts,
    to: bars.at(-1)!.ts + 3600,
    step: 3600,
    running: true,
    bars,
    oi: [
      { t: H0 - 1800, v: 1 },
      { t: H0 + 1800, v: 2 },
    ],
    flowSince: H0,
    firstSeen: H0,
    ...over,
  };
}

describe("klineModel", () => {
  it("蜡烛换成美分;选的门槛决定净流入;最后一根还在走、画浅", () => {
    const k = kline([bar(0), bar(1, { o: 0.51, c: 0.55, h: 0.56 })]);
    const m = klineModel(k, 1, null);
    expect(m.candles[1]).toEqual({ o: 51, h: 56, l: 49, c: 55 });
    expect(m.net).toEqual([40_000, 40_000]);
    expect(klineModel(k, 2, null).net).toEqual([60_000, 60_000]);
    expect(klineModel(k, 0, null).net).toEqual([45_000, 45_000]);
    expect(m.slots.map((s) => [s.running, s.partial])).toEqual([
      [false, false],
      [true, true],
    ]);
    // 横轴范围外的未平仓量读数不要。
    expect(m.oi).toEqual([{ t: H0 + 1800, v: 2 }]);
    expect(m.summary).toMatchObject({
      open: 0.5,
      close: 0.55,
      vol: 2_000,
      volLower: false,
      flowIn: 120_000,
      flowOut: 40_000,
      flowLower: false,
    });
  });

  it("没快照又没大单的根是缺口;成交缺一根、大单没读全,合计是下限", () => {
    const k = kline([
      bar(0),
      bar(1, {
        o: null,
        h: null,
        l: null,
        c: null,
        vol: null,
        n: 0,
        flow: null,
      }),
      bar(2, {
        vol: null,
        flow: { whole: 0, read: 1, span: 1, tiers: tiers(1, 0, 0) },
      }),
    ]);
    const m = klineModel(k, 0, null);
    expect(m.slots.map((s) => s.missing)).toEqual([false, true, false]);
    expect(m.candles[1]).toBeNull();
    expect(m.net).toEqual([45_000, null, 1]);
    expect(m.summary).toMatchObject({ vol: 1_000, volLower: true });
    expect(m.summary.flowLower).toBe(true);
  });

  it("本站开始记大单之前的根不算下限", () => {
    const k = kline([bar(0, { flow: null }), bar(1)], { flowSince: H0 + 3600 });
    expect(klineModel(k, 0, null).summary.flowLower).toBe(false);
  });

  it("5 分钟线没有大单流向", () => {
    const k = kline([bar(0)], { interval: "5m", step: 300 });
    const m = klineModel(k, 0, null);
    expect(m.net).toBeNull();
    expect(m.summary.flowIn).toBeNull();
  });

  it("窄屏只留最近几根,还在走的那一根照样认得出", () => {
    const bars = Array.from({ length: 50 }, (_, i) => bar(i));
    const m = klineModel(kline(bars), 0, 30);
    expect(m.cropped).toBe(20);
    expect(m.slots).toHaveLength(30);
    expect(m.from).toBe(bars[20].ts);
    expect(m.slots.at(-1)!.running).toBe(true);
    expect(m.slots.filter((s) => s.running)).toHaveLength(1);
  });
});

describe("maxBarsFor / klineTicks", () => {
  it("一根至少 4 像素,至少 24 根;没量到宽度不截", () => {
    expect(maxBarsFor(null)).toBeNull();
    expect(maxBarsFor(390)).toBe(80);
    expect(maxBarsFor(120)).toBe(KLINE_MIN_BARS);
  });

  it("日线按步长挑;小时线写 0 点(不到两个 0 点就按步长)", () => {
    const k = kline(Array.from({ length: 3 }, (_, i) => bar(i)));
    expect(klineTicks(klineModel(k, 0, null), "1d")).toBeNull();
    expect(klineTicks(klineModel(k, 0, null), "1h")).toBeNull();
  });
});
