import { describe, expect, it } from "vitest";
import {
  findInversions,
  parseLadderNumber,
  parseLadders,
  parseRangeLabel,
  parseThresholdLabel,
  type LadderRung,
} from "./ladder";

// 阶梯盘读数（T34）：标题解析、两类阶梯、重复门槛扔掉、中位数和 24 小时移动、倒挂口径（含手续费正好吃掉差额的边界）。
// 事件行的形状照 12-18 读到的 gamma 事件行（groupItemThreshold 是序号，门槛在 groupItemTitle 里）。

let n = 0;
const mkt = (o: Record<string, unknown>) => ({
  conditionId: `0x${(++n).toString(16).padStart(64, "0")}`,
  active: true,
  closed: false,
  acceptingOrders: true,
  feesEnabled: false,
  groupItemThreshold: String(n % 7),
  ...o,
});

describe("标题解析", () => {
  it("数：千分位、k/m 后缀、货币和百分号", () => {
    expect(parseLadderNumber("82,500")).toBe(82_500);
    expect(parseLadderNumber("$1.5k")).toBe(1500);
    expect(parseLadderNumber("3.25%")).toBe(3.25);
    expect(parseLadderNumber("2M")).toBe(2_000_000);
    expect(parseLadderNumber("abc")).toBeNull();
  });

  it("区间：<X、A-B、>X、X+；别的不是区间", () => {
    expect(parseRangeLabel("<82,000")).toEqual({ lo: null, hi: 82_000 });
    expect(parseRangeLabel("82,000-84,000")).toEqual({
      lo: 82_000,
      hi: 84_000,
    });
    expect(parseRangeLabel("70–71°F")).toEqual({ lo: 70, hi: 71 });
    expect(parseRangeLabel(">100,000")).toEqual({ lo: 100_000, hi: null });
    expect(parseRangeLabel("250+")).toEqual({ lo: 250, hi: null });
    expect(parseRangeLabel("Donald Trump")).toBeNull();
    expect(parseRangeLabel("84,000-82,000")).toBeNull();
  });

  it("阈值：箭头定方向；纯数字看问题里的词；定不了、不是数字的不要", () => {
    expect(parseThresholdLabel("↑ 100,000", null)).toEqual({
      dir: "up",
      x: 100_000,
    });
    expect(parseThresholdLabel("↓ 60,000", null)).toEqual({
      dir: "down",
      x: 60_000,
    });
    expect(
      parseThresholdLabel(
        "80,000",
        "Will the price of Bitcoin be above $80,000 on December 19?",
      ),
    ).toEqual({ dir: "up", x: 80_000 });
    expect(
      parseThresholdLabel("3%", "Will inflation be below 3% in 2027?"),
    ).toEqual({
      dir: "down",
      x: 3,
    });
    expect(parseThresholdLabel("80,000", "Bitcoin on December 19?")).toBeNull();
    expect(
      parseThresholdLabel("December 19", "Will it happen above?"),
    ).toBeNull();
  });
});

