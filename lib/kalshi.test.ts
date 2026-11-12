import { describe, expect, it } from "vitest";
import {
  KALSHI_API,
  KALSHI_API_ALT,
  fetchKalshiEvents,
  fetchKalshiEventsByTicker,
  fetchKalshiMarkets,
  fetchKalshiStatus,
  kalshiCount,
  kalshiMid,
  kalshiPrice,
  kalshiUrl,
  parseKalshiEvent,
  parseKalshiMarket,
  readKalshiPage,
  type KalshiFetcher,
} from "./kalshi";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const eventRow = (ticker: string, over: Record<string, unknown> = {}) => ({
  event_ticker: ticker,
  series_ticker: ticker.split("-")[0],
  title: `Event ${ticker}`,
  sub_title: "In 2026",
  mutually_exclusive: true,
  collateral_return_type: "MECNET",
  ...over,
});

const marketRow = (ticker: string, over: Record<string, unknown> = {}) => ({
  ticker,
  event_ticker: ticker.split("-").slice(0, 2).join("-"),
  title: "Will it happen?",
  yes_sub_title: "Option A",
  status: "active",
  close_time: "2026-12-31T23:59:00Z",
  yes_bid_dollars: "0.4100",
  yes_ask_dollars: "0.4300",
  last_price_dollars: "0.4200",
  volume_24h_fp: "1520.00",
  open_interest_fp: "8800.50",
  ...over,
});

/** 记下每个请求的 URL,按顺序回 answers 里的响应。 */
function scripted(answers: (() => Response)[]): {
  fetcher: KalshiFetcher;
  urls: string[];
} {
  const urls: string[] = [];
  let i = 0;
  return {
    urls,
    fetcher: async (url) => {
      urls.push(url);
      const next = answers[Math.min(i++, answers.length - 1)];
      return next();
    },
  };
}

describe("field spellings (dollar strings and fixed-point counts first, old integers second)", () => {
  it("reads prices from *_dollars, then from integer cents, and keeps out-of-range values null", () => {
    expect(kalshiPrice({ yes_bid_dollars: "0.5600" }, "yes_bid")).toEqual({
      value: 0.56,
      units: "dollars",
    });
    expect(kalshiPrice({ yes_bid: 56 }, "yes_bid")).toEqual({
      value: 0.56,
      units: "cents",
    });
    // 两种都有时认美元字符串
    expect(
      kalshiPrice({ yes_bid_dollars: "0.5", yes_bid: 99 }, "yes_bid").value,
    ).toBe(0.5);
    expect(kalshiPrice({ yes_bid_dollars: "1.25" }, "yes_bid")).toEqual({
      value: null,
      units: "dollars",
    });
    expect(kalshiPrice({ yes_bid: 140 }, "yes_bid")).toEqual({
      value: null,
      units: "cents",
    });
    expect(kalshiPrice({ yes_bid_dollars: "abc" }, "yes_bid")).toEqual({
      value: null,
      units: null,
    });
    expect(kalshiPrice({}, "yes_bid")).toEqual({ value: null, units: null });
  });

  it("reads counts from *_fp, then from integers; negative is unknown", () => {
    expect(kalshiCount({ volume_24h_fp: "10.00" }, "volume_24h")).toBe(10);
    expect(kalshiCount({ volume_24h: 7 }, "volume_24h")).toBe(7);
    expect(kalshiCount({ volume_24h_fp: "-1" }, "volume_24h")).toBeNull();
    expect(kalshiCount({}, "volume_24h")).toBeNull();
  });
});

