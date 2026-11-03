import { afterEach, describe, it, expect, vi } from "vitest";
import {
  analyzeTrades,
  fetchRecentTrades,
  type ActivityTrade,
} from "./walletProfile";

const mk = (over: Partial<ActivityTrade> = {}): ActivityTrade => ({
  timestamp: 1000,
  conditionId: "0xc1",
  side: "BUY",
  size: 100,
  usdcSize: 50,
  price: 0.5,
  title: "Market A",
  outcome: "Yes",
  eventSlug: "event-a",
  transactionHash: "0xh",
  ...over,
});

describe("analyzeTrades", () => {
  it("handles an empty window", () => {
    const p = analyzeTrades([]);
    expect(p.tradeCount).toBe(0);
    expect(p.smallBuyShare).toBeNull();
    expect(p.firstTs).toBeNull();
    expect(p.topMarkets).toEqual([]);
  });

  it("buckets BUY trades into price bands (price 1.0 lands in the top band)", () => {
    const p = analyzeTrades([
      mk({ price: 0.05, usdcSize: 100 }),
      mk({ price: 0.55, usdcSize: 200 }),
      mk({ price: 1.0, usdcSize: 300 }),
      mk({ side: "SELL", price: 0.55, usdcSize: 999 }), // sells don't band
    ]);
    expect(p.priceBands[0].buyUsd).toBe(100);
    expect(p.priceBands[5].buyUsd).toBe(200);
    expect(p.priceBands[9].buyUsd).toBe(300);
    expect(p.priceBands.reduce((s, b) => s + b.buyCount, 0)).toBe(3);
  });

  it("computes flow totals, small-buy share, and market focus", () => {
    const p = analyzeTrades([
      mk({ usdcSize: 500 }), // small buy
      mk({ usdcSize: 5000 }), // big buy
      mk({ side: "SELL", usdcSize: 2000 }),
      mk({
        conditionId: "0xc2",
        title: "Market B",
        usdcSize: 800,
        timestamp: 2000,
      }), // small buy
    ]);
    expect(p.buyUsd).toBe(6300);
    expect(p.sellUsd).toBe(2000);
    expect(p.smallBuyShare).toBeCloseTo(2 / 3);
    expect(p.firstTs).toBe(1000);
    expect(p.lastTs).toBe(2000);
    // Market A gross $7.5k > Market B $800.
    expect(p.topMarkets[0].conditionId).toBe("0xc1");
    expect(p.topMarkets[0].netUsd).toBe(3500);
    expect(p.topMarkets[1].conditionId).toBe("0xc2");
  });
});

