import { describe, it, expect } from "vitest";
import {
  activityRowToV1,
  dataApiV2PageUrl,
  dataApiV2Url,
  positionRowToV1,
  readV2Page,
} from "./dataApiV2";

const param = (url: string, name: string) =>
  new URL(url).searchParams.get(name);

describe("dataApiV2Url / dataApiV2PageUrl", () => {
  it("builds a /v2 URL, encodes values and leaves null/undefined params out", () => {
    const url = dataApiV2Url("/positions", {
      user: "0xabc",
      condition: "0x1&2",
      start: 1,
      cursor: null,
      side: undefined,
    });
    expect(
      url.startsWith("https://data-api.polymarket.com/v2/positions?"),
    ).toBe(true);
    expect(param(url, "user")).toBe("0xabc");
    expect(param(url, "condition")).toBe("0x1&2"); // encoded, not split
    expect(param(url, "start")).toBe("1");
    expect(url).not.toContain("cursor");
    expect(url).not.toContain("side");
  });

  it("sends `limit` on the first page only and `cursor` after — never `offset`", () => {
    const filters = { user: "0xabc", status: "CLOSED" };
    const first = dataApiV2PageUrl("/positions", filters, 1000, null);
    expect(param(first, "limit")).toBe("1000");
    expect(param(first, "cursor")).toBeNull();
    const next = dataApiV2PageUrl("/positions", filters, 1000, "CUR");
    expect(param(next, "cursor")).toBe("CUR");
    expect(param(next, "limit")).toBeNull(); // the cursor carries its size
    // The same filters ride on every page.
    for (const url of [first, next]) {
      expect(param(url, "user")).toBe("0xabc");
      expect(param(url, "status")).toBe("CLOSED");
      expect(param(url, "offset")).toBeNull();
    }
  });
});

describe("readV2Page", () => {
  it("reads rows and a live cursor", () => {
    expect(
      readV2Page({
        data: [{ a: 1 }],
        pagination: { has_more: true, next_cursor: "C1", limit: 1, offset: 0 },
      }),
    ).toEqual({ rows: [{ a: 1 }], nextCursor: "C1" });
  });

  it("only next_cursor decides continuation: a short or empty page with a cursor goes on", () => {
    expect(
      readV2Page({
        data: [],
        pagination: { has_more: true, next_cursor: "C" },
      }),
    ).toEqual({ rows: [], nextCursor: "C" });
  });

  it("ends the walk on a null cursor, an empty cursor, or has_more:false", () => {
    for (const pagination of [
      { has_more: false, next_cursor: null },
      { has_more: true, next_cursor: "" },
      { has_more: false, next_cursor: "STALE" }, // has_more is exact
      null,
      undefined,
    ]) {
      expect(
        readV2Page({ data: [{ a: 1 }], pagination }).nextCursor,
      ).toBeNull();
    }
  });

  it("reads a documented miss (`data: null`) and non-page bodies as an empty last page", () => {
    const empty = { rows: [], nextCursor: null };
    expect(
      readV2Page({ data: null, pagination: { next_cursor: null } }),
    ).toEqual(empty);
    expect(readV2Page([{ a: 1 }])).toEqual(empty); // a v1 bare array
    expect(readV2Page(null)).toEqual(empty);
    expect(readV2Page("oops")).toEqual(empty);
  });
});

describe("v2 row → v1 field names", () => {
  it("maps a /v2/positions row onto the v1 names, keeping unchanged and unknown fields", () => {
    const v1 = positionRowToV1({
      proxy_wallet: "0xw",
      token_id: "tok",
      condition_id: "0xc",
      current_size: 10,
      avg_price: 0.4,
      entry_cost_usdc: 4,
      entry_fees_usdc: 0.1,
      current_price: 0.5,
      current_value: 5,
      unrealized_pnl: 1,
      percent_pnl: 25,
      total_size: 12,
      realized_pnl: 0.5,
      percent_realized_pnl: 3,
      event_slug: "ev",
      outcome_index: 1,
      opposite_outcome: "No",
      opposite_token_id: "tok2",
      end_date: "2026-12-31",
      negative_risk: false,
      redeemable: true,
      title: "T",
      slug: "s",
      outcome: "Yes",
    });
    expect(v1).toEqual({
      proxyWallet: "0xw",
      asset: "tok",
      conditionId: "0xc",
      size: 10, // CURRENT holding (v2 current_size), not lifetime
      avgPrice: 0.4,
      initialValue: 4, // fee-exclusive basis, as v1's
      entry_fees_usdc: 0.1, // no v1 twin: passes through untouched
      curPrice: 0.5,
      currentValue: 5,
      cashPnl: 1, // = current_value − entry_cost_usdc
      percentPnl: 25,
      totalBought: 12, // LIFETIME bought shares
      realizedPnl: 0.5,
      percentRealizedPnl: 3,
      eventSlug: "ev",
      outcomeIndex: 1,
      oppositeOutcome: "No",
      oppositeAsset: "tok2",
      endDate: "2026-12-31",
      negativeRisk: false,
      redeemable: true,
      title: "T",
      slug: "s",
      outcome: "Yes",
    });
  });

  it("maps a /v2/activity row onto the v1 names", () => {
    expect(
      activityRowToV1({
        proxy_wallet: "0xw",
        timestamp: 1,
        condition_id: "0xc",
        type: "TRADE",
        size: 2,
        usdc_size: 1.02,
        transaction_hash: "0xh",
        price: 0.5,
        token_id: "tok",
        side: "BUY",
        outcome_index: 0,
        event_slug: "ev",
      }),
    ).toEqual({
      proxyWallet: "0xw",
      timestamp: 1,
      conditionId: "0xc",
      type: "TRADE",
      size: 2,
      usdcSize: 1.02,
      transactionHash: "0xh",
      price: 0.5,
      asset: "tok",
      side: "BUY",
      outcomeIndex: 0,
      eventSlug: "ev",
    });
  });

  it("returns null for a non-object row (callers' parsers drop it)", () => {
    expect(positionRowToV1(null)).toBeNull();
    expect(positionRowToV1([1])).toBeNull();
    expect(activityRowToV1("x")).toBeNull();
  });
});