describe("阈值盘", () => {
  // 照 what-price-will-bitcoin-hit-in-december-2026 的样子：一个事件里向上、向下两组，还有一个「(from December 3)」重复门槛。
  const ev = {
    slug: "what-price-will-bitcoin-hit-in-december",
    title: "What price will Bitcoin hit in December?",
    negRisk: false,
    volume24hr: 1_200_000,
    endDate: "2026-12-31T00:00:00Z",
    markets: [
      mkt({
        groupItemTitle: "↑ 100,000",
        outcomePrices: '["0.10","0.90"]',
        bestBid: 0.09,
        bestAsk: 0.11,
        oneDayPriceChange: -0.05,
      }),
      mkt({
        groupItemTitle: "↑ 95,000",
        outcomePrices: '["0.30","0.70"]',
        bestBid: 0.29,
        bestAsk: 0.31,
        oneDayPriceChange: -0.1,
      }),
      mkt({
        groupItemTitle: "↑ 90,000",
        outcomePrices: '["0.70","0.30"]',
        bestBid: 0.69,
        bestAsk: 0.71,
        oneDayPriceChange: 0,
      }),
      mkt({
        groupItemTitle: "↓ 80,000",
        outcomePrices: '["0.40","0.60"]',
        bestBid: 0.39,
        bestAsk: 0.41,
      }),
      mkt({
        groupItemTitle: "↓ 75,000",
        outcomePrices: '["0.20","0.80"]',
        bestBid: 0.19,
        bestAsk: 0.21,
      }),
      mkt({
        groupItemTitle: "↓ 70,000",
        outcomePrices: '["0.05","0.95"]',
        bestBid: 0.04,
        bestAsk: 0.06,
      }),
      mkt({
        groupItemTitle: "↓ 70,000",
        question: "Will Bitcoin dip to $70,000 in December? (from December 3)",
        outcomePrices: '["0.04","0.96"]',
      }),
      mkt({
        groupItemTitle: "↑ 120,000",
        closed: true,
        outcomePrices: '["0","1"]',
      }),
    ],
  };

  it("拆成向上、向下两条；重复的门槛两格都扔，剩不到 3 格的那组不成阶梯", () => {
    const ls = parseLadders(ev);
    expect(ls.map((l) => l.kind)).toEqual(["up"]);
    const up = ls[0];
    expect(up.rungs.map((r) => r.lo)).toEqual([90_000, 95_000, 100_000]);
    expect(up.inversions).toEqual([]);
    // 向下那组：70,000 两个市场都扔了，只剩两格。
    const withThird = parseLadders({
      ...ev,
      markets: [
        ...ev.markets,
        mkt({ groupItemTitle: "↓ 65,000", outcomePrices: '["0.02","0.98"]' }),
      ],
    });
    const down = withThird.find((l) => l.kind === "down")!;
    expect(down.rungs.map((r) => r.lo)).toEqual([65_000, 75_000, 80_000]);
    expect(down.dropped).toBe(2);
  });

  it("隐含中位数：概率穿过 0.5 的门槛，相邻两格插值；24 小时前按 oneDayPriceChange 倒推", () => {
    const up = parseLadders(ev)[0];
    // P(≥90k)=0.7、P(≥95k)=0.3 → 中间 92,500。
    expect(up.median).toBe(92_500);
    expect(up.medianEdge).toBeNull();
    // 24 小时前：0.7、0.4、0.15 → 在 95k 和 100k 之间：0.5 落在 1−0.4=0.6 之前，即 90k–95k 之间 0.3→0.6 的 2/3 处。
    expect(up.median24).toBeCloseTo(93_333.333, 2);
  });

  it("全在 0.5 一边时报最靠边的门槛和方向", () => {
    const ls = parseLadders({
      ...ev,
      markets: ev.markets
        .slice(0, 3)
        .map((m) => ({ ...m, outcomePrices: '["0.9","0.1"]' })),
    });
    expect(ls[0].median).toBe(100_000);
    expect(ls[0].medianEdge).toBe("above");
  });

  it("V1 的 above ___：纯数字，问题里的词定方向", () => {
    const ls = parseLadders({
      slug: "bitcoin-above-on-december-19",
      negRisk: false,
      markets: [80, 82, 84, 86].map((k, i) =>
        mkt({
          groupItemTitle: `${k},000`,
          question: `Will the price of Bitcoin be above $${k},000 on December 19?`,
          outcomePrices: JSON.stringify([
            String(0.9 - i * 0.2),
            String(0.1 + i * 0.2),
          ]),
        }),
      ),
    });
    expect(ls).toHaveLength(1);
    expect(ls[0].kind).toBe("up");
    expect(ls[0].median).toBe(84_000);
  });
});

