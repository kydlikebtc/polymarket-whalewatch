import { describe, it, expect, vi } from "vitest";
import { fetchLeaderboard } from "./leaderboard";

// Live-shape /v2/leaderboard row (2026-11-03): rank is a number, the wallet is
// `user_id`, volume is in SHARES.
const row = (
  rank: number,
  wallet: string,
  over: Record<string, unknown> = {},
) => ({
  rank,
  user_id: wallet,
  pnl: 500,
  volume: 1000,
  user_name: "u",
  profile_image: "",
  x_username: "",
  verified: false,
  ...over,
});

const page = (rows: unknown[], next: string | null = null) => ({
  ok: true,
  json: async () => ({
    data: rows,
    pagination: {
      has_more: next !== null,
      limit: rows.length,
      offset: 0,
      next_cursor: next,
    },
  }),
});

const param = (url: unknown, name: string) =>
  new URL(String(url)).searchParams.get(name);

describe("fetchLeaderboard (/v2/leaderboard)", () => {
  it("maps v2 rows onto the v1 names and asks for the board in v2 spelling", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        page([
          row(1, "0xAAA", { pnl: 2500, volume: 9000, user_name: "whale" }),
          row(2, "0xBBB", { user_name: null }),
        ]),
      );
    vi.stubGlobal("fetch", fetchMock);
    const rows = await fetchLeaderboard({ period: "WEEK", maxEntries: 100 });
    expect(rows).toEqual([
      {
        rank: 1,
        proxyWallet: "0xaaa",
        userName: "whale",
        vol: 9000,
        pnl: 2500,
      },
      { rank: 2, proxyWallet: "0xbbb", userName: "", vol: 1000, pnl: 500 },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1); // null cursor → done
    const url = fetchMock.mock.calls[0][0];
    expect(String(url)).toContain("data-api.polymarket.com/v2/leaderboard?");
    expect(param(url, "time_period")).toBe("week");
    expect(param(url, "sort_by")).toBe("PNL");
    expect(param(url, "limit")).toBe("100");
    // v1 spellings are gone; v2 answers `offset` with 400.
    expect(param(url, "timePeriod")).toBeNull();
    expect(param(url, "orderBy")).toBeNull();
    expect(param(url, "offset")).toBeNull();
  });

  it("spells the periods and the volume sort the way v2 accepts them", async () => {
    const fetchMock = vi.fn().mockResolvedValue(page([row(1, "0xa")]));
    vi.stubGlobal("fetch", fetchMock);
    for (const period of ["DAY", "WEEK", "MONTH", "ALL"] as const) {
      await fetchLeaderboard({ period, maxEntries: 1 });
    }
    await fetchLeaderboard({ period: "WEEK", orderBy: "VOL", maxEntries: 1 });
    const urls = fetchMock.mock.calls.map((c) => c[0]);
    expect(urls.map((u) => param(u, "time_period"))).toEqual([
      "day",
      "week",
      "month",
      "all",
      "week",
    ]);
    expect(param(urls[4], "sort_by")).toBe("VOLUME"); // `VOL` is a 4xx on v2
  });

  it("reads a 100-row board in ONE request (v1 needed two 50-row pages)", async () => {
    const full = Array.from({ length: 100 }, (_, i) => row(i + 1, `0xa${i}`));
    const fetchMock = vi.fn().mockResolvedValue(page(full, "MORE"));
    vi.stubGlobal("fetch", fetchMock);
    const rows = await fetchLeaderboard({ period: "ALL", maxEntries: 100 });
    expect(rows).toHaveLength(100);
    expect(fetchMock).toHaveBeenCalledTimes(1); // budget met → no second page
  });

  it("follows the cursor with the same filters when a page comes up short", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(page([row(1, "0xa"), row(2, "0xb")], "C1"))
      .mockResolvedValueOnce(page([row(3, "0xc")]));
    vi.stubGlobal("fetch", fetchMock);
    const rows = await fetchLeaderboard({
      period: "MONTH",
      maxEntries: 50,
      category: "politics",
    });
    expect(rows.map((r) => r.proxyWallet)).toEqual(["0xa", "0xb", "0xc"]);
    const second = fetchMock.mock.calls[1][0];
    expect(param(second, "cursor")).toBe("C1");
    expect(param(second, "limit")).toBeNull(); // the cursor carries its size
    // A cursor pins its board: restating different filters is a 400.
    expect(param(second, "time_period")).toBe("month");
    expect(param(second, "sort_by")).toBe("PNL");
    expect(param(second, "category")).toBe("politics");
  });

  it("an empty page that still carries a cursor is not the end", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(page([], "C1"))
      .mockResolvedValueOnce(page([row(1, "0xa")]));
    vi.stubGlobal("fetch", fetchMock);
    const rows = await fetchLeaderboard({ period: "WEEK", maxEntries: 10 });
    expect(rows).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("stops when the cursor does not move or a page re-serves seen wallets", async () => {
    const same = [row(1, "0xa"), row(2, "0xb")];
    const stuck = vi.fn().mockResolvedValue(page(same, "SAME"));
    vi.stubGlobal("fetch", stuck);
    expect(
      await fetchLeaderboard({ period: "ALL", maxEntries: 500 }),
    ).toHaveLength(2);
    // Page 1 mints SAME, page 2 hands SAME back: no progress possible.
    expect(stuck).toHaveBeenCalledTimes(2);

    const repeating = vi
      .fn()
      .mockResolvedValueOnce(page(same, "C1"))
      .mockResolvedValueOnce(page(same, "C2"));
    vi.stubGlobal("fetch", repeating);
    expect(
      await fetchLeaderboard({ period: "ALL", maxEntries: 500 }),
    ).toHaveLength(2);
    expect(repeating).toHaveBeenCalledTimes(2);
  });

  it("dedups a wallet listed twice and skips malformed rows", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        page([
          row(1, "0xAAA"),
          row(1, "0xaaa"), // tie / repeat
          { rank: 3, pnl: 1 }, // no user_id
          row(4, "0xbbb", { volume: "lots" }),
          row(5, "0xccc"),
        ]),
      ),
    );
    const rows = await fetchLeaderboard({ period: "WEEK", maxEntries: 10 });
    expect(rows.map((r) => r.proxyWallet)).toEqual(["0xaaa", "0xccc"]);
  });

  it("omits the category param entirely when not given (global board)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(page([row(1, "0xAAA")]));
    vi.stubGlobal("fetch", fetchMock);
    await fetchLeaderboard({ period: "WEEK", maxEntries: 25 });
    expect(String(fetchMock.mock.calls[0][0])).not.toContain("category=");
  });

  it("cacheBust adds ONE _cb value for the whole walk; off by default", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(page([row(1, "0xa")], "C1"))
      .mockResolvedValueOnce(page([row(2, "0xb")]))
      .mockResolvedValue(page([row(1, "0xa")]));
    vi.stubGlobal("fetch", fetchMock);
    await fetchLeaderboard({ period: "DAY", maxEntries: 50, cacheBust: true });
    await fetchLeaderboard({ period: "DAY", maxEntries: 50 });
    const [first, second, plain] = fetchMock.mock.calls.map((c) => c[0]);
    expect(param(first, "_cb")).toBeTruthy();
    // A cursor pins its board, so the second page restates the same value.
    expect(param(second, "cursor")).toBe("C1");
    expect(param(second, "_cb")).toBe(param(first, "_cb"));
    expect(param(plain, "_cb")).toBeNull();
  });

  it("throws on a non-ok first page", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 400 }),
    );
    await expect(fetchLeaderboard({ period: "WEEK" })).rejects.toThrow(
      "fetchLeaderboard WEEK 400",
    );
  });

  it("retries a transient 502 on a page then succeeds", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 502 })
      .mockResolvedValueOnce(page([row(1, "0xAAA")]));
    vi.stubGlobal("fetch", fetchMock);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const rows = await fetchLeaderboard({ period: "WEEK", maxEntries: 50 });
    expect(rows).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    warnSpy.mockRestore();
  });

  it("returns the collected prefix when a later page still fails after retries (partial beats none)", async () => {
    vi.useFakeTimers();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const first = Array.from({ length: 50 }, (_, i) => row(i + 1, `0xa${i}`));
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(page(first, "C1"))
      .mockResolvedValue({ ok: false, status: 502 }); // page 2: persistent 502
    vi.stubGlobal("fetch", fetchMock);
    const promise = fetchLeaderboard({ period: "ALL", maxEntries: 100 });
    await vi.runAllTimersAsync(); // drain the retry backoff sleeps
    const rows = await promise;
    expect(rows).toHaveLength(50); // page 1 kept, not thrown away
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("returning 50 collected rows"),
    );
    warnSpy.mockRestore();
    vi.useRealTimers();
  });
});
