import { describe, it, expect, vi } from "vitest";
import {
  fetchCurrentHoldings,
  fetchWalletMarketPositions,
  parseHoldings,
  parseMarketPositions,
} from "./holdings";

const row = (over: Record<string, unknown> = {}) => ({
  title: "Market",
  slug: "market-slug",
  eventSlug: "event",
  outcome: "Yes",
  size: 1000,
  avgPrice: 0.4,
  curPrice: 0.5,
  currentValue: 500,
  cashPnl: 100,
  percentPnl: 25,
  redeemable: false,
  endDate: null,
  ...over,
});

describe("parseHoldings", () => {
  // Z1: /v2/positions metadata (from 12-15) marks Protocol V2 directional
  // markets; the holding carries the instrument, other modules carry no key.
  it("carries the directional instrument from metadata, nothing for other modules", () => {
    const s = parseHoldings([
      row({
        title: "Bucket",
        currentValue: 900,
        metadata: {
          module: "directional",
          module_id: 4,
          instrument: { kind: "bucket", index: 2, bucket_count: 5 },
        },
      }),
      row({
        title: "Binary",
        currentValue: 800,
        metadata: { module: "binary", module_id: 1 },
      }),
      row({
        title: "Directional, no instrument",
        currentValue: 700,
        metadata: { module: "directional" },
      }),
    ]);
    expect(s.holdings[0].directional).toEqual({
      kind: "bucket",
      index: 2,
      bucketCount: 5,
    });
    expect("directional" in s.holdings[1]).toBe(false);
    expect(s.holdings[2].directional).toEqual({
      kind: null,
      index: null,
      bucketCount: null,
    });
  });

  it("keeps LIVE positions and drops resolved (redeemable) ones", () => {
    const s = parseHoldings([
      row({ title: "Live", redeemable: false }),
      row({ title: "Resolved", redeemable: true }),
    ]);
    expect(s.holdings.map((h) => h.title)).toEqual(["Live"]);
    expect(s.count).toBe(1);
  });

  it("sorts holdings by currentValue desc", () => {
    const s = parseHoldings([
      row({ title: "Small", currentValue: 100 }),
      row({ title: "Big", currentValue: 900 }),
      row({ title: "Mid", currentValue: 400 }),
    ]);
    expect(s.holdings.map((h) => h.title)).toEqual(["Big", "Mid", "Small"]);
  });

  it("drops sub-$1 dust rows", () => {
    const s = parseHoldings([
      row({ title: "Real", currentValue: 50 }),
      row({ title: "Dust", currentValue: 0.4 }),
    ]);
    expect(s.holdings.map((h) => h.title)).toEqual(["Real"]);
  });

  it("aggregates total value + cash PnL over LIVE holdings only", () => {
    const s = parseHoldings([
      row({ currentValue: 500, cashPnl: 100 }),
      row({ currentValue: 300, cashPnl: -50 }),
      row({ currentValue: 200, cashPnl: 25, redeemable: true }), // excluded
    ]);
    expect(s.totalValue).toBe(800);
    expect(s.totalCashPnl).toBe(50);
    expect(s.count).toBe(2);
  });

  it("skips malformed rows without throwing", () => {
    const s = parseHoldings([
      row(),
      { garbage: true },
      null,
      row({ title: "OK2" }),
    ]);
    expect(s.count).toBe(2);
  });

  it("maps display fields through", () => {
    const [h] = parseHoldings([
      row({
        title: "T",
        outcome: "No",
        size: 1234,
        avgPrice: 0.3,
        curPrice: 0.45,
        currentValue: 555,
        cashPnl: 66,
        percentPnl: 12.5,
      }),
    ]).holdings;
    expect(h).toMatchObject({
      title: "T",
      slug: "market-slug",
      outcome: "No",
      size: 1234,
      avgPrice: 0.3,
      curPrice: 0.45,
      currentValue: 555,
      cashPnl: 66,
      percentPnl: 12.5,
    });
  });

  it("carries the truncated flag through", () => {
    expect(parseHoldings([], true).truncated).toBe(true);
    expect(parseHoldings([]).truncated).toBe(false);
  });
});