describe("区间盘", () => {
  const ev = {
    slug: "bitcoin-price-on-december-19",
    title: "Bitcoin price on December 19?",
    negRisk: true,
    markets: [
      mkt({
        negRisk: true,
        groupItemTitle: "<82,000",
        outcomePrices: '["0.1","0.9"]',
        oneDayPriceChange: 0.1,
      }),
      mkt({
        negRisk: true,
        groupItemTitle: "82,000-84,000",
        outcomePrices: '["0.2","0.8"]',
        oneDayPriceChange: 0.1,
      }),
      mkt({
        negRisk: true,
        groupItemTitle: "84,000-86,000",
        outcomePrices: '["0.4","0.6"]',
        oneDayPriceChange: -0.1,
      }),
      mkt({
        negRisk: true,
        groupItemTitle: "86,000-88,000",
        outcomePrices: '["0.2","0.8"]',
        oneDayPriceChange: -0.1,
      }),
      mkt({
        negRisk: true,
        groupItemTitle: ">88,000",
        outcomePrices: '["0.12","0.88"]',
        oneDayPriceChange: 0,
      }),
    ],
  };

  it("按下限排序；中位数在累计到一半的那一格里插值；加总偏离", () => {
    const [l] = parseLadders(ev);
    expect(l.kind).toBe("range");
    expect(l.rungs.map((r) => r.label)).toEqual([
      "<82,000",
      "82,000-84,000",
      "84,000-86,000",
      "86,000-88,000",
      ">88,000",
    ]);
    expect(l.sumDev).toBeCloseTo(0.02, 6);
    // 归一化后 0.098、0.196、0.392…：一半落在 84k–86k 里 (0.5−0.294)/0.392 处。
    expect(l.median).toBeCloseTo(
      84_000 + ((0.5 - 0.3 / 1.02) / (0.4 / 1.02)) * 2000,
      2,
    );
    // 24 小时前 0, 0.1, 0.5, 0.3, 0.12 → 一半落在 84k–86k 里更靠后。
    expect(l.median24).not.toBeNull();
    expect(l.median24! > l.median!).toBe(true);
    expect(l.inversions).toEqual([]);
  });

  it("有一格不是区间（普通多选一）、区间重叠、少于 3 格：整个事件不处理", () => {
    expect(
      parseLadders({
        ...ev,
        markets: [
          ...ev.markets,
          mkt({ negRisk: true, groupItemTitle: "Other" }),
        ],
      }),
    ).toEqual([]);
    expect(
      parseLadders({
        ...ev,
        markets: [
          ...ev.markets,
          mkt({
            negRisk: true,
            groupItemTitle: "83,000-85,000",
            outcomePrices: '["0","1"]',
          }),
        ],
      }),
    ).toEqual([]);
    expect(parseLadders({ ...ev, markets: ev.markets.slice(0, 2) })).toEqual(
      [],
    );
  });
});

