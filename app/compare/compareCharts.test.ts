import { describe, expect, it } from "vitest";
import type { CompareRow } from "../../lib/compareRules";
import { gapHistogram, HIST_EDGE_CENTS, widestPairs } from "./compareCharts";

let seq = 0;
const row = (
  gap: number | null,
  over: Partial<CompareRow> = {},
): CompareRow => {
  seq++;
  const pm = 0.5;
  return {
    conditionId: `0x${seq}`,
    side: 0,
    kind: "question",
    eventKey: `ev${seq}`,
    eventSlug: `ev${seq}`,
    eventTitle: `Event ${seq}`,
    marketSlug: null,
    marketTitle: null,
    label: `Q${seq}`,
    category: null,
    subcategory: null,
    pmPrice: gap == null ? null : pm,
    pmTwoSided: true,
    pmVol24: 1_000,
    eventVol24: 5_000,
    endTs: null,
    ticker: `KX-${seq}`,
    eventTicker: "KX",
    seriesTicker: null,
    kalshiTitle: "K",
    kalshiSub: null,
    kalshiLabel: null,
    kalshiPrice: gap == null ? null : pm + gap,
    kalshiBid: null,
    kalshiAsk: null,
    kalshiTwoSided: true,
    kalshiVol24: null,
    kalshiOi: null,
    closeTs: null,
    quotedAt: 0,
    single: false,
    eventScore: 1,
    legScore: 1,
    gap,
    ...over,
  };
};

describe("widestPairs", () => {
  it("两边都有价的,按价差绝对值从大到小;一样大按事件成交", () => {
    const rows = [
      row(0.02),
      row(-0.08),
      row(null),
      row(0.08, { eventVol24: 9_000 }),
      row(0.01),
    ];
    const w = widestPairs(rows, 3);
    expect(w.map((r) => r.gap)).toEqual([0.08, -0.08, 0.02]);
    expect(w[0].eventVol24).toBe(9_000);
    expect(widestPairs([row(null)])).toEqual([]);
  });
});

describe("gapHistogram", () => {
  it("每 1¢ 一格,两头并起来;格边算右边那一格;没价的不数", () => {
    const { bins, priced } = gapHistogram([
      row(0),
      row(0.03),
      row(-0.005),
      row(-0.25),
      row(0.1),
      row(0.099),
      row(null),
    ]);
    expect(priced).toBe(6);
    expect(bins).toHaveLength(2 * HIST_EDGE_CENTS + 2);
    const at = (lo: number) => bins.find((b) => b.lo === lo)!.n;
    expect(at(0)).toBe(1);
    expect(at(3)).toBe(1);
    expect(at(-1)).toBe(1);
    expect(at(9)).toBe(1);
    expect(bins[0]).toMatchObject({ lo: -Infinity, n: 1 });
    expect(bins[bins.length - 1]).toMatchObject({ hi: Infinity, n: 1 });
    expect(bins.reduce((s, b) => s + b.n, 0)).toBe(priced);
  });
});