describe("parseMarketPositions", () => {
  const pos = (over: Record<string, unknown> = {}) => ({
    outcome: "Under",
    size: 350000,
    avgPrice: 0.44,
    curPrice: 0.415,
    currentValue: 145250,
    cashPnl: -8750,
    percentPnl: -5.7,
    ...over,
  });

  it("keys positions by lowercased outcome and maps fields", () => {
    const m = parseMarketPositions([pos()]);
    expect(Object.keys(m)).toEqual(["under"]);
    expect(m.under).toMatchObject({
      outcome: "Under",
      size: 350000,
      currentValue: 145250,
      cashPnl: -8750,
      percentPnl: -5.7,
      curPrice: 0.415,
      avgPrice: 0.44,
    });
  });

  it("keeps BOTH sides for a hedger holding two outcomes", () => {
    const m = parseMarketPositions([
      pos({ outcome: "Under" }),
      pos({ outcome: "Over", currentValue: 5000 }),
    ]);
    expect(Object.keys(m).sort()).toEqual(["over", "under"]);
  });

  it("drops dust (value < $1 and < 1 share) — reads as cleared", () => {
    const m = parseMarketPositions([
      pos({ outcome: "Yes", currentValue: 0.2, size: 0.3 }),
    ]);
    expect(m).toEqual({});
  });

  it("keeps a small-value position that still holds shares", () => {
    const m = parseMarketPositions([
      pos({ outcome: "Yes", currentValue: 0.5, size: 100 }),
    ]);
    expect(m.yes).toBeDefined();
  });

  it("skips malformed rows without throwing", () => {
    const m = parseMarketPositions([pos(), { junk: 1 }, null]);
    expect(Object.keys(m)).toEqual(["under"]);
  });
});

// /v2/positions transport (v1 /positions answers 410 since 2026-11-02).
// A v2 row is snake_case; positionRowToV1 maps it back before the parsers.
const v2Pos = (over: Record<string, unknown> = {}) => ({
  proxy_wallet: "0xabc",
  token_id: "tok-yes",
  condition_id: "0xc1",
  current_size: 1000,
  avg_price: 0.4,
  entry_cost_usdc: 400,
  entry_fees_usdc: 8,
  total_cost_usdc: 408,
  current_price: 0.5,
  current_value: 500,
  total_size: 1000,
  realized_pnl: -8,
  unrealized_pnl: 100,
  total_pnl: 92,
  percent_pnl: 25,
  percent_realized_pnl: 25,
  status: "OPEN",
  redeemable: false,
  mergeable: false,
  negative_risk: false,
  archived: false,
  title: "Market",
  slug: "market-slug",
  event_id: "1",
  event_slug: "event",
  outcome: "Yes",
  outcome_index: 0,
  opposite_outcome: "No",
  opposite_token_id: "tok-no",
  end_date: "2026-12-31",
  last_event_at: 1,
  first_entry_at: 1,
  ...over,
});
const v2Body = (rows: unknown[], next: string | null = null) => ({
  ok: true,
  json: async () => ({
    data: rows,
    pagination: {
      has_more: next !== null,
      limit: rows.length,
      next_cursor: next,
      offset: 0,
    },
  }),
});
const param = (url: unknown, name: string) =>
  new URL(String(url)).searchParams.get(name);

