import { describe, expect, it } from "vitest";
import type { KalshiEvent, KalshiMarket } from "./kalshi";
import {
  gapStats,
  idfTable,
  pairByTokens,
  pairEvents,
  pairLegs,
  pmEventsFromRows,
  similarity,
  templateTokens,
  titleTokens,
  type LegPair,
  type PmEvent,
} from "./kalshiPairing";
import type { SnapshotRow } from "./marketSnapshot";

let n = 0;
function row(over: Partial<SnapshotRow>): SnapshotRow {
  n++;
  return {
    conditionId: `0x${n.toString(16).padStart(64, "0")}`,
    slug: `m-${n}`,
    title: `Market ${n}?`,
    eventSlug: null,
    eventTitle: null,
    seriesSlug: null,
    outcome0: "Yes",
    outcome1: "No",
    price: 0.5,
    price1: 0.5,
    lastTrade: 0.5,
    bid: 0.49,
    ask: 0.51,
    spread: 0.02,
    ch1h: null,
    ch24h: null,
    ch7d: null,
    vol24: 1_000,
    vol1w: null,
    vol1m: null,
    volTotal: null,
    liq: null,
    eventOi: null,
    eventVol24: null,
    eventLiq: null,
    endTs: null,
    startTs: null,
    negRisk: false,
    accepting: true,
    shortWindow: false,
    feesEnabled: false,
    feeRate: null,
    feeExponent: null,
    feeType: null,
    umaStatus: null,
    token0: null,
    token1: null,
    ...over,
  };
}

function kEvent(
  eventTicker: string,
  title: string,
  over: Partial<KalshiEvent> = {},
): KalshiEvent {
  return {
    eventTicker,
    seriesTicker: eventTicker.split("-")[0],
    title,
    subTitle: null,
    category: null,
    mutuallyExclusive: true,
    strikeTs: null,
    multivariate: false,
    ...over,
  };
}

function kMarket(
  ticker: string,
  yesSubTitle: string | null,
  over: Partial<KalshiMarket> = {},
): KalshiMarket {
  return {
    ticker,
    eventTicker: ticker.split("-").slice(0, 2).join("-"),
    title: null,
    yesSubTitle,
    status: "active",
    closeTs: null,
    yesBid: 0.4,
    yesAsk: 0.42,
    lastPrice: 0.41,
    volume24h: 100,
    openInterest: 1_000,
    priceUnits: "dollars",
    ...over,
  };
}

describe("titleTokens", () => {
  it("drops function words, folds months, plurals and a few fixed phrases", () => {
    expect(titleTokens("Fed decision in Dec 2026?")).toEqual([
      "fed",
      "decision",
      "december",
      "2026",
    ]);
    expect(titleTokens("Federal Reserve decisions in December")).toEqual([
      "fed",
      "decision",
      "december",
    ]);
    expect(titleTokens("Will the U.S. enter a recession?")).toEqual([
      "us",
      "enter",
      "recession",
    ]);
    expect(titleTokens("New York City Mayoral Election")).toEqual([
      "nyc",
      "mayor",
      "election",
    ]);
    expect(titleTokens("Bitcoin above $100,000 on Nov 30?")).toEqual([
      "btc",
      "above",
      "100000",
      "november",
      "30",
    ]);
    expect(titleTokens("S&P 500 close")).toEqual(["spx", "close"]);
    expect(titleTokens("Pro Basketball Championship")).toEqual([
      "nba",
      "champion",
    ]);
    expect(titleTokens("Cut 25bps")).toEqual(["cut", "25", "bps"]);
    expect(titleTokens("25 bps decrease")).toEqual(["25", "bps", "cut"]);
    expect(titleTokens("No change")).toEqual(["hold"]);
    expect(titleTokens("Pokémon & Café")).toEqual(["pokemon", "cafe"]);
    // 去重、保留第一次出现的顺序;「ss」结尾不当复数
    expect(titleTokens("Boss boss Texas")).toEqual(["boss", "texa"]);
  });
});

