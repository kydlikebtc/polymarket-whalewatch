import { describe, it, expect, vi } from "vitest";
import { openDb } from "./db";
import {
  computeWalletStats,
  fetchClosedPositions,
  fetchMarketsTraded,
  fetchResolvedOpenPositions,
  fetchUserPnl,
  decodePnlCurve,
  encodePnlCurve,
  getWalletStats,
  pnlChangeOver,
  pnlCurveOf,
  type ResolvedOpenPosition,
  type WalletStats,
} from "./walletStats";

const stats = (over: Partial<WalletStats> = {}): WalletStats => ({
  winRate: 0.6,
  netPnl: 1000,
  roi: 0.2,
  settledCount: 10,
  truncated: false,
  marketsTraded: 20,
  isMarketMaker: false,
  economicPnl: null,
  walletIncome: null,
  pnl7d: null,
  pnl30d: null,
  ...over,
});

// /v2 bodies: `{ data, pagination }`, snake_case rows (v1 is retired — 410).
const v2Page = (rows: unknown[], next: string | null = null) => ({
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
// A /v2/positions row with the fields the record reads (v2 names).
const v2Position = (over: Record<string, unknown> = {}) => ({
  token_id: "tok",
  condition_id: "0xc",
  current_size: 0,
  avg_price: 0.5,
  entry_cost_usdc: 0,
  current_price: 1,
  current_value: 0,
  total_size: 100,
  realized_pnl: 1,
  unrealized_pnl: 0,
  redeemable: false,
  status: "CLOSED",
  title: "M",
  ...over,
});

describe("computeWalletStats", () => {
  it("returns null winRate/roi for an empty history", () => {
    const s = computeWalletStats([], false);
    expect(s).toEqual({
      winRate: null,
      netPnl: 0,
      roi: null,
      settledCount: 0,
      truncated: false,
      marketsTraded: null,
      isMarketMaker: false,
      economicPnl: null,
      walletIncome: null,
      pnl7d: null,
      pnl30d: null,
    });
  });

  it("counts wins (pnl > 0), sums pnl (netPnl fallback when COMPLETE), and computes roi over cost basis", () => {
    // Cost basis uses totalBought * avgPrice — totalBought is SHARES, not USD.
    // Not truncated + no authoritative netPnl → netPnl falls back to the settled
    // sum (safe: a complete settled sum ≈ net for fully-settled wallets).
    const s = computeWalletStats(
      [
        { realizedPnl: 200, totalBought: 1000, avgPrice: 0.5 }, // win, cost 500
        { realizedPnl: -100, totalBought: 500, avgPrice: 0.6 }, // loss, cost 300
        { realizedPnl: 0, totalBought: 100, avgPrice: 0.5 }, // break-even = not a win, cost 50
      ],
      false,
    );
    expect(s.settledCount).toBe(3);
    expect(s.winRate).toBeCloseTo(1 / 3);
    expect(s.netPnl).toBe(100);
    expect(s.roi).toBeCloseTo(100 / 850);
    expect(s.truncated).toBe(false);
  });

  it("a TRUNCATED record nulls winRate/roi (winner-biased slice) AND netPnl when unauthoritative", () => {
    // /closed-positions is sorted by realizedPnl DESC, so a truncated fetch is a
    // winners-only slice (+300 here) → a fake 100% win rate and an inflated roi.
    // All three closed-derived metrics are null; only settledCount (with "+")
    // survives. netPnl would be authoritative if the PnL API succeeded.
    const s = computeWalletStats(
      [
        { realizedPnl: 200, totalBought: 1000, avgPrice: 0.5 },
        { realizedPnl: 100, totalBought: 500, avgPrice: 0.5 },
      ],
      true, // truncated
    );
    expect(s.winRate).toBeNull();
    expect(s.roi).toBeNull();
    expect(s.netPnl).toBeNull();
    expect(s.settledCount).toBe(2);
    expect(s.truncated).toBe(true);
  });

  it("keeps the authoritative netPnl even when truncated, but still nulls roi/winRate", () => {
    // netPnl comes from the PnL API (−5000 here) so it survives truncation, but
    // roi/winRate are derived from the winner-biased closed slice → null.
    const s = computeWalletStats(
      [
        { realizedPnl: 200, totalBought: 1000, avgPrice: 0.5 }, // cost 500
        { realizedPnl: -100, totalBought: 500, avgPrice: 0.6 }, // cost 300
      ],
      true, // even truncated — authoritative netPnl still wins
      [],
      -5000, // authoritative net P/L (realized + unrealized)
    );
    expect(s.netPnl).toBe(-5000); // displayed figure = the API value, NOT the +100 sum
    expect(s.roi).toBeNull(); // truncated → winner-biased → suppressed
    expect(s.winRate).toBeNull();
  });

  it("flags a market maker once marketsTraded crosses the threshold", () => {
    const bot = computeWalletStats([], false, [], null, 5000);
    expect(bot.isMarketMaker).toBe(true);
    expect(bot.marketsTraded).toBe(5000);
    const human = computeWalletStats([], false, [], null, 200);
    expect(human.isMarketMaker).toBe(false);
    expect(human.marketsTraded).toBe(200);
  });

  it("carries the all-in P/L through as given, with no settled-sum fallback", () => {
    const closed = [{ realizedPnl: 200, totalBought: 1000, avgPrice: 0.5 }];
    // Net P/L unknown → it falls back to the settled sum; the all-in figure
    // has no such fallback (the sum is neither after fees nor with rebates).
    const fallback = computeWalletStats(closed, false);
    expect(fallback.netPnl).toBe(200);
    expect(fallback.economicPnl).toBeNull();
    const both = computeWalletStats(closed, false, [], 150, 20, 175);
    expect(both.netPnl).toBe(150);
    expect(both.economicPnl).toBe(175);
  });
});

describe("fetchUserPnl (/v2/user-pnl)", () => {
  // A v2 PnL point: every amount is cumulative through `timestamp`; only the
  // fields the reader looks at are filled in.
  const pt = (timestamp: number, trade_pnl: number | null, over = {}) => ({
    timestamp,
    realized_pnl: 1,
    position_pnl: 2,
    economic_pnl: 3,
    wallet_income: 1,
    trade_pnl,
    volume: 10,
    volume_usdc: 5,
    ...over,
  });
  const series = (points: unknown) =>
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: {
          proxy_wallet: "0xabc",
          interval: "1m",
          fidelity: "1d",
          source_fidelity: "1d",
          points,
        },
      }),
    });

  it("returns the NEWEST point's cumulative trade_pnl as the net P/L", async () => {
    vi.stubGlobal(
      "fetch",
      series([pt(1, 100), pt(2, 250), pt(3, -40)]), // net can be negative
    );
    expect((await fetchUserPnl("0xabc")).tradePnl).toBe(-40);
  });

  it("reads trade_pnl (the profile curve) as the net P/L and economic_pnl and wallet_income beside it, not the other pnl fields", async () => {
    vi.stubGlobal(
      "fetch",
      series([
        pt(1, 7, {
          realized_pnl: 1,
          position_pnl: 2,
          economic_pnl: 3,
          wallet_income: 1,
        }),
      ]),
    );
    expect(await fetchUserPnl("0xabc")).toEqual({
      tradePnl: 7,
      economicPnl: 3,
      walletIncome: 1,
      pnl7d: null,
      pnl30d: null,
      oldestTs: 1,
      newestTs: 1,
      curve: null,
    });
  });

  it("skips trailing points whose source is not covered yet (null)", async () => {
    vi.stubGlobal("fetch", series([pt(1, 100), pt(2, 120), pt(3, null)]));
    expect((await fetchUserPnl("0xabc")).tradePnl).toBe(120);
  });

  it("takes each field's newest number on its own: an uncovered economic_pnl falls back to an older point, never to 0", async () => {
    vi.stubGlobal(
      "fetch",
      series([
        pt(1, 100, { economic_pnl: 90, wallet_income: 30 }),
        pt(2, 120, { economic_pnl: null, wallet_income: null }),
      ]),
    );
    expect(await fetchUserPnl("0xabc")).toMatchObject({
      tradePnl: 120,
      economicPnl: 90,
      walletIncome: 30,
    });
    vi.stubGlobal(
      "fetch",
      series([
        pt(1, 100, { economic_pnl: null, wallet_income: null }),
        pt(2, 120, { economic_pnl: "x", wallet_income: "x" }),
      ]),
    );
    expect(await fetchUserPnl("0xabc")).toMatchObject({
      tradePnl: 120,
      economicPnl: null,
      walletIncome: null,
    });
  });

  it("reads wallet_income off the same point as economic_pnl, so the share never mixes two dates", async () => {
    // The newest all-in point does not cover wallet_income yet: unknown, not
    // the older point's 30.
    vi.stubGlobal(
      "fetch",
      series([
        pt(1, 100, { economic_pnl: 90, wallet_income: 30 }),
        pt(2, 120, { economic_pnl: 100, wallet_income: null }),
      ]),
    );
    expect(await fetchUserPnl("0xabc")).toMatchObject({
      economicPnl: 100,
      walletIncome: null,
    });
    // A newer wallet_income without an all-in figure beside it is skipped with
    // its point.
    vi.stubGlobal(
      "fetch",
      series([
        pt(1, 100, { economic_pnl: 90, wallet_income: 30 }),
        pt(2, 120, { economic_pnl: null, wallet_income: 50 }),
      ]),
    );
    expect(await fetchUserPnl("0xabc")).toMatchObject({
      economicPnl: 90,
      walletIncome: 30,
    });
  });

  const NO_PNL = {
    tradePnl: null,
    economicPnl: null,
    walletIncome: null,
    pnl7d: null,
    pnl30d: null,
    oldestTs: null,
    newestTs: null,
    curve: null,
  };

  it("returns a null net P/L when no point carries a number, so the caller falls back to the settled sum", async () => {
    for (const points of [
      [],
      [pt(1, null)],
      [{ timestamp: 1, trade_pnl: "x" }],
    ]) {
      vi.stubGlobal("fetch", series(points));
      expect((await fetchUserPnl("0xabc")).tradePnl).toBeNull();
    }
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue({ ok: true, json: async () => ({ data: null }) }),
    );
    expect(await fetchUserPnl("0xabc")).toEqual(NO_PNL);
    // The legacy host's bare [{t,p}] array is not a v2 body.
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue({ ok: true, json: async () => [{ t: 1, p: 5 }] }),
    );
    expect(await fetchUserPnl("0xabc")).toEqual(NO_PNL);
  });

  it("throws on a non-transient non-ok response (caller catches and falls back)", async () => {
    // 404 is non-transient → fetchWithRetry returns it immediately (no backoff).
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 404 }),
    );
    await expect(fetchUserPnl("0xabc")).rejects.toThrow("fetchUserPnl 404");
  });

  it("asks /v2/user-pnl for the wallet on a daily grid, with a fresh cache-buster on every call", async () => {
    // The legacy host (user-pnl-api.polymarket.com) now answers fresh requests
    // with a client error, and a never-seen URL keeps any cache layer from
    // handing back an old series — pin both.
    const fetchMock = series([pt(1, 5)]);
    vi.stubGlobal("fetch", fetchMock);
    await fetchUserPnl("0xAbC");
    await fetchUserPnl("0xAbC");
    const [first, second] = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(first).toContain("data-api.polymarket.com/v2/user-pnl?");
    expect(first).not.toContain("user-pnl-api");
    expect(param(first, "user")).toBe("0xAbC");
    expect(param(first, "interval")).toBe("1m");
    expect(param(first, "fidelity")).toBe("1d");
    expect(param(first, "_cb")).toBeTruthy();
    expect(param(first, "_cb")).not.toBe(param(second, "_cb"));
  });

  it("reads the 7- and 30-day changes and the series span off the same month-long series", async () => {
    const day = 86_400;
    const t0 = 1_800_000_000;
    // 31 daily points, trade_pnl = 10 × day index; the newest is day 30.
    const points = Array.from({ length: 31 }, (_, i) =>
      pt(t0 + i * day, 10 * i),
    );
    vi.stubGlobal("fetch", series(points));
    expect(await fetchUserPnl("0xabc")).toMatchObject({
      tradePnl: 300,
      pnl7d: 70,
      pnl30d: 300,
      oldestTs: t0,
      newestTs: t0 + 30 * day,
    });
    const curve = (await fetchUserPnl("0xabc")).curve;
    expect(curve).toHaveLength(31);
    expect(curve?.[0]).toEqual([t0, 0]);
    expect(curve?.[30]).toEqual([t0 + 30 * day, 300]);
  });
});