describe("parseKalshiEvent / parseKalshiMarket", () => {
  it("needs a ticker and a title, flags multivariate tickers, reads strike_date", () => {
    expect(
      parseKalshiEvent(
        eventRow("KXFED-26DEC", { strike_date: "2026-12-10T19:00:00Z" }),
      ),
    ).toEqual({
      eventTicker: "KXFED-26DEC",
      seriesTicker: "KXFED",
      title: "Event KXFED-26DEC",
      subTitle: "In 2026",
      category: null,
      mutuallyExclusive: true,
      strikeTs: Date.parse("2026-12-10T19:00:00Z") / 1000,
      multivariate: false,
    });
    expect(parseKalshiEvent(eventRow("KXMVESPORTS-1"))?.multivariate).toBe(
      true,
    );
    expect(parseKalshiEvent({ event_ticker: "KX-1" })).toBeNull();
    expect(parseKalshiEvent({ title: "No ticker" })).toBeNull();
    expect(parseKalshiEvent(["not", "a", "row"])).toBeNull();
    // 空串当成没有
    expect(
      parseKalshiEvent(eventRow("KX-2", { sub_title: "" }))?.subTitle,
    ).toBeNull();
  });

  it("reads a 2026-shaped market row (dollar strings, fixed-point counts)", () => {
    expect(parseKalshiMarket(marketRow("KXA-26-A"))).toEqual({
      ticker: "KXA-26-A",
      eventTicker: "KXA-26",
      title: "Will it happen?",
      yesSubTitle: "Option A",
      status: "active",
      closeTs: Date.parse("2026-12-31T23:59:00Z") / 1000,
      yesBid: 0.41,
      yesAsk: 0.43,
      lastPrice: 0.42,
      volume24h: 1520,
      openInterest: 8800.5,
      priceUnits: "dollars",
    });
  });

  it("treats a 0 bid or a 1 ask as no quote, and falls back to the deprecated subtitle", () => {
    const m = parseKalshiMarket(
      marketRow("KXA-26-B", {
        yes_bid_dollars: "0.0000",
        yes_ask_dollars: "1.0000",
        yes_sub_title: "",
        subtitle: "Option B",
      }),
    )!;
    expect([m.yesBid, m.yesAsk, m.yesSubTitle]).toEqual([
      null,
      null,
      "Option B",
    ]);
    // 两边都没挂单:中间价退到最新成交
    expect(kalshiMid(m)).toBe(0.42);
    expect(kalshiMid(parseKalshiMarket(marketRow("KXA-26-C"))!)).toBeCloseTo(
      0.42,
      10,
    );
    expect(parseKalshiMarket({ ticker: "KXA-26-D" })).toBeNull();
  });

  it("still reads the old integer-cent rows", () => {
    const m = parseKalshiMarket({
      ticker: "KXB-1-X",
      event_ticker: "KXB-1",
      yes_bid: 30,
      yes_ask: 34,
      last_price: 33,
      volume_24h: 900,
      open_interest: 120,
    })!;
    expect([
      m.yesBid,
      m.yesAsk,
      m.lastPrice,
      m.volume24h,
      m.openInterest,
      m.priceUnits,
    ]).toEqual([0.3, 0.34, 0.33, 900, 120, "cents"]);
  });
});

describe("readKalshiPage and kalshiUrl", () => {
  it("reads {events|markets, cursor}; an empty cursor is the end; other shapes are null", () => {
    expect(readKalshiPage("events", { events: [1, 2], cursor: "abc" })).toEqual(
      { rows: [1, 2], cursor: "abc" },
    );
    expect(readKalshiPage("events", { events: [], cursor: "" })).toEqual({
      rows: [],
      cursor: null,
    });
    expect(readKalshiPage("markets", { events: [] })).toBeNull();
    expect(readKalshiPage("events", [])).toBeNull();
  });

  it("builds URLs on the recommended host, skipping empty params", () => {
    expect(
      kalshiUrl("/events", { status: "open", limit: 200, cursor: null }),
    ).toBe(`${KALSHI_API}/events?status=open&limit=200`);
    expect(kalshiUrl("/events", { tickers: "A-1,B-2" })).toBe(
      `${KALSHI_API}/events?tickers=A-1%2CB-2`,
    );
    expect(kalshiUrl("/exchange/status", {}, KALSHI_API_ALT)).toBe(
      `${KALSHI_API_ALT}/exchange/status`,
    );
    expect(KALSHI_API).toBe("https://external-api.kalshi.com/trade-api/v2");
  });
});

