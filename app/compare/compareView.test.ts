import { describe, expect, it } from "vitest";
import type { CompareRow } from "../../lib/compareRules";
import {
  closeDiffers,
  compareCategoryOptions,
  compareQueryEntries,
  DEFAULT_COMPARE_QUERY,
  inCompareScope,
  inOwnFilter,
  kalshiSideLabel,
  parseCompareQuery,
  sideLabel,
} from "./compareView";

const row = (over: Partial<CompareRow> = {}): CompareRow => ({
  conditionId: "0x1",
  side: 0,
  kind: "question",
  eventKey: "ev",
  eventSlug: "ev",
  eventTitle: "Event",
  marketSlug: "m",
  marketTitle: "Will it happen?",
  label: "Will it happen?",
  category: "Politics",
  subcategory: null,
  pmPrice: 0.5,
  pmTwoSided: true,
  pmVol24: 1_000,
  eventVol24: 5_000,
  endTs: 1_800_000_000,
  ticker: "KX-1",
  eventTicker: "KX",
  seriesTicker: "KX",
  kalshiTitle: "Kalshi event",
  kalshiSub: null,
  kalshiLabel: "Yes",
  kalshiPrice: 0.53,
  kalshiBid: 0.52,
  kalshiAsk: 0.54,
  kalshiTwoSided: true,
  kalshiVol24: 100,
  kalshiOi: 1_000,
  closeTs: 1_800_000_000,
  quotedAt: 1_700_000_000,
  single: false,
  eventScore: 0.8,
  legScore: 0.9,
  gap: 0.03,
  ...over,
});

describe("compare filters", () => {
  it("applies the gap floor and the both-books toggle", () => {
    const f = { gap: 0.05, both: false } as const;
    expect(inOwnFilter(row({ gap: 0.03 }), f)).toBe(false);
    expect(inOwnFilter(row({ gap: -0.06 }), f)).toBe(true);
    expect(inOwnFilter(row({ gap: null }), { gap: 0, both: false })).toBe(true);
    expect(
      inOwnFilter(row({ kalshiTwoSided: false }), { gap: 0, both: true }),
    ).toBe(false);
  });

  it("scopes by Polymarket category and the watchlist", () => {
    const scope = { cat: null, watch: new Set(["0x2"]) };
    expect(inCompareScope(row(), scope)).toBe(false);
    expect(inCompareScope(row({ conditionId: "0x2" }), scope)).toBe(true);
    expect(inCompareScope(row(), { cat: "Politics", watch: null })).toBe(true);
    expect(inCompareScope(row(), { cat: "Sports", watch: null })).toBe(false);
  });

  it("counts the category options after the page's own filters", () => {
    const rows = [
      row(),
      row({ conditionId: "0x2", gap: 0.2 }),
      row({ conditionId: "0x3", category: "Sports", gap: 0.12 }),
      row({ conditionId: "0x4", category: null, gap: 0.11 }),
    ];
    expect(compareCategoryOptions(rows, { gap: 0, both: false })).toEqual([
      { key: "Politics", markets: 2 },
      { key: "other", markets: 1 },
      { key: "Sports", markets: 1 },
    ]);
    expect(compareCategoryOptions(rows, { gap: 0.1, both: false })).toEqual([
      { key: "other", markets: 1 },
      { key: "Politics", markets: 1 },
      { key: "Sports", markets: 1 },
    ]);
  });
});

describe("compare cells", () => {
  it("writes Yes when the question is the event itself", () => {
    expect(sideLabel(row({ label: "Event" }))).toBe("Yes");
    expect(sideLabel(row())).toBe("Will it happen?");
    expect(
      sideLabel(row({ kind: "outcome", label: "Event", eventTitle: "Event" })),
    ).toBe("Event");
  });

  it("does not repeat a Kalshi name that reads the same as the Polymarket side", () => {
    expect(
      kalshiSideLabel(
        row({ kind: "outcome", label: "Texans", kalshiLabel: " texans" }),
      ),
    ).toBeNull();
    expect(
      kalshiSideLabel(
        row({ kind: "outcome", label: "Texans", kalshiLabel: "Houston" }),
      ),
    ).toBe("Houston");
    expect(kalshiSideLabel(row({ kalshiLabel: null }))).toBe("KX-1");
    // 问题就是事件名时第一行写 Yes,Kalshi 那边叫 Yes 也不重复
    expect(
      kalshiSideLabel(row({ label: "Event", kalshiLabel: "Yes" })),
    ).toBeNull();
  });

  it("names the Kalshi close only when it is a day or more apart", () => {
    expect(closeDiffers(row({ closeTs: 1_800_000_000 + 3_600 }))).toBe(false);
    expect(closeDiffers(row({ closeTs: 1_800_000_000 + 86_400 }))).toBe(true);
    expect(closeDiffers(row({ closeTs: null }))).toBe(false);
  });
});

describe("compare query", () => {
  it("parses and validates the page's own parameters", () => {
    expect(parseCompareQuery("")).toEqual(DEFAULT_COMPARE_QUERY);
    expect(parseCompareQuery("?gap=5&both=1&sort=gap&dir=asc")).toEqual({
      gap: 0.05,
      both: true,
      sort: { key: "gap", dir: "asc" },
    });
    expect(parseCompareQuery("?gap=7&both=yes&sort=nope")).toEqual(
      DEFAULT_COMPARE_QUERY,
    );
  });

  it("writes back only what differs from the default", () => {
    expect(compareQueryEntries(DEFAULT_COMPARE_QUERY)).toEqual([
      ["gap", null],
      ["both", null],
      ["sort", null],
      ["dir", null],
    ]);
    expect(
      compareQueryEntries({
        gap: 0.1,
        both: true,
        sort: { key: "eventVol", dir: "desc" },
      }),
    ).toEqual([
      ["gap", "10"],
      ["both", "1"],
      ["sort", null],
      ["dir", null],
    ]);
    expect(
      compareQueryEntries({
        gap: 0.02,
        both: false,
        sort: { key: "gap", dir: "desc" },
      }),
    ).toEqual([
      ["gap", "2"],
      ["both", null],
      ["sort", "gap"],
      ["dir", "desc"],
    ]);
  });
});