describe("pnlChangeOver", () => {
  const day = 86_400;
  const t0 = 1_800_000_000;
  const p = (dayIndex: number, v: unknown, ts = t0 + dayIndex * day) => ({
    timestamp: ts,
    trade_pnl: v,
  });

  it("is the newest point minus the newest point at or before the window start", () => {
    const pts = [p(0, 100), p(1, 120), p(2, 90), p(9, 400), p(10, 500)];
    expect(pnlChangeOver(pts, 7)).toBe(500 - 90);
    expect(pnlChangeOver(pts, 1)).toBe(500 - 400);
    // Order does not matter.
    expect(pnlChangeOver([...pts].reverse(), 7)).toBe(410);
  });

  it("can be negative", () => {
    expect(pnlChangeOver([p(0, 1000), p(7, 200)], 7)).toBe(-800);
  });

  it("lets the oldest point stand in when the series starts just inside the window", () => {
    // A month-long series that starts 20 hours after the 30-day mark.
    const late = t0 + 20 * 3600;
    const pts = [p(0, 50, late), p(30, 80)];
    expect(pnlChangeOver(pts, 30)).toBe(30);
  });

  it("is unknown, never the whole total, when the series does not reach back far enough", () => {
    // Only 8 days of points: no 30-day change.
    const week = Array.from({ length: 8 }, (_, i) => p(i, 10 * i));
    expect(pnlChangeOver(week, 7)).toBe(70);
    expect(pnlChangeOver(week, 30)).toBeNull();
  });

  it("skips points without a timestamp or an amount, and needs two of them", () => {
    expect(pnlChangeOver([], 7)).toBeNull();
    expect(pnlChangeOver([p(7, 10)], 7)).toBeNull();
    expect(
      pnlChangeOver(
        [
          p(0, null),
          { trade_pnl: 5 },
          null,
          "x",
          p(1, 20),
          p(8, 50),
          p(9, "y"),
        ],
        7,
      ),
    ).toBe(30);
  });
});