describe("similarity and pairByTokens", () => {
  it("scores identical token sets 1 and disjoint ones 0, rare words weighing more", () => {
    const docs = [
      ["fed", "december"],
      ["fed", "january"],
      ["btc", "december"],
      ["mamdani"],
    ];
    const idf = idfTable(docs);
    expect(
      similarity(["fed", "december"], ["fed", "december"], idf),
    ).toBeCloseTo(1, 10);
    expect(similarity(["fed"], ["btc"], idf)).toBe(0);
    // 「mamdani」只出现一次,比两个都出现两次的词分量重
    expect(similarity(["mamdani", "fed"], ["mamdani"], idf)).toBeGreaterThan(
      similarity(["mamdani", "fed"], ["fed"], idf),
    );
  });

  it("refuses ties (same title twice) and below-threshold matches", () => {
    const right = [
      { item: "K1", tokens: ["highest", "temperature", "nyc", "today"] },
      { item: "K2", tokens: ["highest", "temperature", "nyc", "today"] },
      { item: "K3", tokens: ["fed", "decision", "december"] },
    ];
    const left = [
      { item: "P1", tokens: ["highest", "temperature", "nyc", "today"] },
      { item: "P2", tokens: ["btc", "december"] },
    ];
    const idf = idfTable([...left, ...right].map((d) => d.tokens));
    expect(
      pairByTokens(left, right, idf, { minScore: 0.5, minMargin: 0.05 }),
    ).toEqual([]);
  });

  it("assigns one to one from the highest score down", () => {
    const right = [
      { item: "K-DEC", tokens: ["fed", "decision", "december", "2026"] },
      { item: "K-JAN", tokens: ["fed", "decision", "january", "2027"] },
    ];
    const left = [
      { item: "P-DEC", tokens: ["fed", "decision", "december"] },
      { item: "P-FED", tokens: ["fed", "decision"] },
      { item: "P-JAN", tokens: ["fed", "decision", "january"] },
    ];
    const idf = idfTable([...left, ...right].map((d) => d.tokens));
    const pairs = pairByTokens(left, right, idf, {
      minScore: 0.3,
      minMargin: 0.05,
    });
    expect(pairs.map((p) => [p.a, p.b])).toEqual([
      ["P-DEC", "K-DEC"],
      ["P-JAN", "K-JAN"],
    ]);
    expect(pairs[0].score).toBeGreaterThan(pairs[0].runnerUp);
  });
});

describe("templateTokens", () => {
  it("needs two lists; with two, it is what both share", () => {
    expect([...templateTokens([["a", "b"]])]).toEqual([]);
    expect([
      ...templateTokens([
        ["win", "lakers"],
        ["win", "celtics"],
      ]),
    ]).toEqual(["win"]);
    expect(
      [
        ...templateTokens([
          ["x", "win"],
          ["y", "win"],
          ["z", "win"],
          ["z", "lose"],
          ["w", "win"],
        ]),
      ].sort(),
    ).toEqual(["win"]);
  });
});

describe("pmEventsFromRows", () => {
  it("groups by event, skips short windows and closed books, splits two-outcome markets into two legs", () => {
    const events = pmEventsFromRows([
      row({
        eventSlug: "nyc",
        eventTitle: "NYC Mayor",
        title: "Will Mamdani win?",
        vol24: 500,
      }),
      row({
        eventSlug: "nyc",
        eventTitle: "NYC Mayor",
        title: "Will Cuomo win?",
        vol24: 300,
      }),
      row({
        eventSlug: "game",
        eventTitle: "Lakers vs. Celtics",
        title: "Lakers vs. Celtics",
        outcome0: "Lakers",
        outcome1: "Celtics",
        bid: null,
        ask: null,
        price: 0.6,
        vol24: 2_000,
      }),
      row({
        eventSlug: "btc-updown-5m-1",
        eventTitle: "BTC up?",
        shortWindow: true,
        vol24: 9_999,
      }),
      row({
        eventSlug: "halted",
        eventTitle: "Halted",
        accepting: false,
        vol24: 9_999,
      }),
      row({
        eventSlug: null,
        eventTitle: null,
        title: "Lone market?",
        vol24: 10,
      }),
    ]);
    expect(events.map((e) => [e.key, e.title, e.vol24, e.markets])).toEqual([
      ["game", "Lakers vs. Celtics", 2_000, 1],
      ["nyc", "NYC Mayor", 800, 2],
      [expect.stringMatching(/^m:0x/), "Lone market?", 10, 1],
    ]);
    const game = events[0].legs.map((l) => [l.label, l.mid, l.twoSided]);
    expect(game[0]).toEqual(["Lakers", 0.6, false]);
    expect(game[1][0]).toBe("Celtics");
    expect(game[1][1]).toBeCloseTo(0.4, 10);
    expect(events[1].legs.map((l) => [l.label, l.mid, l.twoSided])).toEqual([
      ["Will Mamdani win?", 0.5, true],
      ["Will Cuomo win?", 0.5, true],
    ]);
  });
});