describe("fetchKalshiStatus", () => {
  it("reads the two booleans and throws on a non-2xx or an unknown shape", async () => {
    const ok = scripted([
      () => json({ exchange_active: true, trading_active: false }),
    ]);
    expect(await fetchKalshiStatus({ fetcher: ok.fetcher })).toEqual({
      exchangeActive: true,
      tradingActive: false,
    });
    expect(ok.urls).toEqual([`${KALSHI_API}/exchange/status`]);
    const down = scripted([() => json({ error: "x" }, 503)]);
    await expect(fetchKalshiStatus({ fetcher: down.fetcher })).rejects.toThrow(
      "kalshi /exchange/status 503",
    );
    const odd = scripted([() => json([true])]);
    await expect(fetchKalshiStatus({ fetcher: odd.fetcher })).rejects.toThrow(
      "形状认不出",
    );
  });
});

describe("fetchKalshiEvents", () => {
  it("follows the cursor to the end, dedupes, and counts unreadable rows", async () => {
    const s = scripted([
      () =>
        json({
          events: [
            eventRow("KXA-1"),
            eventRow("KXB-1"),
            { title: "no ticker" },
          ],
          cursor: "p2",
        }),
      () =>
        json({ events: [eventRow("KXB-1"), eventRow("KXC-1")], cursor: "" }),
    ]);
    const r = await fetchKalshiEvents({ fetcher: s.fetcher, maxPages: 10 });
    expect(r.events.map((e) => e.eventTicker)).toEqual([
      "KXA-1",
      "KXB-1",
      "KXC-1",
    ]);
    expect([r.pages, r.raw, r.unreadable, r.complete, r.stop, r.error]).toEqual(
      [2, 5, 1, true, "end", null],
    );
    expect(r.bytes).toBeGreaterThan(0);
    expect(s.urls).toEqual([
      `${KALSHI_API}/events?status=open&limit=200`,
      `${KALSHI_API}/events?status=open&limit=200&cursor=p2`,
    ]);
  });

  it("stops at the page cap, at the time budget, and on an error, keeping what it read", async () => {
    const endless = () =>
      json({ events: [eventRow(`KX-${Math.random()}`)], cursor: "more" });
    const capped = await fetchKalshiEvents({
      fetcher: scripted([endless]).fetcher,
      maxPages: 3,
    });
    expect([capped.pages, capped.complete, capped.stop]).toEqual([
      3,
      false,
      "pages",
    ]);

    let clock = 0;
    const slow: KalshiFetcher = async () => {
      clock += 20_000;
      return endless();
    };
    const budget = await fetchKalshiEvents({
      fetcher: slow,
      nowMs: () => clock,
      maxPages: 50,
      budgetMs: 50_000,
    });
    expect([budget.pages, budget.stop]).toEqual([3, "budget"]);

    const broken = scripted([endless, () => json({ error: "busy" }, 429)]);
    const partial = await fetchKalshiEvents({
      fetcher: broken.fetcher,
      maxPages: 10,
    });
    expect([
      partial.pages,
      partial.events.length,
      partial.stop,
      partial.error,
    ]).toEqual([1, 1, "error", "kalshi /events 429"]);

    const shape = await fetchKalshiEvents({
      fetcher: scripted([() => json({ data: [] })]).fetcher,
      maxPages: 2,
    });
    expect([shape.pages, shape.stop, shape.error]).toEqual([
      0,
      "error",
      "kalshi /events: 形状认不出",
    ]);
    // 从第一页起就出错:没有能接着翻的游标
    expect(shape.next).toBeNull();
  });

  it("resumes from a cursor, pauses between pages, hands each page over and says where to go on", async () => {
    let n = 0;
    const s = scripted([
      () => json({ events: [eventRow("KXA-1")], cursor: "c2" }),
      () => json({ events: [eventRow("KXB-1")], cursor: "c3" }),
      () => json({ error: "busy" }, 429),
    ]);
    const pages: string[][] = [];
    const r = await fetchKalshiEvents({
      fetcher: s.fetcher,
      maxPages: 10,
      cursor: "c1",
      pause: async () => {
        n++;
      },
      onPage: (events) => pages.push(events.map((e) => e.eventTicker)),
    });
    expect(s.urls).toEqual([
      `${KALSHI_API}/events?status=open&limit=200&cursor=c1`,
      `${KALSHI_API}/events?status=open&limit=200&cursor=c2`,
      `${KALSHI_API}/events?status=open&limit=200&cursor=c3`,
    ]);
    expect(pages).toEqual([["KXA-1"], ["KXB-1"]]);
    // 给了 onPage 就不攒
    expect(r.events).toEqual([]);
    expect([r.pages, r.stop, r.next, n]).toEqual([2, "error", "c3", 2]);

    const capped = await fetchKalshiEvents({
      fetcher: scripted([
        () => json({ events: [eventRow("KXC-1")], cursor: "c9" }),
      ]).fetcher,
      maxPages: 1,
    });
    expect([capped.stop, capped.next]).toEqual(["pages", "c9"]);
    const done = await fetchKalshiEvents({
      fetcher: scripted([() => json({ events: [], cursor: "" })]).fetcher,
      maxPages: 3,
      cursor: "c9",
    });
    expect([done.complete, done.next]).toEqual([true, null]);
  });
});

