import { describe, expect, it } from "vitest";
import type { CategoryMultiples } from "../../lib/categoryMultiples";
import { multiplesModel } from "./multiplesView";

const D10 = Date.UTC(2026, 10, 10) / 1000;
const H = 3600;

const sample: CategoryMultiples = {
  vol: {
    days: ["2026-11-10", "2026-11-11", "2026-11-12"],
    known: [true, false, true],
    partial: [false, false, true],
    byCat: {
      Politics: [8_000, null, 2_000],
      Sports: [0, null, 9_000],
    },
  },
  oi: {
    t0: D10,
    step: H,
    known: [true, false, true, true],
    byCat: {
      Politics: [100, null, 120, 150],
      Sports: [0, null, 400, 300],
    },
  },
};

describe("multiplesModel", () => {
  it("按给的品类顺序一张卡;成交按天、未平仓量按整点摊开,没聚合的天、没拍到的整点标 missing", () => {
    const m = multiplesModel(["Sports", "Politics"], sample);
    expect(m.cards.map((c) => c.key)).toEqual(["Sports", "Politics"]);
    expect(m.vol?.slots).toEqual([
      { t0: D10, t1: D10 + 86_400 },
      { t0: D10 + 86_400, t1: D10 + 2 * 86_400, missing: true },
      { t0: D10 + 2 * 86_400, t1: D10 + 3 * 86_400, partial: true },
    ]);
    expect(m.vol?.from).toBe(D10);
    expect(m.vol?.to).toBe(D10 + 3 * 86_400);
    expect(m.oi?.slots[1]).toEqual({
      t0: D10 + H,
      t1: D10 + 2 * H,
      missing: true,
    });
    expect(m.oi?.to).toBe(D10 + 4 * H);
  });

  it("同一刻度取所有卡里最高的读数;合计只加有读数的天;未平仓量的变化是最近比最早", () => {
    const m = multiplesModel(["Politics", "Sports"], sample);
    expect(m.vol?.max).toBe(9_000);
    expect(m.oi?.max).toBe(400);
    const [pol, spo] = m.cards;
    expect(pol.volSum).toBe(10_000);
    expect(pol.oi[1]).toBeNull();
    expect(pol.oi[3]).toEqual({ t: D10 + 3 * H, v: 150 });
    expect(pol.oiFirst?.v).toBe(100);
    expect(pol.oiLast?.v).toBe(150);
    expect(pol.oiChange).toBeCloseTo(0.5);
    // 最早那个是 0:没有参照。
    expect(spo.oiChange).toBeNull();
  });

  it("品类在那几天一次都没出现:有读数的天、拍到的整点是 0;一天都没有读数的合计是 null", () => {
    const m = multiplesModel(["Crypto"], sample);
    const [c] = m.cards;
    expect(c.vol).toEqual([0, null, 0]);
    expect(c.volSum).toBe(0);
    expect(c.oi.map((p) => p?.v ?? null)).toEqual([0, null, 0, 0]);
    expect(c.oiChange).toBe(null);

    const none = multiplesModel(["Crypto"], {
      vol: {
        days: ["2026-11-10"],
        known: [false],
        partial: [false],
        byCat: {},
      },
      oi: null,
    });
    expect(none.cards[0].volSum).toBeNull();
    expect(none.oi).toBeNull();
    expect(none.cards[0].oi).toEqual([]);
    expect(none.cards[0].oiLast).toBeNull();
  });

  it("只有一个拍到的整点:没有变化可算", () => {
    const m = multiplesModel(["Politics"], {
      vol: null,
      oi: { t0: D10, step: H, known: [true], byCat: { Politics: [100] } },
    });
    expect(m.vol).toBeNull();
    expect(m.cards[0].vol).toEqual([]);
    expect(m.cards[0].oiLast?.v).toBe(100);
    expect(m.cards[0].oiChange).toBeNull();
  });
});