describe("fetchRecentTrades", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // A /v2/activity TRADE row (snake_case; fields the dossier reads).
  const row = (i: number) => ({
    proxy_wallet: "0xabc",
    timestamp: 1000 + i,
    condition_id: "0xc",
    type: "TRADE",
    side: "BUY",
    size: 1,
    usdc_size: 1,
    price: 0.5,
    token_id: "tok",
    title: "M",
    slug: "m",
    event_slug: "e",
    outcome: "Yes",
    outcome_index: 0,
    transaction_hash: `0x${i}`,
  });
  const body = (rows: unknown[], next: string | null = null) => ({
    data: rows,
    pagination: {
      has_more: next !== null,
      limit: rows.length,
      next_cursor: next,
      offset: 0,
    },
  });
  const okPage = (rows: unknown[], next: string | null = null) => ({
    ok: true,
    json: async () => body(rows, next),
  });
  const param = (url: unknown, name: string) =>
    new URL(String(url)).searchParams.get(name);
  // Route by cursor: the first page has none, later pages carry the
  // previous page's next_cursor.
  const mockByCursor = (pages: Record<string, ReturnType<typeof okPage>>) =>
    vi.fn(async (url: string) => pages[param(url, "cursor") ?? "first"]);

  it("leaves combo (parlay) trades out of the per-market analysis", async () => {
    const combo = {
      ...row(2),
      condition_id: "0x03aa",
      title: "A vs B AND C vs D",
      is_combo: true,
    };
    const plain = { ...row(3), is_combo: false }; // some rows carry the flag false
    vi.stubGlobal(
      "fetch",
      mockByCursor({ first: okPage([combo, row(1), plain]) }),
    );
    const trades = await fetchRecentTrades("0xabc");
    expect(trades.map((t) => t.transactionHash)).toEqual(["0x1", "0x3"]);
  });

  it("maps v2 rows back to the v1 shape, filters malformed rows, and stops on a null cursor", async () => {
    const fetchMock = mockByCursor({ first: okPage([row(1), { bad: true }]) });
    vi.stubGlobal("fetch", fetchMock);
    const trades = await fetchRecentTrades("0xabc");
    expect(trades).toEqual([
      {
        timestamp: 1001,
        conditionId: "0xc",
        side: "BUY",
        size: 1,
        usdcSize: 1,
        price: 0.5,
        title: "M",
        outcome: "Yes",
        eventSlug: "e",
        transactionHash: "0x1",
      },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1); // one page, walk over
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain("data-api.polymarket.com/v2/activity?");
    expect(param(url, "user")).toBe("0xabc");
    expect(param(url, "type")).toBe("TRADE");
    expect(param(url, "sort_by")).toBe("TIMESTAMP");
    expect(param(url, "sort_direction")).toBe("DESC");
    expect(param(url, "start")).toBe("1"); // full history, not the 3-year floor
    expect(param(url, "limit")).toBe("1000"); // /v2/activity max page
    expect(param(url, "offset")).toBeNull(); // v2 answers offset with 400
    expect(param(url, "_cb")).toBeTruthy();
  });

  it("walks a second cursor page to the 2000-row budget and stops there", async () => {
    const full = Array.from({ length: 1000 }, (_, i) => row(i));
    const fetchMock = mockByCursor({
      first: okPage(full, "C1"),
      C1: okPage(full, "C2"),
      C2: okPage(full, null), // beyond the budget: must never be requested
    });
    vi.stubGlobal("fetch", fetchMock);
    const trades = await fetchRecentTrades("0xabc");
    expect(trades).toHaveLength(2000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const second = fetchMock.mock.calls[1][0];
    // Same filters re-sent with the cursor; no limit (the cursor carries it).
    expect(param(second, "cursor")).toBe("C1");
    expect(param(second, "type")).toBe("TRADE");
    expect(param(second, "start")).toBe("1");
    expect(param(second, "limit")).toBeNull();
  });

  it("a short page with a cursor is not the end — the walk continues", async () => {
    const fetchMock = mockByCursor({
      first: okPage([row(1), row(2)], "C1"), // short, but has_more
      C1: okPage([row(3)], null),
    });
    vi.stubGlobal("fetch", fetchMock);
    const trades = await fetchRecentTrades("0xabc");
    expect(trades.map((t) => t.transactionHash)).toEqual(["0x1", "0x2", "0x3"]);
  });

  it("caps the walk at 2000 rows even when pages come back clamped below 1000", async () => {
    const half = Array.from({ length: 500 }, (_, i) => row(i));
    const fetchMock = mockByCursor({
      first: okPage(half, "C1"),
      C1: okPage(half, "C2"),
      C2: okPage(half, "C3"),
      C3: okPage(half, "C4"),
      C4: okPage(half, null),
    });
    vi.stubGlobal("fetch", fetchMock);
    const trades = await fetchRecentTrades("0xabc");
    expect(trades).toHaveLength(2000);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("retries a failed page once before giving up", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => {
        throw new Error("timeout");
      })
      .mockImplementation(async () => okPage([row(1)]));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const trades = await fetchRecentTrades("0xabc");
    expect(trades).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2); // 1 page + 1 retry
  });

  it("throws when a page still fails after its retry (no silently partial window)", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(okPage([row(1)], "C1"))
      .mockResolvedValue({ ok: false, status: 503 });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(fetchRecentTrades("0xabc")).rejects.toThrow(
      "fetchRecentTrades 503",
    );
    expect(fetchMock).toHaveBeenCalledTimes(3); // page 1 + page 2 twice
  });

  it("waits out a 429's Retry-After instead of retrying at once", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          headers: new Headers({ "Retry-After": "2" }),
        })
        .mockImplementation(async () => okPage([row(1)]));
      vi.stubGlobal("fetch", fetchMock);
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const p = fetchRecentTrades("0xabc");
      await vi.advanceTimersByTimeAsync(1_999);
      expect(fetchMock).toHaveBeenCalledTimes(1); // still waiting
      await vi.advanceTimersByTimeAsync(1);
      expect(await p).toHaveLength(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not spend the retry on a non-transient status", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 400 });
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchRecentTrades("0xabc")).rejects.toThrow(
      "fetchRecentTrades 400",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