describe("倒挂口径", () => {
  const fee = (rate: number | null) => ({
    feesEnabled: rate != null,
    feeRate: rate,
    feeExponent: rate == null ? null : 1,
  });
  const rung = (
    x: number,
    bid: number | null,
    ask: number | null,
    rate: number | null = null,
  ): LadderRung => ({
    conditionId: `c${x}`,
    label: String(x),
    lo: x,
    hi: x,
    price: null,
    price24: null,
    bid,
    ask,
    fee: fee(rate),
  });

  it("前面（应该更贵）那格的卖一低于后面那格的买一才算；任意两格都比；按每股差额排序", () => {
    const { inversions } = findInversions([
      rung(1, 0.3, 0.32),
      rung(2, 0.35, 0.37),
      rung(3, 0.4, 0.42),
    ]);
    expect(inversions.map((i) => [i.buy, i.sell, i.edge])).toEqual([
      ["c1", "c3", 0.08],
      ["c1", "c2", 0.03],
      ["c2", "c3", 0.03],
    ]);
  });

  it("展示价倒挂但盘口不倒挂（买一卖一夹住）不算", () => {
    expect(
      findInversions([rung(1, 0.3, 0.42), rung(2, 0.35, 0.45)]).inversions,
    ).toEqual([]);
  });

  it("手续费正好吃掉差额不算；差一点没吃掉的算", () => {
    // 两边每股手续费 = rate × (0.4×0.6 + 0.45×0.55) = 0.4875 × rate；差额 0.05。
    const exact = 0.05 / 0.4875;
    expect(
      findInversions([rung(1, null, 0.4, exact), rung(2, 0.45, null, exact)])
        .inversions,
    ).toEqual([]);
    const r = findInversions([
      rung(1, null, 0.4, 0.1),
      rung(2, 0.45, null, 0.1),
    ]).inversions;
    expect(r).toHaveLength(1);
    expect(r[0].fees).toBeCloseTo(0.04875, 6);
    expect(r[0].edge).toBeCloseTo(0.00125, 6);
  });

  it("开了手续费却读不懂费率的那一对不报，单独计数", () => {
    const bad: LadderRung = {
      ...rung(2, 0.45, null),
      fee: { feesEnabled: true, feeRate: null, feeExponent: null },
    };
    const r = findInversions([rung(1, null, 0.4), bad]);
    expect(r.inversions).toEqual([]);
    expect(r.feeUnknown).toBe(1);
  });

  it("向下阶梯：门槛高的应该更贵，事件行里倒挂就报出来", () => {
    const [down] = parseLadders({
      slug: "dip",
      negRisk: false,
      markets: [
        mkt({
          groupItemTitle: "↓ 80,000",
          outcomePrices: '["0.30","0.70"]',
          bestBid: 0.29,
          bestAsk: 0.3,
        }),
        mkt({
          groupItemTitle: "↓ 75,000",
          outcomePrices: '["0.36","0.64"]',
          bestBid: 0.35,
          bestAsk: 0.37,
        }),
        mkt({
          groupItemTitle: "↓ 70,000",
          outcomePrices: '["0.10","0.90"]',
          bestBid: 0.09,
          bestAsk: 0.11,
        }),
      ],
    });
    expect(down.kind).toBe("down");
    expect(down.inversions).toHaveLength(1);
    expect(down.inversions[0]).toMatchObject({
      buyLabel: "↓ 80,000",
      sellLabel: "↓ 75,000",
      ask: 0.3,
      bid: 0.35,
    });
  });

  it("不收单的格没有买一卖一，不参与倒挂", () => {
    const [up] = parseLadders({
      slug: "x",
      negRisk: false,
      markets: [
        mkt({
          groupItemTitle: "↑ 1",
          outcomePrices: '["0.3","0.7"]',
          bestBid: 0.29,
          bestAsk: 0.3,
          acceptingOrders: false,
        }),
        mkt({
          groupItemTitle: "↑ 2",
          outcomePrices: '["0.4","0.6"]',
          bestBid: 0.39,
          bestAsk: 0.41,
        }),
        mkt({
          groupItemTitle: "↑ 3",
          outcomePrices: '["0.1","0.9"]',
          bestBid: 0.09,
          bestAsk: 0.11,
        }),
      ],
    });
    expect(up.inversions).toEqual([]);
  });
});

