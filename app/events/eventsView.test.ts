import { describe, expect, it } from "vitest";
import type { EventRow, EventSum } from "../../lib/eventsBoard";
import { FILTER_CAT_OTHER } from "../../lib/siteFilterRules";
import {
  DEFAULT_EVENT_SORT,
  DEFAULT_EVENTS_QUERY,
  eventCategoryOptions,
  eventsKpis,
  eventsQueryEntries,
  filterEvents,
  parseEventsQuery,
} from "./eventsView";

const cid = (n: number): string => `0x${n.toString(16).padStart(64, "0")}`;

const sum = (over: Partial<EventSum> = {}): EventSum => ({
  markets: 4,
  quoted: 4,
  inactive: 0,
  augmented: false,
  ask: 1.01,
  bid: 0.99,
  feeAsk: 0,
  feeBid: 0,
  readAt: 0,
  ...over,
});

const ev = (slug: string, over: Partial<EventRow> = {}): EventRow => ({
  slug,
  title: `Event ${slug}`,
  category: "Politics",
  subcategory: null,
  negRisk: false,
  listed: 1,
  markets: 1,
  cids: [cid(1)],
  hay: `event ${slug}\n${slug}`,
  vol24: 1000,
  oi: 500,
  liq: 200,
  endTs: null,
  lead: null,
  sum: null,
  ...over,
});

const ALL = { cat: null, watch: null };
const LAL = `0xabcd${"1".repeat(60)}`;
const BOS = `0xbeef${"2".repeat(60)}`;

describe("filterEvents", () => {
  const rows = [
    ev("fed", { hay: "fed decision in december\nfed\n25 bps decrease" }),
    ev("nba", {
      category: "Sports",
      cids: [LAL, BOS],
      hay: "lakers vs. celtics\nnba-lal-bos",
    }),
    ev("misc", { category: null, cids: [cid(9)] }),
  ];

  it("品类:gamma 的品类名,或「其他」(没有品类的)", () => {
    expect(
      filterEvents(rows, "", { cat: "Sports", watch: null }).map((e) => e.slug),
    ).toEqual(["nba"]);
    expect(
      filterEvents(rows, "", { cat: FILTER_CAT_OTHER, watch: null }).map(
        (e) => e.slug,
      ),
    ).toEqual(["misc"]);
  });

  it("自选:表里有一个自选的市场就算", () => {
    const watch = new Set([BOS]);
    expect(
      filterEvents(rows, "", { cat: null, watch }).map((e) => e.slug),
    ).toEqual(["nba"]);
    expect(filterEvents(rows, "", { cat: null, watch: new Set() })).toEqual([]);
  });

  it("搜索词:每个词都要出现,不分大小写;0x 开头的半截可以是市场 id 的开头", () => {
    expect(filterEvents(rows, "  BPS   fed ", ALL).map((e) => e.slug)).toEqual([
      "fed",
    ]);
    expect(filterEvents(rows, "celtics fed", ALL)).toEqual([]);
    expect(filterEvents(rows, "0xBEEF22", ALL).map((e) => e.slug)).toEqual([
      "nba",
    ]);
    // 不是 0x 开头的十六进制不拿去对 id(id 里碰巧有这几个字母)。
    expect(filterEvents(rows, "000000", ALL)).toEqual([]);
  });
});

describe("eventCategoryOptions", () => {
  it("每个品类几个事件,按 24h 成交合计从大到小", () => {
    expect(
      eventCategoryOptions([
        ev("a", { category: "Sports", vol24: 100 }),
        ev("b", { category: "Sports", vol24: 100 }),
        ev("c", { category: "Crypto", vol24: 500 }),
        ev("d", { category: null, vol24: null }),
      ]),
    ).toEqual([
      { key: "Crypto", markets: 1 },
      { key: "Sports", markets: 2 },
      { key: FILTER_CAT_OTHER, markets: 1 },
    ]);
  });
});

describe("eventsKpis", () => {
  it("合计只加有读数的;偏离按扣费后算,只数还剩正的", () => {
    const k = eventsKpis([
      ev("a", { vol24: 100, oi: null }),
      ev("b", {
        negRisk: true,
        vol24: 300,
        oi: 50,
        sum: sum({ ask: 0.97, feeAsk: 0.004 }),
      }),
      ev("c", { negRisk: true, vol24: null, sum: sum() }),
      ev("d", {
        negRisk: true,
        sum: sum({ ask: null, feeAsk: null, bid: 0.5, feeBid: null }),
      }),
    ]);
    expect(k).toMatchObject({
      events: 4,
      negRisk: 3,
      vol24: 1400,
      oi: 1050,
      oiEvents: 3,
      sums: 3,
      edged: 1,
    });
    expect(k.bestEdge).toBeCloseTo(0.026, 10);
  });

  it("什么都没有:合计是 null,不是 0", () => {
    expect(eventsKpis([ev("a", { vol24: null, oi: null })])).toMatchObject({
      vol24: null,
      oi: null,
      oiEvents: 0,
      sums: 0,
      bestEdge: null,
    });
  });
});

describe("地址栏", () => {
  it("认不出来的回到默认;搜索词最长 80 个字", () => {
    expect(parseEventsQuery("")).toEqual(DEFAULT_EVENTS_QUERY);
    expect(parseEventsQuery("?sort=nope&dir=asc")).toEqual(
      DEFAULT_EVENTS_QUERY,
    );
    expect(parseEventsQuery("?q=%20fed%20&sort=edge&dir=asc")).toEqual({
      q: "fed",
      sort: { key: "edge", dir: "asc" },
    });
    expect(parseEventsQuery(`?q=${"x".repeat(200)}`).q).toHaveLength(80);
  });

  it("等于默认的不写", () => {
    expect(eventsQueryEntries(DEFAULT_EVENTS_QUERY)).toEqual([
      ["q", null],
      ["sort", null],
      ["dir", null],
    ]);
    expect(
      eventsQueryEntries({ q: "", sort: { ...DEFAULT_EVENT_SORT } }),
    ).toEqual([
      ["q", null],
      ["sort", null],
      ["dir", null],
    ]);
    expect(
      eventsQueryEntries({ q: " fed ", sort: { key: "vol24", dir: "asc" } }),
    ).toEqual([
      ["q", "fed"],
      ["sort", "vol24"],
      ["dir", "asc"],
    ]);
    expect(
      eventsQueryEntries({ q: "", sort: { key: "edge", dir: "desc" } }),
    ).toEqual([
      ["q", null],
      ["sort", "edge"],
      ["dir", null],
    ]);
  });
});