describe("fetchWalletStats orchestration (real fetcher, P0 fallback wiring)", () => {
  it("truncated closed set + failing user-pnl → netPnl null, NOT the winners-only sum", async () => {
    // The CLOSED list comes back as a full 1000-row budget of winners with a
    // live cursor, so the real fetchClosedPositions reports truncated. With
    // user-pnl down (404), the ONLY safe netPnl is null — the winners-only
    // settled sum must never surface. This exercises the real
    // fetchWalletStats orchestration (no injected fetcher) that unit tests skip.
    const winners = Array.from({ length: 1000 }, (_, i) =>
      v2Position({ condition_id: `0xc${i}`, realized_pnl: 100 }),
    );
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/v2/user-stats?"))
        return { ok: true, json: async () => ({ data: { trades: 50 } }) }; // not a market maker
      if (url.includes("/v2/user-pnl?")) return { ok: false, status: 404 };
      if (url.includes("/v2/positions?") && param(url, "status") === "CLOSED")
        return v2Page(winners, "MORE");
      if (url.includes("/v2/positions?") && param(url, "status") === "OPEN")
        return v2Page([]);
      throw new Error(`unexpected url ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = openDb(":memory:");
    const result = await getWalletStats(db, ["0xWHALE"]);
    const s = result["0xwhale"];
    expect(s).not.toBeNull();
    expect(s?.isMarketMaker).toBe(false);
    expect(s?.marketsTraded).toBe(50);
    expect(s?.truncated).toBe(true);
    expect(s?.winRate).toBeNull(); // truncated → winner-biased slice suppressed
    expect(s?.roi).toBeNull();
    expect(s?.netPnl).toBeNull(); // the P0 guard: inflated sum suppressed
    expect(s?.economicPnl).toBeNull(); // unknown stays unknown, no fallback
    // One request per list now (v1 needed 20 pages of 50 for this budget).
    const positionsCalls = fetchMock.mock.calls.filter((c) =>
      String(c[0]).includes("/v2/positions?"),
    );
    expect(positionsCalls).toHaveLength(2);
    warnSpy.mockRestore();
  });

  it("classifies a market maker from user-stats and SKIPS the settled-positions reads", async () => {
    // The whole point: a 136k-market bot must NOT trigger the settled reads —
    // classification happens on one cheap /v2/user-stats request.
    const paginationSpy = vi.fn();
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/v2/user-stats?"))
        return {
          ok: true,
          json: async () => ({ data: { trades: 136089 } }),
        };
      if (url.includes("/v2/user-pnl?"))
        return {
          ok: true,
          json: async () => ({
            data: {
              points: [
                {
                  timestamp: 1,
                  trade_pnl: 16_800_000,
                  economic_pnl: 17_250_000,
                },
              ],
            },
          }),
        };
      if (url.includes("/v2/positions?")) {
        paginationSpy();
        return v2Page([]);
      }
      throw new Error(`unexpected url ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const db = openDb(":memory:");
    const result = await getWalletStats(db, ["0xBOT"]);
    const s = result["0xbot"];
    expect(s?.isMarketMaker).toBe(true);
    expect(s?.marketsTraded).toBe(136089);
    expect(s?.winRate).toBeNull();
    expect(s?.roi).toBeNull();
    expect(s?.netPnl).toBe(16_800_000); // authoritative netPnl still populated
    // The all-in figure rides along from the same request (display only).
    expect(s?.economicPnl).toBe(17_250_000);
    expect(paginationSpy).not.toHaveBeenCalled(); // settled reads skipped
  });
});

describe("fetchMarketsTraded", () => {
  it("returns /v2/user-stats data.trades (the distinct-market count)", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: {
          proxy_wallet: "0xabc",
          trades: 136089,
          biggest_win: 1,
          views: 0,
          join_date: null,
          all_time_pnl: null,
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchMarketsTraded("0xabc")).toBe(136089);
    const url = fetchMock.mock.calls[0][0];
    expect(String(url)).toContain("data-api.polymarket.com/v2/user-stats?");
    expect(param(url, "user")).toBe("0xabc");
  });

  it("reads a never-traded wallet as 0", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ data: { trades: 0, biggest_win: 0, views: 0 } }),
      }),
    );
    expect(await fetchMarketsTraded("0xabc")).toBe(0);
  });

  it("returns null for v2's unknown-user answer (`data: null`) and for a payload with no numeric trades", async () => {
    for (const body of [{ data: null }, {}, { data: { trades: "x" } }, null]) {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({ ok: true, json: async () => body }),
      );
      expect(await fetchMarketsTraded("0xabc")).toBeNull();
    }
  });

  it("throws on a non-ok response (caller catches → normal path)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 404 }),
    );
    await expect(fetchMarketsTraded("0xabc")).rejects.toThrow("404");
  });
});