// Z1：方向型事件（Protocol V2）。字段照官方文档 market-details：事件 moduleType "directional"，市场 instrumentKind
// threshold / bucket / void 和 instrumentIndex（1 = 最低一档）。门槛线标题形如 "$100,000 or higher"。
describe("方向型事件", () => {
  const line = (i: number, x: number, price: number, extra = {}) =>
    mkt({
      groupItemTitle: `$${x.toLocaleString("en-US")} or higher`,
      instrumentKind: "threshold",
      instrumentIndex: i,
      outcomePrices: JSON.stringify([String(price), String(1 - price)]),
      ...extra,
    });
  const bucket = (i: number, title: string, price: number) =>
    mkt({
      groupItemTitle: title,
      instrumentKind: "bucket",
      instrumentIndex: i,
      outcomePrices: JSON.stringify([String(price), String(1 - price)]),
    });
  const event = (markets: unknown[]) => ({
    slug: "bitcoin-directional-dec-31",
    title: "Bitcoin price on December 31?",
    moduleType: "directional",
    negRisk: false,
    markets,
  });

  it("门槛线按 instrumentIndex 排成向上阶梯，区间格用门槛线切出边界，void 不进", () => {
    // 故意打乱顺序：排序只看 instrumentIndex。
    const ls = parseLadders(
      event([
        line(3, 120_000, 0.2),
        line(1, 100_000, 0.8),
        line(2, 110_000, 0.5),
        bucket(4, "$120,000 or higher", 0.2),
        bucket(1, "Below $100,000", 0.2),
        bucket(3, "$110,000–$120,000", 0.3),
        bucket(2, "$100,000–$110,000", 0.3),
        mkt({
          groupItemTitle: "Void",
          instrumentKind: "void",
          instrumentIndex: 1,
          outcomePrices: JSON.stringify(["0", "1"]),
        }),
      ]),
    );
    expect(ls.map((l) => l.kind)).toEqual(["up", "range"]);
    const up = ls[0];
    expect(up.rungs.map((r) => r.lo)).toEqual([100_000, 110_000, 120_000]);
    expect(up.median).toBe(110_000);
    const range = ls[1];
    expect(range.rungs.map((r) => [r.lo, r.hi])).toEqual([
      [null, 100_000],
      [100_000, 110_000],
      [110_000, 120_000],
      [120_000, null],
    ]);
    expect(range.sumDev).toBeCloseTo(0, 6);
    expect(range.median).not.toBeNull();
  });

  it("门槛和 instrumentIndex 对不上（不是越来越大）：门槛阶梯不画，区间格改按标题读", () => {
    const ls = parseLadders(
      event([
        line(1, 110_000, 0.8),
        line(2, 100_000, 0.5),
        line(3, 120_000, 0.2),
        bucket(1, "<100,000", 0.2),
        bucket(2, "100,000-110,000", 0.3),
        bucket(3, "110,000-120,000", 0.3),
        bucket(4, ">120,000", 0.2),
      ]),
    );
    expect(ls.map((l) => l.kind)).toEqual(["range"]);
    expect(ls[0].rungs.map((r) => [r.lo, r.hi])).toEqual([
      [null, 100_000],
      [100_000, 110_000],
      [110_000, 120_000],
      [120_000, null],
    ]);
  });

  it("门槛线解析不出的那格扔掉、计数；倒挂照向上阶梯的口径算", () => {
    const ls = parseLadders(
      event([
        line(1, 100_000, 0.8, { bestBid: "0.79", bestAsk: "0.81" }),
        line(2, 110_000, 0.5, { bestBid: "0.84", bestAsk: "0.86" }),
        line(3, 120_000, 0.2, { bestBid: "0.19", bestAsk: "0.21" }),
        mkt({
          groupItemTitle: "TBD",
          instrumentKind: "threshold",
          instrumentIndex: 4,
          outcomePrices: JSON.stringify(["0.1", "0.9"]),
        }),
      ]),
    );
    expect(ls).toHaveLength(1);
    expect(ls[0].kind).toBe("up");
    expect(ls[0].dropped).toBe(1);
    // 买 100,000 的卖一 0.81，卖 110,000 的买一 0.84：免手续费，每股 0.03。
    expect(ls[0].inversions).toHaveLength(1);
    expect(ls[0].inversions[0].edge).toBeCloseTo(0.03, 6);
  });

  it("没有 moduleType 的事件照旧按标题读（字段在也不看）", () => {
    const ls = parseLadders({
      slug: "bitcoin-above-on-december-19-2026",
      title: "Bitcoin above ___ on December 19?",
      negRisk: false,
      markets: [
        mkt({
          groupItemTitle: "44,000",
          question:
            "Will the price of Bitcoin be above $44,000 on December 19?",
          instrumentKind: "threshold",
          instrumentIndex: 9,
          outcomePrices: JSON.stringify(["0.82", "0.18"]),
        }),
        mkt({
          groupItemTitle: "46,000",
          question:
            "Will the price of Bitcoin be above $46,000 on December 19?",
          outcomePrices: JSON.stringify(["0.22", "0.78"]),
        }),
        mkt({
          groupItemTitle: "48,000",
          question:
            "Will the price of Bitcoin be above $48,000 on December 19?",
          outcomePrices: JSON.stringify(["0.02", "0.98"]),
        }),
      ],
    });
    expect(ls.map((l) => l.kind)).toEqual(["up"]);
    expect(ls[0].rungs.map((r) => r.lo)).toEqual([44_000, 46_000, 48_000]);
  });
});