describe("fetchWalletMarketPositions (/v2/positions)", () => {
  it("asks for one wallet in one market with `condition` (never `market`) and the 1-share floor", async () => {
    const fetchMock = vi.fn().mockResolvedValue(v2Body([v2Pos()]));
    vi.stubGlobal("fetch", fetchMock);
    const m = await fetchWalletMarketPositions("0xabc", "0xc1");
    const url = fetchMock.mock.calls[0][0];
    expect(String(url)).toContain("data-api.polymarket.com/v2/positions?");
    expect(param(url, "user")).toBe("0xabc");
    expect(param(url, "condition")).toBe("0xc1");
    expect(param(url, "market")).toBeNull(); // v2 answers `market` with 400
    expect(param(url, "status")).toBe("OPEN");
    expect(param(url, "filter_type")).toBe("TOKENS");
    expect(param(url, "filter_amount")).toBe("1");
    // v2 fields land on the v1 names the card reads: unrealized_pnl is v1's
    // fee-exclusive cashPnl, current_size the shares held now.
    expect(m.yes).toEqual({
      outcome: "Yes",
      size: 1000,
      avgPrice: 0.4,
      curPrice: 0.5,
      currentValue: 500,
      cashPnl: 100,
      percentPnl: 25,
    });
  });

  it("reads `data: null` (no rows) as no position", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          data: null,
          pagination: { has_more: false, next_cursor: null },
        }),
      }),
    );
    expect(await fetchWalletMarketPositions("0xabc", "0xc1")).toEqual({});
  });

  it("throws on a non-transient non-ok response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 400 }),
    );
    await expect(fetchWalletMarketPositions("0xabc", "0xc1")).rejects.toThrow(
      "fetchWalletMarketPositions 400",
    );
  });
});

describe("fetchCurrentHoldings (/v2/positions)", () => {
  it("reads the OPEN book largest-value first in one 400-row page and keeps only live rows", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        v2Body([
          v2Pos({ title: "Live", current_value: 900 }),
          v2Pos({ title: "Resolved", redeemable: true, status: "REDEEMABLE" }),
        ]),
      );
    vi.stubGlobal("fetch", fetchMock);
    const s = await fetchCurrentHoldings("0xabc");
    expect(s.holdings.map((h) => h.title)).toEqual(["Live"]);
    expect(s.holdings[0]).toMatchObject({
      conditionId: "0xc1",
      slug: "market-slug",
      eventSlug: "event",
      endDate: "2026-12-31",
      cashPnl: 100,
    });
    expect(s.truncated).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = fetchMock.mock.calls[0][0];
    expect(param(url, "status")).toBe("OPEN");
    expect(param(url, "sort_by")).toBe("CURRENT_VALUE");
    expect(param(url, "sort_direction")).toBe("DESC");
    expect(param(url, "filter_amount")).toBe("1");
    expect(param(url, "limit")).toBe("400");
    expect(param(url, "offset")).toBeNull();
  });

  it("follows the cursor with the same filters until the walk ends", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(v2Body([v2Pos({ title: "A" })], "C1"))
      .mockResolvedValueOnce(v2Body([v2Pos({ title: "B" })]));
    vi.stubGlobal("fetch", fetchMock);
    const s = await fetchCurrentHoldings("0xabc");
    expect(s.count).toBe(2);
    expect(s.truncated).toBe(false);
    const second = fetchMock.mock.calls[1][0];
    expect(param(second, "cursor")).toBe("C1");
    expect(param(second, "user")).toBe("0xabc");
    expect(param(second, "sort_by")).toBe("CURRENT_VALUE");
    expect(param(second, "limit")).toBeNull(); // the cursor carries its size
  });

  it("flags truncated when the budget is spent and the cursor says more exists", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(v2Body([v2Pos(), v2Pos()], "MORE"));
    vi.stubGlobal("fetch", fetchMock);
    const s = await fetchCurrentHoldings("0xabc", { maxRows: 2 });
    expect(s.count).toBe(2);
    expect(s.truncated).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("a budget that ends exactly on the last page is complete, not truncated", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(v2Body([v2Pos(), v2Pos()])),
    );
    const s = await fetchCurrentHoldings("0xabc", { maxRows: 2 });
    expect(s.truncated).toBe(false);
  });

  it("throws on a non-ok response (the route degrades to an empty, uncached book)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 410 }),
    );
    await expect(fetchCurrentHoldings("0xabc")).rejects.toThrow(
      "fetchCurrentHoldings 410",
    );
  });
});
