import { describe, expect, it } from "vitest";
import type { KalshiEvent, KalshiMarket } from "./kalshi";
import {
  direction,
  distinctLegs,
  eventMaxPosting,
  gapStats,
  idfTable,
  kalshiEventIndex,
  kalshiEventTokens,
  legFacts,
  legsAgree,
  pairByTokens,
  pairEvents,
  pairEventsAsync,
  pairLegs,
  pmEventsFromRows,
  pmSideMid,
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
    expect(titleTokens("Cut >25bps")).toEqual(["cut", "over", "25", "bps"]);
    expect(titleTokens("25 bps decrease")).toEqual(["25", "bps", "cut"]);
    // 利率两个字是虚词,去掉复数以后也认得出
    expect(
      titleTokens("Will the Fed cut interest rates by 25 bps in December?"),
    ).toEqual(["fed", "cut", "25", "bps", "december"]);
    // 「D.C.」不能拆成两个单字母丢掉(门 C 实测配错过全国的事件)
    expect(titleTokens("Washington D.C. electoral votes")).toEqual([
      "washington",
      "dc",
      "electoral",
      "vote",
    ]);
    expect(titleTokens("District of Columbia")).toEqual(["dc"]);
    expect(titleTokens("Draw")).toEqual(["tie"]);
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
    expect(events[0].legs.map((l) => [l.side, l.kind, l.market])).toEqual([
      [0, "outcome", "Lakers vs. Celtics"],
      [1, "outcome", "Lakers vs. Celtics"],
    ]);
    expect(events[1].legs.map((l) => [l.side, l.kind])).toEqual([
      [0, "question"],
      [0, "question"],
    ]);
  });
});