describe("computeWalletStats with resolved-open positions (survivorship fix)", () => {
  const zeroLoss = (cost: number): ResolvedOpenPosition => ({
    redeemable: true,
    curPrice: 0,
    cashPnl: -cost,
    initialValue: cost,
  });

  it("held-to-zero losers break a fake 100% win rate", () => {
    // 4 redeemed wins in closed-positions + 1 loser parked at zero.
    const closed = Array.from({ length: 4 }, () => ({
      realizedPnl: 100,
      totalBought: 400,
      avgPrice: 0.5,
    }));
    const s = computeWalletStats(closed, false, [zeroLoss(300)]);
    expect(s.settledCount).toBe(5);
    expect(s.winRate).toBeCloseTo(0.8); // was 1.0 before the fix
    expect(s.netPnl).toBe(400 - 300);
    expect(s.roi).toBeCloseTo(100 / (4 * 200 + 300));
  });

  it("counts an unredeemed win (curPrice=1) as a win with its final cashPnl", () => {
    const s = computeWalletStats([], false, [
      {
        redeemable: true,
        curPrice: 1,
        cashPnl: 500, // size*1 - cost, final at resolution
        initialValue: 500,
      },
    ]);
    expect(s.winRate).toBe(1);
    expect(s.netPnl).toBe(500);
    expect(s.settledCount).toBe(1);
  });
});

