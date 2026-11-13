import { describe, expect, it } from "vitest";
import type { OiMarketRow } from "../../lib/oiBoard";
import {
  pickQuadrant,
  quadBound,
  readingColor,
  shortTitle,
} from "./oiQuadrant";
import { marketMove, type OiMove } from "./oiView";

function move(
  cid: string,
  oi: number,
  ref: number | null,
  vol: number | null,
  dp: number | null,
): OiMove {
  const row: OiMarketRow = {
    conditionId: cid,
    slug: null,
    title: cid,
    eventSlug: null,
    eventTitle: null,
    category: "Sports",
    subcategory: null,
    outcome0: "Yes",
    price: 0.5,
    rank: 1,
    oi,
    oiAt: 0,
    win: [[ref, vol]],
    dp: [dp],
    pathFrom: 0,
    path: null,
  };
  return marketMove(row, 0);
}

describe("pickQuadrant", () => {
  it("价格变化、未平仓量变化、成交三样都有才画;按成交从大到小取前 cap 个", () => {
    const moves = [
      move("0xa", 120_000, 100_000, 50_000, 0.043),
      move("0xb", 90_000, 100_000, 400_000, -0.012),
      move("0xc", 100_000, 100_000, 400_000, 0),
      move("0xnoprice", 100_000, 90_000, 900_000, null),
      move("0xnoref", 100_000, null, 900_000, 0.01),
      move("0xnovol", 100_000, 90_000, null, 0.01),
      move("0xzero", 100_000, 90_000, 0, 0.01),
      move("0xd", 100_000, 0, 10_000, 0.01), // ref 0:没有比例
    ];
    const m = pickQuadrant(moves, 2);
    expect(m.eligible).toBe(3);
    expect(m.missing).toBe(5);
    // 成交一样按 conditionId。
    expect(m.drawn.map((d) => d.move.row.conditionId)).toEqual(["0xb", "0xc"]);
    expect(m.drawn[0]).toMatchObject({ x: -1.2, y: -10, size: 400_000 });
    const all = pickQuadrant(moves);
    expect(all.drawn[2]).toMatchObject({ x: 4.3, y: 20, size: 50_000 });
  });
});

describe("quadBound", () => {
  it("对零对称,最远的点再往外留一点;全是很小的变动也撑到 2c", () => {
    expect(quadBound([], 1)).toBe(2);
    expect(quadBound([0.3, -0.5], 1)).toBe(2);
    expect(quadBound([0.3, -40], 10)).toBeGreaterThan(40);
    expect(quadBound([0.3, -40], 10)).toBeLessThan(50);
    expect(quadBound([12, -3], 1)).toBeGreaterThan(12);
    expect(quadBound([12, Number.NaN], 1)).toBeLessThan(16);
  });
});

describe("readingColor / shortTitle", () => {
  it("新钱进场、资金撤出两个系列色,其余灰", () => {
    expect(readingColor("new_money")).toBe("var(--ww-series-1)");
    expect(readingColor("outflow")).toBe("var(--ww-series-2)");
    expect(readingColor("turnover")).toBe("var(--ww-series-other)");
    expect(readingColor("mixed")).toBe("var(--ww-series-other)");
    expect(readingColor(null)).toBe("var(--ww-series-other)");
  });

  it("名字太长截断,按字符不按字节", () => {
    expect(shortTitle("Short")).toBe("Short");
    expect(shortTitle("Will the Fed cut rates in December?", 10)).toBe(
      "Will the …",
    );
    expect(shortTitle("特朗普会在年底前访问中国吗", 6)).toBe("特朗普会在…");
  });
});
