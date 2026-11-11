import { describe, expect, it } from "vitest";
import {
  bucketAtX,
  bucketIndex,
  bucketRange,
  cents,
  compactNum,
  COST_MAX_BUCKETS,
  costChartGeometry,
  costDistribution,
  pickStep,
  underwaterAt,
  whatIfAt,
} from "./costDistribution";

const LAYOUT = {
  width: 560,
  plotH: 140,
  padL: 50,
  padR: 10,
  padT: 10,
  axisH: 20,
};

describe("bucketIndex / pickStep", () => {
  it("lands on the right bucket despite float division, and 1.0 sits in the last one", () => {
    expect(bucketIndex(0.29, 0.01)).toBe(29);
    expect(bucketIndex(0.6, 0.02)).toBe(30);
    expect(bucketIndex(0.997, 0.001)).toBe(997);
    expect(bucketIndex(1, 0.02)).toBe(49);
    expect(bucketIndex(1, 0.001)).toBe(999);
    expect(bucketIndex(0, 0.01)).toBe(0);
    expect(bucketIndex(-0.2, 0.01)).toBe(0);
    expect(bucketIndex(1.3, 0.01)).toBe(99);
  });

  it("picks the finest step that keeps the axis within the bucket cap", () => {
    expect(pickStep(0, 1)).toBe(0.02); // 0–100¢:50 格,两头没地方再留
    expect(pickStep(0.3, 0.7)).toBe(0.01); // 40¢:41 格 + 两头
    expect(pickStep(0.5, 0.55)).toBe(0.002); // 5¢ 用 0.1¢ 要 53 格,放不下
    expect(pickStep(0.97, 0.99)).toBe(0.001); // 尾盘:21 格
    expect(pickStep(0.62, 0.62)).toBe(0.001);
  });
});

describe("costDistribution", () => {
  const holders = [
    { shares: 1000, avgPrice: 0.405 }, // 水上
    { shares: 500, avgPrice: 0.618 }, // 现价 61.5¢ 那一格里,但高于现价:水下
    { shares: 300, avgPrice: 0.613 }, // 同一格,低于现价:水上
    { shares: 200, avgPrice: 0.8 }, // 水下
    { shares: 400, avgPrice: null }, // 没有成本价
    { shares: 0, avgPrice: 0.5 }, // 0 股不算
  ];
  const d = costDistribution(holders, 0.615);

  it("buckets the listed holders with a cost basis by average price, padded by one empty bucket", () => {
    expect(d.step).toBe(0.01);
    expect(d.lo).toBeCloseTo(0.39);
    expect(d.hi).toBeCloseTo(0.82);
    expect(d.buckets).toHaveLength(43);
    // 连续、等宽
    d.buckets.forEach((b, i) => {
      expect(b.hi - b.lo).toBeCloseTo(0.01);
      if (i > 0) expect(b.lo).toBeCloseTo(d.buckets[i - 1].hi);
    });
    const at = (p: number) => d.buckets.find((b) => p >= b.lo && p < b.hi)!;
    expect(at(0.405)).toMatchObject({ holders: 1, shares: 1000 });
    expect(at(0.405).cost).toBeCloseTo(405);
    expect(at(0.615)).toMatchObject({
      holders: 2,
      shares: 800,
      underShares: 500,
    });
    expect(at(0.8)).toMatchObject({
      holders: 1,
      shares: 200,
      underShares: 200,
    });
    expect(d.buckets[0].shares).toBe(0);
    expect(d.buckets[d.buckets.length - 1].shares).toBe(0);
  });

  it("counts holders without a cost basis apart and leaves zero-share rows out", () => {
    expect(d.known).toMatchObject({ holders: 4, shares: 2000 });
    expect(d.known.cost).toBeCloseTo(405 + 309 + 183.9 + 160);
    expect(d.unknown).toEqual({ holders: 1, shares: 400 });
  });

  it("underwater now: average above the current price, as a share of the shares with a cost basis", () => {
    expect(d.now).not.toBeNull();
    expect(d.now!.holders).toBe(2);
    expect(d.now!.shares).toBe(700);
    expect(d.now!.share).toBeCloseTo(0.35);
    expect(d.now!.cost).toBeCloseTo(309 + 160);
    expect(d.now!.loss).toBeCloseTo(500 * 0.003 + 200 * 0.185);
  });

  it("without a current price there is no waterline: no underwater reading and no what-if", () => {
    const n = costDistribution(holders, null);
    expect(n.now).toBeNull();
    expect(n.buckets.every((b) => b.underShares === 0)).toBe(true);
    expect(whatIfAt(n, 3)).toBeNull();
    // 轴只按均价定
    expect(n.lo).toBeCloseTo(0.39);
    expect(n.hi).toBeCloseTo(0.82);
  });

  it("is empty when no listed holder has a cost basis", () => {
    const e = costDistribution([{ shares: 10, avgPrice: null }], 0.5);
    expect(e.buckets).toEqual([]);
    expect(e.known.holders).toBe(0);
    expect(e.now).toMatchObject({ holders: 0, shares: 0, share: null });
  });

  it("clamps averages outside 0–1 into the axis instead of dropping them", () => {
    const c = costDistribution(
      [
        { shares: 10, avgPrice: 1.02 },
        { shares: 10, avgPrice: 0.98 },
      ],
      0.99,
    );
    expect(c.hi).toBe(1);
    expect(c.buckets[c.buckets.length - 1].shares).toBe(10);
  });

  it("keeps the whole 0–100¢ range within the cap", () => {
    const c = costDistribution(
      [
        { shares: 10, avgPrice: 0.01 },
        { shares: 10, avgPrice: 0.99 },
      ],
      0.5,
    );
    expect(c.step).toBe(0.02);
    expect(c.buckets.length).toBeLessThanOrEqual(COST_MAX_BUCKETS);
    expect([c.lo, c.hi]).toEqual([0, 1]);
  });
});