describe("pmSideMid", () => {
  it("takes the book mid when both sides quote, else the displayed price, else the last trade; side 1 is one minus", () => {
    const book = { bid: 0.6, ask: 0.62, price: 0.5, lastTrade: 0.4 };
    expect(pmSideMid(book, 0).mid).toBeCloseTo(0.61, 10);
    expect(pmSideMid(book, 1).mid).toBeCloseTo(0.39, 10);
    expect(pmSideMid(book, 0).twoSided).toBe(true);
    // 卖一是 1(没人挂卖单)不算两边都有
    expect(pmSideMid({ ...book, ask: 1 }, 0)).toEqual({
      mid: 0.5,
      twoSided: false,
    });
    expect(
      pmSideMid({ bid: null, ask: null, price: null, lastTrade: 0.4 }, 0).mid,
    ).toBe(0.4);
    expect(
      pmSideMid({ bid: null, ask: null, price: null, lastTrade: null }, 1),
    ).toEqual({ mid: null, twoSided: false });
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

  it("the engine's chunked version pairs the same, skipping words most titles share only when looking for candidates", async () => {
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
    let pauses = 0;
    const ix = await kalshiEventIndex(
      kalshi.map((item) => ({ item, tokens: kalshiEventTokens(item) })),
      async () => {
        pauses++;
      },
    );
    expect(ix.right.map((d) => d.item.eventTicker)).not.toContain("KXMVENYC-1");
    const pairs = await pairEventsAsync(pm, ix, async () => {
      pauses++;
    });
    expect(pairs.map((p) => [p.a.key, p.b.eventTicker])).toEqual([
      ["fed-dec", "KXFEDDECISION-26DEC"],
    ]);
    expect(pauses).toBeGreaterThan(0);
    expect(eventMaxPosting(3)).toBe(200);
    expect(eventMaxPosting(40_000)).toBe(400);
  });

  it("a word in more titles than maxPosting does not bring in candidates, but still counts in the score", () => {
    const right = [
      { item: "K1", tokens: ["common", "alpha"] },
      { item: "K2", tokens: ["common", "beta"] },
      { item: "K3", tokens: ["common", "gamma"] },
    ];
    const idf = idfTable(right.map((d) => d.tokens));
    const opts = { minScore: 0.1, minMargin: 0.05 };
    // 只靠 common 沾边:跳过它就没有候选
    expect(
      pairByTokens([{ item: "P", tokens: ["common"] }], right, idf, {
        ...opts,
        maxPosting: 2,
      }),
    ).toEqual([]);
    const both = pairByTokens(
      [{ item: "P", tokens: ["common", "alpha"] }],
      right,
      idf,
      { ...opts, maxPosting: 2 },
    );
    expect(both.map((p) => p.b)).toEqual(["K1"]);
    expect(both[0].score).toBeCloseTo(1, 10);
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

  it("keeps matchup names: two named outcomes are not cut by the words both event titles share", () => {
    const ufc = pmEventsFromRows([
      row({
        eventSlug: "ufc",
        eventTitle: "UFC 322: Jack Della Maddalena vs. Islam Makhachev",
        title: "UFC 322: Della Maddalena vs. Makhachev",
        outcome0: "Jack Della Maddalena",
        outcome1: "Islam Makhachev",
        bid: 0.3,
        ask: 0.32,
      }),
    ])[0];
    const legs = pairLegs(
      ufc,
      kEvent("KXUFCFIGHT-25NOV15JDMIM", "Della Maddalena vs Makhachev"),
      [
        kMarket("KXUFCFIGHT-25NOV15JDMIM-JDM", "Jack Della Maddalena", {
          yesBid: 0.31,
          yesAsk: 0.33,
        }),
        kMarket("KXUFCFIGHT-25NOV15JDMIM-IM", "Islam Makhachev", {
          yesBid: 0.67,
          yesAsk: 0.69,
        }),
      ],
      0.7,
    );
    expect(legs.map((l) => [l.pm.side, l.kalshi.ticker])).toEqual([
      [0, "KXUFCFIGHT-25NOV15JDMIM-JDM"],
      [1, "KXUFCFIGHT-25NOV15JDMIM-IM"],
    ]);
    expect(legs[0].gap).toBeCloseTo(0.01, 10);
    expect(legs[1].pmMid).toBeCloseTo(0.69, 10);
  });

  it("a lone Yes/No question drops the shared title words and Kalshi's template, so it lands on one band", () => {
    const fed = pmEventsFromRows([
      row({
        eventSlug: "fed",
        eventTitle: "Fed decision in December?",
        title: "Will the Fed cut rates by 25 bps in December?",
      }),
    ])[0];
    const legs = pairLegs(
      fed,
      kEvent("KXFEDDECISION-26DEC", "Fed decision in Dec 2026"),
      [
        kMarket("KXFEDDECISION-26DEC-C26", "Cut >25bps"),
        kMarket("KXFEDDECISION-26DEC-C25", "Cut 25bps"),
        kMarket("KXFEDDECISION-26DEC-H0", "Hold"),
        kMarket("KXFEDDECISION-26DEC-H25", "Hike 25bps"),
      ],
      0.8,
    );
    expect(legs.map((l) => l.kalshi.ticker)).toEqual([
      "KXFEDDECISION-26DEC-C25",
    ]);
  });

  it("several Fed bands each find theirs; a band whose words are all template is left alone", () => {
    const fed = pmEventsFromRows(
      [
        "Fed decreases interest rates by 50+ bps after December 2026 meeting?",
        "Fed decreases interest rates by 25 bps after December 2026 meeting?",
        "No change in Fed interest rates after December 2026 meeting?",
        "Fed increases interest rates by 25+ bps after December 2026 meeting?",
      ].map((title) =>
        row({
          eventSlug: "fed",
          eventTitle: "Fed decision in December?",
          title,
        }),
      ),
    )[0];
    const legs = pairLegs(
      fed,
      kEvent("KXFEDDECISION-26DEC", "Fed decision in Dec 2026"),
      [
        kMarket("KXFEDDECISION-26DEC-C26", "Cut >25bps"),
        kMarket("KXFEDDECISION-26DEC-C25", "Cut 25bps"),
        kMarket("KXFEDDECISION-26DEC-H0", "Hold"),
        kMarket("KXFEDDECISION-26DEC-H25", "Hike 25bps"),
        kMarket("KXFEDDECISION-26DEC-H26", "Hike >25bps"),
      ],
      0.8,
    );
    const byLabel = new Map(legs.map((l) => [l.pm.label, l.kalshi.ticker]));
    expect(
      byLabel.get(
        "Fed decreases interest rates by 25 bps after December 2026 meeting?",
      ),
    ).toBe("KXFEDDECISION-26DEC-C25");
    expect(
      byLabel.get(
        "No change in Fed interest rates after December 2026 meeting?",
      ),
    ).toBe("KXFEDDECISION-26DEC-H0");
    // 「50+」只剩一个 50,和哪一档都不够像
    expect(
      byLabel.has(
        "Fed decreases interest rates by 50+ bps after December 2026 meeting?",
      ),
    ).toBe(false);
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

  const usd = (k: number) => `$${k},000`;
  const kBtc = kEvent(
    "KXBTCD-26NOV1317",
    "Bitcoin price on Nov 13, 2026 at 5pm EST?",
    { mutuallyExclusive: false },
  );
  const strikes = [68, 70, 72].map((k) =>
    kMarket(`KXBTCD-26NOV1317-T${k}`, `${usd(k)} or above`),
  );
  const btc = (titles: string[]) =>
    pmEventsFromRows(
      titles.map((title) =>
        row({
          eventSlug: "btc",
          eventTitle: "Bitcoin price on November 13?",
          title,
        }),
      ),
    )[0];

  it("needs every number a leg has of its own in the other name, so a price band never matches a threshold", () => {
    // 区间对门槛:都带 68,000,问的却不是一件事
    const ranges = btc(
      [
        [62, 64],
        [64, 66],
        [66, 68],
      ].map(
        ([lo, hi]) =>
          `Will the price of Bitcoin be between ${usd(lo)} and ${usd(hi)} on November 13?`,
      ),
    );
    expect(pairLegs(ranges, kBtc, strikes, 0.8)).toEqual([]);
    // 门槛对门槛:各配各的
    const above = btc(
      [68, 70, 72].map(
        (k) => `Will the price of Bitcoin be above ${usd(k)} on November 13?`,
      ),
    );
    expect(
      pairLegs(above, kBtc, strikes, 0.8).map((l) => [
        l.pm.label.match(/\$[\d,]+/)?.[0],
        l.kalshi.ticker,
        l.score,
      ]),
    ).toEqual([
      ["$68,000", "KXBTCD-26NOV1317-T68", 1],
      ["$70,000", "KXBTCD-26NOV1317-T70", 1],
      ["$72,000", "KXBTCD-26NOV1317-T72", 1],
    ]);
  });

  it("pairs a lone market on each side only when their numbers overlap", () => {
    const pm = pmEventsFromRows([
      row({
        eventSlug: "b",
        eventTitle: "Bitcoin above $100k on December 31?",
        title: "Will Bitcoin be above $100,000 on December 31?",
      }),
    ])[0];
    const kYear = kEvent("KXBTCY-26", "Bitcoin price at the end of 2026");
    const lone = (label: string) =>
      pairLegs(pm, kYear, [kMarket("KXBTCY-26-X", label)], 0.8).length;
    expect(lone("Above $95,000")).toBe(0);
    // 问题里多一个日期没关系
    expect(lone("Above $100,000")).toBe(1);
    expect(lone("Yes")).toBe(1);
    // 方向相反的不配
    expect(lone("Below $100,000")).toBe(0);
  });

  it("never pairs opposite directions: below a price is not that price or above", () => {
    // PR #114 上第二轮真跑:「less than $68,000」配到了「$68,000 or above」,差了 98¢
    const bands = btc([
      `Will the price of Bitcoin be less than ${usd(68)} on November 13?`,
      `Will the price of Bitcoin be between ${usd(68)} and ${usd(70)} on November 13?`,
      `Will the price of Bitcoin be between ${usd(70)} and ${usd(72)} on November 13?`,
      `Will the price of Bitcoin be greater than ${usd(72)} on November 13?`,
    ]);
    const wide = [64, 66, 68, 70, 72, 74, 76].map((k) =>
      kMarket(`KXBTCD-26NOV1317-T${k}`, `${usd(k)} or above`),
    );
    expect(
      pairLegs(bands, kBtc, wide, 0.8).map((l) => [
        l.pm.label.match(/less|between|greater/)?.[0],
        l.kalshi.ticker,
      ]),
    ).toEqual([["greater", "KXBTCD-26NOV1317-T72"]]);
    // Polymarket 一边只剩这一个问题时也一样
    const below = btc([
      `Will the price of Bitcoin be less than ${usd(68)} on November 13?`,
    ]);
    expect(pairLegs(below, kBtc, wide, 0.8)).toEqual([]);
    expect(pairLegs(below, kBtc, wide.slice(2, 3), 0.8)).toEqual([]);
  });

  it("numbers the template took off one side still have to be in its name", () => {
    // PR #114 上第二轮真跑:「by November 30」配到了「Before Nov 1, 2027」(差 49¢):
    // Kalshi 那边每一档都有「1」、大多数有「2027」,当模板去掉之后只剩「november」
    const title = "Strait of Hormuz traffic returns to normal by...?";
    const hz = (dates: string[]) =>
      pmEventsFromRows(
        dates.map((d) =>
          row({
            eventSlug: "hz",
            eventTitle: title,
            title: `Strait of Hormuz traffic returns to normal by ${d}?`,
          }),
        ),
      )[0];
    const kHz = kEvent(
      "KXHORMUZNORM-26MAR17",
      "When will Strait of Hormuz traffic return to normal?",
    );
    const before = [
      "Dec 1, 2026",
      "Jan 1, 2027",
      "Mar 1, 2027",
      "Jul 1, 2027",
      "Nov 1, 2027",
    ].map((d, i) => kMarket(`KXHORMUZNORM-26MAR17-B${i}`, `Before ${d}`));
    expect(
      pairLegs(hz(["November 30", "December 31"]), kHz, before, 0.8),
    ).toEqual([]);
    expect(pairLegs(hz(["November 30"]), kHz, before, 0.8)).toEqual([]);
  });
});

describe("direction and legsAgree", () => {
  it("read up and down words; refuse opposite directions and numbers the other name does not carry", () => {
    const dir = (s: string) => direction(titleTokens(s));
    expect([
      dir("$68,000 or above"),
      dir("Will the price of Bitcoin be less than $68,000 on November 13?"),
      dir("Cut >25bps"),
      dir(
        "Will the highest temperature in London be 46°F or below on November 11?",
      ),
      dir("At least 50%"),
      dir("More or less"),
      dir("Hold"),
    ]).toEqual([1, -1, 1, -1, 1, 0, 0]);
    const f = (raw: string[], kept: string[] = raw) => legFacts(raw, kept);
    // 方向相反
    expect(legsAgree(f(["less", "68000"]), f(["68000", "above"]))).toBe(false);
    // 区间对门槛
    expect(
      legsAgree(
        f(["66000", "68000", "13"], ["66000", "68000"]),
        f(["68000", "above"], ["68000"]),
      ),
    ).toBe(false);
    // 模板去掉了 Kalshi 那边的数字也躲不过
    expect(
      legsAgree(
        f(["november", "30"]),
        f(["november", "1", "2027"], ["november"]),
      ),
    ).toBe(false);
    // Kalshi 那一档的数字是模板,Polymarket 自己的数字在它名字里就行
    expect(
      legsAgree(
        f(["cut", "25", "2026"], ["cut", "25"]),
        f(["cut", "25", "bps"], ["cut"]),
      ),
    ).toBe(true);
    // 只有一边名字里有数字
    expect(legsAgree(f(["hold", "2026"], ["hold"]), f(["hold"]))).toBe(true);
    // lone:问题里多一个日期没关系,Kalshi 那一档自己的数字还是要在问题里
    const q = f(["above", "100000", "december", "31"]);
    expect(legsAgree(q, f(["above", "100000"]), true)).toBe(true);
    expect(legsAgree(q, f(["above", "95000"]), true)).toBe(false);
    expect(legsAgree(q, f(["above", "100000"]))).toBe(false);
  });
});

describe("distinctLegs", () => {
  it("of legs with the same name keeps the one whose market reads most like the event, and none on a tie", () => {
    const lol = pmEventsFromRows([
      row({
        eventSlug: "lol",
        eventTitle: "LoL: T1 vs Gen.G (BO5) - Worlds Final",
        title: "LoL: T1 vs Gen.G - Game 1 Winner",
        outcome0: "T1",
        outcome1: "Gen.G",
        bid: 0.5,
        ask: 0.52,
      }),
      row({
        eventSlug: "lol",
        eventTitle: "LoL: T1 vs Gen.G (BO5) - Worlds Final",
        title: "LoL: T1 vs Gen.G (BO5) - Worlds Final",
        outcome0: "T1",
        outcome1: "Gen.G",
        bid: 0.55,
        ask: 0.57,
      }),
    ])[0];
    const legs = distinctLegs(lol);
    expect(legs.map((l) => [l.label, l.market])).toEqual([
      ["T1", "LoL: T1 vs Gen.G (BO5) - Worlds Final"],
      ["Gen.G", "LoL: T1 vs Gen.G (BO5) - Worlds Final"],
    ]);
    const paired = pairLegs(
      lol,
      kEvent("KXLOLGAME-25NOV09T1GEN", "T1 vs Gen.G"),
      [
        kMarket("KXLOLGAME-25NOV09T1GEN-T1", "T1"),
        kMarket("KXLOLGAME-25NOV09T1GEN-GEN", "Gen.G"),
      ],
      0.7,
    );
    expect(paired.map((l) => l.pmMid)).toEqual([0.56, expect.any(Number)]);

    const tie = pmEventsFromRows([
      row({
        eventSlug: "g",
        eventTitle: "Lakers vs. Celtics",
        title: "Spread: Lakers (-3.5)",
        outcome0: "Lakers",
        outcome1: "Celtics",
      }),
      row({
        eventSlug: "g",
        eventTitle: "Lakers vs. Celtics",
        title: "Spread: Lakers (-4.5)",
        outcome0: "Lakers",
        outcome1: "Celtics",
      }),
    ])[0];
    expect(distinctLegs(tie)).toEqual([]);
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