describe("fetchKalshiMarkets", () => {
  it("reads one event's markets across pages and throws on a non-2xx", async () => {
    const s = scripted([
      () =>
        json({
          markets: [marketRow("KXA-26-A"), { ticker: "no-event" }],
          cursor: "m2",
        }),
      () => json({ markets: [marketRow("KXA-26-B")], cursor: "" }),
    ]);
    const r = await fetchKalshiMarkets("KXA-26", { fetcher: s.fetcher });
    expect(r.markets.map((m) => m.ticker)).toEqual(["KXA-26-A", "KXA-26-B"]);
    expect([r.raw, r.unreadable]).toEqual([3, 1]);
    expect(s.urls[0]).toBe(
      `${KALSHI_API}/markets?event_ticker=KXA-26&limit=200`,
    );
    expect(s.urls[1]).toContain("cursor=m2");
    await expect(
      fetchKalshiMarkets("KXA-26", {
        fetcher: scripted([() => json({}, 404)]).fetcher,
      }),
    ).rejects.toThrow("kalshi /markets 404");
  });
});

describe("fetchKalshiEventsByTicker", () => {
  it("asks for a comma list with nested markets and keeps only the events it asked for", async () => {
    const s = scripted([
      () =>
        json({
          events: [
            {
              ...eventRow("KXA-26"),
              markets: [marketRow("KXA-26-A"), { bad: true }],
            },
            eventRow("KXB-26"),
            eventRow("KXZ-99"),
          ],
          cursor: "",
        }),
    ]);
    const r = await fetchKalshiEventsByTicker(["KXA-26", "KXB-26"], {
      fetcher: s.fetcher,
    });
    expect(s.urls[0]).toBe(
      `${KALSHI_API}/events?tickers=KXA-26%2CKXB-26&with_nested_markets=true&limit=200`,
    );
    expect(
      r.events.map((e) => [
        e.event.eventTicker,
        e.markets?.map((m) => m.ticker) ?? null,
      ]),
    ).toEqual([
      ["KXA-26", ["KXA-26-A"]],
      ["KXB-26", null],
    ]);
    expect([r.raw, r.foreign]).toEqual([3, 1]);
    expect(await fetchKalshiEventsByTicker([], { fetcher: s.fetcher })).toEqual(
      { events: [], raw: 0, foreign: 0, bytes: 0 },
    );
    expect(s.urls).toHaveLength(1);
  });
});