describe("whatIfAt", () => {
  const d = costDistribution(
    [
      { shares: 1000, avgPrice: 0.405 },
      { shares: 500, avgPrice: 0.618 },
      { shares: 300, avgPrice: 0.613 },
      { shares: 200, avgPrice: 0.8 },
    ],
    0.615,
  );
  const idx = (p: number) => d.buckets.findIndex((b) => p >= b.lo && p < b.hi);

  it("a bucket left of the price reads as the price falling to its lower edge", () => {
    const w = whatIfAt(d, idx(0.405))!;
    expect(w.kind).toBe("fall");
    expect(w.price).toBeCloseTo(0.4);
    expect(w.under.holders).toBe(4);
    expect(w.under.shares).toBe(2000);
    expect(w.under.share).toBe(1);
    expect(w.deltaShares).toBe(1300);
    expect(w.deltaHolders).toBe(2);
  });

  it("a bucket right of the price reads as the price rising to its upper edge", () => {
    const w = whatIfAt(d, idx(0.8))!;
    expect(w.kind).toBe("rise");
    expect(w.price).toBeCloseTo(0.81);
    expect(w.under.shares).toBe(0);
    expect(w.deltaShares).toBe(-700);
  });

  it("the bucket holding the price is now", () => {
    const w = whatIfAt(d, idx(0.615))!;
    expect(w.kind).toBe("now");
    expect(w.price).toBe(0.615);
    expect(w.deltaShares).toBe(0);
    expect(w.under).toEqual(d.now);
  });

  it("an empty bucket in between still answers", () => {
    const w = whatIfAt(d, idx(0.7))!;
    expect(w.kind).toBe("rise");
    expect(w.under.shares).toBe(200);
    expect(w.deltaShares).toBe(-500);
  });

  it("underwaterAt is strict: an average equal to the price is at breakeven", () => {
    const u = underwaterAt([{ avg: 0.5, shares: 10 }], 0.5, 10);
    expect(u.shares).toBe(0);
    expect(u.share).toBe(0);
  });
});