describe("fetchResolvedOpenPositions", () => {
  const row = (over: Record<string, unknown> = {}) =>
    v2Position({
      status: "REDEEMABLE",
      redeemable: true,
      current_size: 100,
      current_price: 0,
      unrealized_pnl: -100,
      entry_cost_usdc: 100,
      ...over,
    });

  it("keeps only decided positions: live rows and 50/50 pushes are excluded", async () => {
    const page = [
      row(), // resolved loss → kept
      row({ current_price: 1, unrealized_pnl: 80 }), // unredeemed win → kept
      row({ redeemable: false, status: "OPEN", current_price: 0.4 }), // live market → out
      row({ current_price: 0.5 }), // push → out
      { bad: true }, // malformed → out
    ];
    const fetchMock = vi.fn().mockResolvedValue(v2Page(page));
    vi.stubGlobal("fetch", fetchMock);
    const { positions, truncated } = await fetchResolvedOpenPositions("0xabc");
    // v2 → v1 names: current_price → curPrice, unrealized_pnl → cashPnl
    // (fee-exclusive, as v1's was), entry_cost_usdc → initialValue.
    expect(positions).toEqual([
      { redeemable: true, curPrice: 0, cashPnl: -100, initialValue: 100 },
      { redeemable: true, curPrice: 1, cashPnl: 80, initialValue: 100 },
    ]);
    expect(truncated).toBe(false);
    // The v1 /positions list: OPEN superset, 1-share floor, largest first,
    // the whole ~1000-row budget in one page.
    const url = fetchMock.mock.calls[0][0];
    expect(String(url)).toContain("data-api.polymarket.com/v2/positions?");
    expect(param(url, "user")).toBe("0xabc");
    expect(param(url, "status")).toBe("OPEN");
    expect(param(url, "filter_type")).toBe("TOKENS");
    expect(param(url, "filter_amount")).toBe("1");
    expect(param(url, "sort_by")).toBe("TOKENS");
    expect(param(url, "limit")).toBe("1000");
    expect(param(url, "offset")).toBeNull();
  });

  it("walks the cursor with the same filters until next_cursor is null", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(v2Page([row()], "C1")) // short page, walk not over
      .mockResolvedValueOnce(v2Page([row()]));
    vi.stubGlobal("fetch", fetchMock);
    const { positions, truncated } = await fetchResolvedOpenPositions("0xabc");
    expect(positions).toHaveLength(2);
    expect(truncated).toBe(false);
    const second = fetchMock.mock.calls[1][0];
    expect(param(second, "cursor")).toBe("C1");
    expect(param(second, "status")).toBe("OPEN");
    expect(param(second, "limit")).toBeNull();
  });

  it("flags truncated when the row budget is spent and more rows exist", async () => {
    const fetchMock = vi.fn().mockResolvedValue(v2Page([row(), row()], "MORE"));
    vi.stubGlobal("fetch", fetchMock);
    const { truncated } = await fetchResolvedOpenPositions("0xabc", {
      maxRows: 2,
    });
    expect(truncated).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("fetchClosedPositions", () => {
  const pos = (pnl: number, over: Record<string, unknown> = {}) =>
    v2Position({ realized_pnl: pnl, total_size: 100, avg_price: 0.5, ...over });

  it("reads the CLOSED set by realized PnL desc and maps v2 fields to the v1 record", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(v2Page([pos(2), { realized_pnl: "bad" }]));
    vi.stubGlobal("fetch", fetchMock);
    const { positions, truncated } = await fetchClosedPositions("0xabc");
    // realized_pnl → realizedPnl, total_size (lifetime SHARES) → totalBought.
    expect(positions).toEqual([
      { realizedPnl: 2, totalBought: 100, avgPrice: 0.5 },
    ]); // malformed row dropped
    expect(truncated).toBe(false);
    const url = fetchMock.mock.calls[0][0];
    expect(String(url)).toContain("data-api.polymarket.com/v2/positions?");
    expect(param(url, "status")).toBe("CLOSED");
    // The truncation rule leans on this order (winners first).
    expect(param(url, "sort_by")).toBe("REALIZED_PNL");
    expect(param(url, "sort_direction")).toBe("DESC");
    expect(param(url, "limit")).toBe("1000");
    expect(param(url, "offset")).toBeNull();
  });

  it("follows the cursor (re-sending the filters) until next_cursor is null", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        v2Page(
          [pos(1, { condition_id: "c0" }), pos(1, { condition_id: "c1" })],
          "C1",
        ),
      )
      .mockResolvedValueOnce(v2Page([pos(2, { condition_id: "c2" })]));
    vi.stubGlobal("fetch", fetchMock);
    const { positions, truncated } = await fetchClosedPositions("0xabc");
    expect(positions).toHaveLength(3);
    expect(truncated).toBe(false);
    const second = fetchMock.mock.calls[1][0];
    expect(param(second, "cursor")).toBe("C1");
    expect(param(second, "status")).toBe("CLOSED");
    expect(param(second, "sort_by")).toBe("REALIZED_PNL");
    expect(param(second, "limit")).toBeNull();
  });

  it("an empty page with a live cursor is not the end (and not a duplicate page)", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(v2Page([pos(1, { condition_id: "c0" })], "C1"))
      .mockResolvedValueOnce(v2Page([], "C2"))
      .mockResolvedValueOnce(v2Page([pos(-1, { condition_id: "c9" })]));
    vi.stubGlobal("fetch", fetchMock);
    const { positions, truncated } = await fetchClosedPositions("0xabc");
    expect(positions.map((p) => p.realizedPnl)).toEqual([1, -1]);
    expect(truncated).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("flags truncated when the row budget is spent and the cursor says more exists", async () => {
    const page = Array.from({ length: 2 }, (_, i) =>
      pos(1, { condition_id: `c${i}` }),
    );
    const fetchMock = vi.fn().mockResolvedValue(v2Page(page, "MORE"));
    vi.stubGlobal("fetch", fetchMock);
    const { positions, truncated } = await fetchClosedPositions("0xabc", {
      maxRows: 2,
    });
    expect(positions).toHaveLength(2);
    expect(truncated).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(param(fetchMock.mock.calls[0][0], "limit")).toBe("2");
  });

  it("stops as truncated when a page re-serves already-seen positions", async () => {
    // Fingerprints come from the raw rows' condition_id + token_id (mapped to
    // v1's conditionId + asset); a page re-serving the SAME rows must not
    // double-count them.
    const fullPage = Array.from({ length: 50 }, (_, i) =>
      pos(1, { condition_id: `c${i}`, token_id: `a${i}` }),
    );
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(v2Page(fullPage, "C1"))
      .mockResolvedValueOnce(v2Page(fullPage, "C2"));
    vi.stubGlobal("fetch", fetchMock);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { positions, truncated } = await fetchClosedPositions("0xabc");
    expect(positions).toHaveLength(50); // repeated page dropped, not appended
    expect(truncated).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(warnSpy).toHaveBeenCalledOnce();
    warnSpy.mockRestore();
  });

  it("a partially-fresh page still appends in full (guard only trips on ZERO progress)", async () => {
    const mk = (i: number) => pos(1, { condition_id: `c${i}`, token_id: "a" });
    const page0 = Array.from({ length: 50 }, (_, i) => mk(i));
    // Page 1 overlaps page 0 by one row but brings fresh rows — legit data.
    const page1 = [mk(49), mk(50), mk(51)];
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(v2Page(page0, "C1"))
      .mockResolvedValueOnce(v2Page(page1));
    vi.stubGlobal("fetch", fetchMock);
    const { positions, truncated } = await fetchClosedPositions("0xabc");
    expect(positions).toHaveLength(53);
    expect(truncated).toBe(false); // next_cursor null = genuine end
  });

  it("a cursor that does not advance stops the walk as truncated", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(v2Page([pos(1, { condition_id: "c0" })], "SAME"))
      .mockResolvedValueOnce(v2Page([pos(1, { condition_id: "c1" })], "SAME"));
    vi.stubGlobal("fetch", fetchMock);
    const { positions, truncated } = await fetchClosedPositions("0xabc");
    expect(positions).toHaveLength(2);
    expect(truncated).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("throws on a non-ok response", async () => {
    // Non-transient status: no retry, immediate throw (persistent transient
    // 5xx exhaustion is covered by the fetchWithRetry tests).
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 404 }),
    );
    await expect(fetchClosedPositions("0xabc")).rejects.toThrow("404");
  });

  it("retries a transient 5xx page then succeeds", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 502 })
      .mockResolvedValueOnce(v2Page([pos(1)]));
    vi.stubGlobal("fetch", fetchMock);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { positions, truncated } = await fetchClosedPositions("0xabc");
    expect(positions).toHaveLength(1);
    expect(truncated).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    warnSpy.mockRestore();
  });
});

