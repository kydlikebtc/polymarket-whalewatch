import { describe, expect, it } from "vitest";
import type { KlineBar, MarketKline } from "../../../lib/marketKlineRules";
import type { ReplayMarker } from "../../../lib/marketReplay";
import { OVERLAY_RULES } from "../../../lib/replayOverlay";
import {
  DAILY_GAP_SEC,
  enterLeft,
  gapLine,
  klineModel,
  klineTicks,
  maxBarsFor,
  readingBefore,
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
    marks: [],
    marksCapped: false,
    uma: [],
    overlay: null,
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

describe("叠层和标记", () => {
  const DAY = 86_400;
  const D0 = Date.UTC(2026, 10, 10, 0, 0, 0) / 1000;
  const mark = (ts: number, type = "large"): ReplayMarker => ({
    ts,
    type,
    side: "BUY",
    price: 0.5,
    usd: 1,
    outcome: "Yes",
    mappedFromOtherSide: false,
  });
  const overlay = (
    over: Partial<NonNullable<MarketKline["overlay"]>> = {},
  ): NonNullable<MarketKline["overlay"]> => ({
    rules: OVERLAY_RULES,
    tilt: [],
    tiltUnsupported: null,
    holdings: [],
    oi: [],
    oiNegRisk: null,
    ...over,
  });

  it("gapLine:值是 null、隔得太久的地方断开", () => {
    const rows = [
      { ts: 0, v: 1 },
      { ts: 10, v: null },
      { ts: 20, v: 2 },
      { ts: 25, v: 3 },
      { ts: 100, v: 4 },
    ];
    expect(gapLine(rows, (r) => r.v, 30)).toEqual([
      { t: 0, v: 1 },
      null,
      { t: 20, v: 2 },
      { t: 25, v: 3 },
      null,
      { t: 100, v: 4 },
    ]);
  });

  it("readingBefore:到这一根结束为止最近的一读,太旧不算", () => {
    const pts = [{ t: 0, v: 1 }, null, { t: 50, v: 2 }];
    expect(readingBefore(pts, 50, 100)).toEqual({ t: 0, v: 1 });
    expect(readingBefore(pts, 51, 100)).toEqual({ t: 50, v: 2 });
    expect(readingBefore(pts, 200, 100)).toBeNull();
    expect(readingBefore(pts, 0, 100)).toBeNull();
  });

  it("enterLeft:窗口前那一读挪到左边界;断开的、太旧的不挪", () => {
    expect(
      enterLeft(
        [
          { t: 0, v: 1 },
          { t: 50, v: 2 },
          { t: 150, v: 3 },
        ],
        100,
        80,
      ),
    ).toEqual([
      { t: 0, v: 1 },
      { t: 100, v: 2 },
      { t: 150, v: 3 },
    ]);
    expect(
      enterLeft([{ t: 50, v: 2 }, null, { t: 150, v: 3 }], 100, 80),
    ).toEqual([{ t: 50, v: 2 }, null, { t: 150, v: 3 }]);
    expect(
      enterLeft(
        [
          { t: 0, v: 2 },
          { t: 150, v: 3 },
        ],
        100,
        80,
      ),
    ).toEqual([
      { t: 0, v: 2 },
      { t: 150, v: 3 },
    ]);
  });

  it("告警和 UMA 只留横轴范围里的", () => {
    const bars = [bar(0), bar(1)];
    const k = kline(bars, {
      marks: [mark(H0 - 10), mark(H0 + 100), mark(H0 + 7200)],
      uma: [
        { ts: H0 + 3700, phase: "proposed", verdict: 0 },
        { ts: H0 + 7200, phase: "resolved", verdict: 0 },
      ],
    });
    const m = klineModel(k, 0, null);
    expect(m.marks.map((x) => x.ts)).toEqual([H0 + 100]);
    expect(m.uma.map((x) => x.ts)).toEqual([H0 + 3700]);
  });

  it("分歧轨迹换成百分比、按断线间隔断开;这段时间一点都没有就不画", () => {
    const bars = [bar(0), bar(1)];
    const tilt = [
      { ts: H0 + 300, share: 0.3, lead: "No", minorNetUsd: 6000 },
      { ts: H0 + 600, share: 0.35, lead: "No", minorNetUsd: 6000 },
      { ts: H0 + 3600, share: 0.6, lead: "Yes", minorNetUsd: 7000 },
    ];
    const m = klineModel(kline(bars, { overlay: overlay({ tilt }) }), 0, null);
    expect(m.tilt).toEqual([
      { t: H0 + 300, v: 30 },
      { t: H0 + 600, v: 35 },
      null,
      { t: H0 + 3600, v: 60 },
    ]);
    const before = tilt.map((p) => ({ ...p, ts: p.ts - 10 * DAY }));
    expect(
      klineModel(kline(bars, { overlay: overlay({ tilt: before }) }), 0, null)
        .tilt,
    ).toBeNull();
  });

  it("聪明钱持仓两边各一条线,缺一天断开,窗口前那一读接到左边", () => {
    const bars = Array.from({ length: 72 }, (_, i) => bar(i));
    const hold = (ts: number, a: number | null, b: number | null) => ({
      ts,
      day: "",
      curve: a == null ? null : { valueUsd: a, costUsd: a, wallets: 2 },
      other: b == null ? null : { valueUsd: b, costUsd: b, wallets: 2 },
    });
    const holdings = [
      hold(H0 - 600, 10, null),
      hold(H0 + DAY - 600, 20, 5),
      hold(H0 + 3 * DAY - 600, 30, 6),
    ];
    const m = klineModel(
      kline(bars, { overlay: overlay({ holdings }) }),
      0,
      null,
    );
    expect(m.holdings!.curve).toEqual([
      { t: H0, v: 10 },
      { t: H0 + DAY - 600, v: 20 },
      null,
      { t: H0 + 3 * DAY - 600, v: 30 },
    ]);
    expect(m.holdings!.other).toEqual([
      null,
      { t: H0 + DAY - 600, v: 5 },
      null,
      { t: H0 + 3 * DAY - 600, v: 6 },
    ]);
    // 小时线里的一根读的是到它结束为止最近那一读。
    expect(
      readingBefore(m.holdings!.curve, H0 + 5 * 3600, DAILY_GAP_SEC),
    ).toEqual({ t: H0, v: 10 });
    expect(klineModel(kline(bars), 0, null).holdings).toBeNull();
  });

  it("没有每小时的未平仓量才用每天一读;每天一读也不在这段时间就不画", () => {
    const bars = [bar(0), bar(1)];
    const daily = [
      { ts: D0 + 600, day: "", valueUsd: 100 },
      { ts: H0 + 600, day: "", valueUsd: 120 },
    ];
    const withHourly = klineModel(
      kline(bars, { overlay: overlay({ oi: daily }) }),
      0,
      null,
    );
    expect(withHourly.oiDaily).toBe(false);
    expect(withHourly.oi).toEqual([{ t: H0 + 1800, v: 2 }]);
    const m = klineModel(
      kline(bars, { oi: [], overlay: overlay({ oi: daily }) }),
      0,
      null,
    );
    expect(m.oiDaily).toBe(true);
    expect(m.oi.filter((p) => p != null && p.t >= H0)).toEqual([
      { t: H0 + 600, v: 120 },
    ]);
    const none = klineModel(
      kline(bars, { oi: [], overlay: overlay({ oi: daily.slice(0, 1) }) }),
      0,
      null,
    );
    expect(none.oiDaily).toBe(false);
    expect(none.oi).toEqual([]);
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