describe("costChartGeometry", () => {
  const d = costDistribution(
    [
      { shares: 1000, avgPrice: 0.405 },
      { shares: 500, avgPrice: 0.618 },
      { shares: 300, avgPrice: 0.613 },
      { shares: 200, avgPrice: 0.8 },
    ],
    0.615,
  );
  const g = costChartGeometry(d, LAYOUT, 48);

  it("draws one slot per bucket across the plot, the tallest bucket full height", () => {
    expect(g.bars).toHaveLength(d.buckets.length);
    expect(g.bars[0].left).toBeCloseTo(g.x0);
    expect(g.bars[g.bars.length - 1].right).toBeCloseTo(g.x1);
    expect(g.max).toBe(1000);
    const tall = g.bars.find((b) => b.upH + b.downH > 0 && b.downH === 0)!;
    expect(tall.upH).toBeCloseTo(LAYOUT.plotH);
    expect(tall.upY).toBeCloseTo(g.bottom - LAYOUT.plotH);
    expect(g.height).toBe(LAYOUT.padT + LAYOUT.plotH + LAYOUT.axisH);
  });

  it("stacks the underwater part on top of the bucket that straddles the price", () => {
    const i = d.buckets.findIndex((b) => 0.615 >= b.lo && 0.615 < b.hi);
    const b = g.bars[i];
    expect(b.downH / (b.upH + b.downH)).toBeCloseTo(500 / 800, 1);
    expect(b.downY + b.downH).toBeCloseTo(b.upY);
  });

  it("leaves empty buckets without a bar, but at least 1.5 px for any shares", () => {
    const empty = g.bars[0];
    expect(empty.upH + empty.downH).toBe(0);
    const tiny = costChartGeometry(
      costDistribution(
        [
          { shares: 1_000_000, avgPrice: 0.5 },
          { shares: 1, avgPrice: 0.52 },
        ],
        0.51,
      ),
      LAYOUT,
      48,
    );
    const b = tiny.bars.find((x) => x.downH > 0)!;
    expect(b.downH).toBeGreaterThanOrEqual(1.5);
  });

  it("puts the price line inside the plot and spaces the ticks", () => {
    expect(g.priceX).not.toBeNull();
    expect(g.priceX!).toBeGreaterThan(g.x0);
    expect(g.priceX!).toBeLessThan(g.x1);
    expect(g.ticks.length).toBeGreaterThanOrEqual(2);
    const px = (p: number) =>
      g.x0 + ((p - d.lo) / (d.hi - d.lo)) * (g.x1 - g.x0);
    for (let k = 1; k < g.ticks.length; k++) {
      expect(px(g.ticks[k]) - px(g.ticks[k - 1])).toBeGreaterThanOrEqual(48);
    }
    g.ticks.forEach((t) => {
      expect(t).toBeGreaterThanOrEqual(d.lo - 1e-9);
      expect(t).toBeLessThanOrEqual(d.hi + 1e-9);
    });
  });

  it("no price, no line", () => {
    const n = costChartGeometry(
      costDistribution([{ shares: 10, avgPrice: 0.4 }], null),
      LAYOUT,
      48,
    );
    expect(n.priceX).toBeNull();
  });

  it("maps a pointer to a bucket and clamps at both ends", () => {
    const n = d.buckets.length;
    expect(bucketAtX(g, g.x0 - 30, n)).toBe(0);
    expect(bucketAtX(g, g.x1 + 30, n)).toBe(n - 1);
    expect(bucketAtX(g, g.bars[5].left + 1, n)).toBe(5);
    expect(bucketAtX(g, 100, 0)).toBeNull();
  });
});

describe("number writing", () => {
  it("compact counts, cents and bucket ranges", () => {
    expect(compactNum(1_234_567)).toBe("1.2m");
    expect(compactNum(1_000_000)).toBe("1m");
    expect(compactNum(34_400)).toBe("34k");
    expect(compactNum(2_450)).toBe("2.5k");
    expect(compactNum(950.4)).toBe("950");
    expect(compactNum(-2_450)).toBe("−2.5k");
    expect(cents(0.62)).toBe("62¢");
    expect(cents(0.973)).toBe("97.3¢");
    expect(bucketRange({ lo: 0.6, hi: 0.62 })).toBe("60–62¢");
    expect(bucketRange({ lo: 0.972, hi: 0.974 })).toBe("97.2–97.4¢");
  });
});