describe("getWalletStats", () => {
  it("fetches misses and returns a wallet->stats map (keys lowercased)", async () => {
    const db = openDb(":memory:");
    const fetcher = vi.fn(async () => stats());
    const result = await getWalletStats(db, ["0xAAA"], { fetcher });
    expect(result["0xaaa"]).toEqual(stats());
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("serves a fresh cache hit without calling the fetcher", async () => {
    const db = openDb(":memory:");
    const fetcher = vi.fn(async () => stats());
    await getWalletStats(db, ["0xAAA"], { fetcher, nowSec: 1000 });
    const second = await getWalletStats(db, ["0xAAA"], {
      fetcher,
      nowSec: 1000 + 100,
    });
    expect(second["0xaaa"]).toEqual(stats());
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("round-trips the all-in P/L and the rebates-and-rewards part through the cache beside the net P/L", async () => {
    const db = openDb(":memory:");
    const fetcher = vi.fn(async () =>
      stats({ netPnl: 1000, economicPnl: 1234, walletIncome: 700 }),
    );
    await getWalletStats(db, ["0xAAA"], { fetcher, nowSec: 1000 });
    const second = await getWalletStats(db, ["0xAAA"], {
      fetcher,
      nowSec: 1000 + 100,
    });
    expect(second["0xaaa"]).toMatchObject({
      netPnl: 1000,
      economicPnl: 1234,
      walletIncome: 700,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("a row cached before the all-in column reads it as unknown and is NOT refetched early", async () => {
    const db = openDb(":memory:");
    db.prepare(
      `INSERT INTO wallet_stats (wallet, win_rate, realized_pnl, roi, settled_count, truncated, markets_traded, fetched_at)
       VALUES ('0xaaa', 0.6, 1000, 0.2, 10, 0, 20, 1000)`,
    ).run();
    const fetcher = vi.fn(async () => stats({ economicPnl: 1 }));
    const r = await getWalletStats(db, ["0xAAA"], {
      fetcher,
      nowSec: 1000 + 100,
    });
    expect(r["0xaaa"]).toMatchObject({
      netPnl: 1000,
      economicPnl: null,
      walletIncome: null,
      pnl7d: null,
      pnl30d: null,
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("round-trips the 7- and 30-day changes through the cache", async () => {
    const db = openDb(":memory:");
    const fetcher = vi.fn(async () => stats({ pnl7d: -250.5, pnl30d: 4200 }));
    await getWalletStats(db, ["0xAAA"], { fetcher, nowSec: 1000 });
    const second = await getWalletStats(db, ["0xAAA"], {
      fetcher,
      nowSec: 1000 + 100,
    });
    expect(second["0xaaa"]).toMatchObject({ pnl7d: -250.5, pnl30d: 4200 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("refetches after the TTL expires", async () => {
    const db = openDb(":memory:");
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(stats())
      .mockResolvedValueOnce(stats({ netPnl: 2000 }));
    await getWalletStats(db, ["0xAAA"], { fetcher, nowSec: 1000 });
    const second = await getWalletStats(db, ["0xAAA"], {
      fetcher,
      nowSec: 1000 + 86_400, // exactly at TTL boundary → stale
    });
    expect(second["0xaaa"]?.netPnl).toBe(2000);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("returns null for a throwing fetcher and does NOT cache it", async () => {
    const db = openDb(":memory:");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetcher = vi
      .fn<() => Promise<WalletStats>>()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(stats());
    const first = await getWalletStats(db, ["0xAAA"], { fetcher });
    expect(first["0xaaa"]).toBeNull();
    const second = await getWalletStats(db, ["0xAAA"], { fetcher });
    expect(second["0xaaa"]).toEqual(stats());
    expect(fetcher).toHaveBeenCalledTimes(2);
    warnSpy.mockRestore();
  });

  it("dedupes concurrent lookups for the same wallet via the in-flight map", async () => {
    const db1 = openDb(":memory:");
    const db2 = openDb(":memory:");
    let release!: (v: WalletStats) => void;
    const gate = new Promise<WalletStats>((r) => (release = r));
    const fetcher = vi.fn((_w: string) => gate);
    const inFlight = new Map<string, Promise<WalletStats>>();
    // Two overlapping calls (wallet page + daily seed enrichment) miss their
    // caches simultaneously — the second must JOIN the first's fetch (up to
    // the closed and open reads, plus the user-pnl call), not
    // start its own.
    const p1 = getWalletStats(db1, ["0xAAA"], { fetcher, inFlight });
    const p2 = getWalletStats(db2, ["0xAAA"], { fetcher, inFlight });
    release(stats());
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1["0xaaa"]).toEqual(stats());
    expect(r2["0xaaa"]).toEqual(stats());
    expect(fetcher).toHaveBeenCalledTimes(1);
    // Entry removed on settle so a later cold call fetches fresh.
    expect(inFlight.size).toBe(0);
  });

  it("preserves null winRate/roi through the cache round-trip", async () => {
    const db = openDb(":memory:");
    const empty = stats({
      winRate: null,
      roi: null,
      settledCount: 0,
      netPnl: 0,
    });
    const fetcher = vi.fn(async () => empty);
    await getWalletStats(db, ["0xAAA"], { fetcher, nowSec: 1000 });
    const second = await getWalletStats(db, ["0xAAA"], {
      fetcher,
      nowSec: 1001,
    });
    expect(second["0xaaa"]).toEqual(empty);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("round-trips a truncated record AND a null netPnl through the SQLite cache", async () => {
    // Exercises the read path `!!row.truncated` (only ever seen as 0 elsewhere)
    // and a NULL realized_pnl column (the P0 degraded state) surviving the cache.
    const db = openDb(":memory:");
    const degraded = stats({ truncated: true, netPnl: null });
    const fetcher = vi.fn(async () => degraded);
    await getWalletStats(db, ["0xAAA"], { fetcher, nowSec: 1000 });
    const second = await getWalletStats(db, ["0xAAA"], {
      fetcher,
      nowSec: 1001,
    });
    expect(second["0xaaa"]).toEqual(degraded);
    expect(second["0xaaa"]?.truncated).toBe(true);
    expect(second["0xaaa"]?.netPnl).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("pnlCurveOf / encodePnlCurve / decodePnlCurve (charting V23)", () => {
  const day = 86_400;
  const t0 = 1_800_000_000;
  const p = (d: number, v: unknown, ts: unknown = t0 + d * day) => ({
    timestamp: ts,
    trade_pnl: v,
  });

  it("keeps timed numeric points oldest first, in whole dollars", () => {
    expect(
      pnlCurveOf([
        p(2, 300.4),
        p(0, 100.6),
        p(1, null),
        p(3, -20.5),
        p(4, 9, "x"),
      ]),
    ).toEqual([
      [t0, 101],
      [t0 + 2 * day, 300],
      [t0 + 3 * day, -20],
    ]);
  });

  it("a repeated timestamp keeps its last point; fewer than two points is no curve", () => {
    expect(pnlCurveOf([p(0, 1), p(1, 2), p(1, 5)])).toEqual([
      [t0, 1],
      [t0 + day, 5],
    ]);
    expect(pnlCurveOf([p(0, 1)])).toBeNull();
    expect(pnlCurveOf([])).toBeNull();
  });

  it("keeps at most the newest 40 points", () => {
    const pts = Array.from({ length: 50 }, (_, i) => p(i, i));
    const c = pnlCurveOf(pts)!;
    expect(c).toHaveLength(40);
    expect(c[0]).toEqual([t0 + 10 * day, 10]);
  });

  it("round-trips through the column text and rejects anything malformed", () => {
    const c: [number, number][] = [
      [t0, 1],
      [t0 + day, -3],
    ];
    expect(decodePnlCurve(encodePnlCurve(c))).toEqual(c);
    expect(encodePnlCurve(null)).toBeNull();
    expect(encodePnlCurve([[t0, 1]])).toBeNull();
    expect(decodePnlCurve(null)).toBeNull();
    expect(decodePnlCurve("not json")).toBeNull();
    expect(decodePnlCurve('{"a":1}')).toBeNull();
    expect(decodePnlCurve('[[1,2],[3,"x"]]')).toBeNull();
    expect(decodePnlCurve("[[1,2]]")).toBeNull();
  });

  it("getWalletStats caches the curve in wallet_stats.pnl_curve but hands back the plain record", async () => {
    const db = openDb(":memory:");
    const curve: [number, number][] = [
      [t0, 10],
      [t0 + day, 25],
    ];
    const fetcher = vi.fn(async () => ({ ...stats(), pnlCurve: curve }));
    const r = await getWalletStats(db, ["0xAAA"], { fetcher, nowSec: 1000 });
    expect(r["0xaaa"]).toEqual(stats());
    expect(r["0xaaa"]).not.toHaveProperty("pnlCurve");
    const row = db
      .prepare("SELECT pnl_curve FROM wallet_stats WHERE wallet = '0xaaa'")
      .get() as { pnl_curve: string | null };
    expect(decodePnlCurve(row.pnl_curve)).toEqual(curve);
    const again = await getWalletStats(db, ["0xAAA"], {
      fetcher,
      nowSec: 1100,
    });
    expect(again["0xaaa"]).toEqual(stats());
  });
});