describe("pairEvents", () => {
  it("prefers the Kalshi event with the same month and ignores multivariate events", () => {
    const pm = pmEventsFromRows([
      row({ eventSlug: "fed-dec", eventTitle: "Fed decision in December?" }),
      row({ eventSlug: "nyc", eventTitle: "New York City Mayoral Election" }),
    ]);
    const kalshi = [
      kEvent("KXFEDDECISION-26DEC", "Fed decision in Dec 2026?"),
      kEvent("KXFEDDECISION-27JAN", "Fed decision in Jan 2027?"),
      kEvent("KXMVENYC-1", "NYC mayor election", { multivariate: true }),
      kEvent("KXHIGHNY-26NOV12", "Highest temperature in NYC today?"),
    ];
    const pairs = pairEvents(pm, kalshi);
    expect(pairs.map((p) => [p.a.key, p.b.eventTicker])).toEqual([
      ["fed-dec", "KXFEDDECISION-26DEC"],
    ]);
  });
});

describe("pairLegs", () => {
  const nyc: PmEvent = pmEventsFromRows([
    row({
      eventSlug: "nyc",
      eventTitle: "NYC Mayor 2029",
      title: "Will Zohran Mamdani win the 2029 NYC mayoral election?",
      bid: 0.7,
      ask: 0.72,
    }),
    row({
      eventSlug: "nyc",
      eventTitle: "NYC Mayor 2029",
      title: "Will Andrew Cuomo win the 2029 NYC mayoral election?",
      bid: 0.1,
      ask: 0.12,
    }),
    row({
      eventSlug: "nyc",
      eventTitle: "NYC Mayor 2029",
      title: "Will Curtis Sliwa win the 2029 NYC mayoral election?",
      bid: 0.03,
      ask: 0.05,
    }),
  ])[0];
  const kNyc = kEvent("KXMAYORNYC-29", "NYC Mayor election", {
    subTitle: "2029",
  });

  it("matches outcomes by what is left after the template and the shared title words", () => {
    const legs = pairLegs(
      nyc,
      kNyc,
      [
        kMarket("KXMAYORNYC-29-ZM", "Zohran Mamdani", {
          yesBid: 0.73,
          yesAsk: 0.75,
        }),
        kMarket("KXMAYORNYC-29-AC", "Andrew Cuomo", {
          yesBid: 0.09,
          yesAsk: 0.11,
        }),
        kMarket("KXMAYORNYC-29-EA", "Eric Adams", {
          yesBid: 0.01,
          yesAsk: 0.02,
        }),
        kMarket("KXMAYORNYC-29-CS", "Curtis Sliwa", { status: "closed" }),
      ],
      0.8,
    );
    expect(legs.map((l) => [l.kalshi.ticker, l.single])).toEqual([
      ["KXMAYORNYC-29-ZM", false],
      ["KXMAYORNYC-29-AC", false],
    ]);
    expect(legs[0].gap).toBeCloseTo(0.03, 10);
    expect(legs[1].gap).toBeCloseTo(-0.01, 10);
    expect(legs.every((l) => l.bothTwoSided)).toBe(true);
  });

  it("pairs a lone market on each side directly, with the event score", () => {
    const pm = pmEventsFromRows([
      row({
        eventSlug: "r",
        eventTitle: "Recession in 2026?",
        title: "US recession in 2026?",
        bid: null,
        ask: null,
        price: 0.2,
      }),
    ])[0];
    const legs = pairLegs(
      pm,
      kEvent("KXRECSSNBER-26", "Recession in 2026?"),
      [kMarket("KXRECSSNBER-26-Y", "Yes", { yesBid: null })],
      0.9,
    );
    expect(legs).toHaveLength(1);
    expect([
      legs[0].single,
      legs[0].score,
      legs[0].pmMid,
      legs[0].kalshiMid,
      legs[0].bothTwoSided,
    ]).toEqual([true, 0.9, 0.2, 0.41, false]);
    expect(pairLegs(pm, kEvent("KX-1", "x"), [], 0.9)).toEqual([]);
  });
});

describe("gapStats", () => {
  const leg = (gap: number | null) => ({ gap }) as LegPair;
  it("takes the median of absolute gaps and counts the 5 / 10 / 25 point bands", () => {
    expect(gapStats([leg(0.05), leg(-0.1), leg(0.3), leg(null)])).toEqual({
      n: 3,
      medianAbs: 0.1,
      within5: 1,
      within10: 2,
      over25: 1,
    });
    expect(gapStats([leg(0.01), leg(-0.03)]).medianAbs).toBeCloseTo(0.02, 10);
    expect(gapStats([])).toEqual({
      n: 0,
      medianAbs: null,
      within5: 0,
      within10: 0,
      over25: 0,
    });
  });
});
