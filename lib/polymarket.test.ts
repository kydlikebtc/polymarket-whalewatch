import { it, expect, vi } from "vitest";
import {
  getLargeTrades,
  getMarketTrades,
  getTradesWindow,
  getTradesWindowDeep,
  getWalletTrades,
  isUnlabeledTrade,
  marketTradesUrl,
  parseTradesPage,
  tradesPageUrl,
  walletTradesUrl,
} from "./polymarket";

// A factory for valid /v2/trades rows — snake_case, exactly as v2 serves them
// (verified live 2026-11-03); override fields per test.
function trade(over: Record<string, unknown> = {}) {
  return {
    proxy_wallet: "0x1",
    side: "BUY",
    token_id: "9",
    condition_id: "0xc",
    size: 100,
    price: 0.5,
    timestamp: 1700000000,
    title: "M",
    slug: "s",
    icon: "",
    event_slug: "e",
    outcome: "Yes",
    outcome_index: 0,
    name: "",
    pseudonym: "",
    bio: "",
    profile_image: "",
    profile_image_optimized: "",
    transaction_hash: "0xh",
    ...over,
  };
}

// One /v2/trades body. `next` is the cursor of the following page; null marks
// the last page (has_more is exact and agrees with it).
function body(rows: unknown[], next: string | null = null) {
  return {
    data: rows,
    pagination: {
      limit: rows.length,
      offset: 0,
      has_more: next != null,
      next_cursor: next,
    },
  };
}
const okPage = (rows: unknown[], next: string | null = null) => ({
  ok: true,
  json: async () => body(rows, next),
});
const param = (url: string, name: string) =>
  new URL(url).searchParams.get(name);

it("requests /v2/trades with the snake_case CASH filter and maps rows to the internal Trade", async () => {
  const fetchMock = vi.fn().mockResolvedValue(
    okPage([
      trade({
        proxy_wallet: "0xw",
        token_id: "123",
        condition_id: "0xcond",
        size: 5168.75,
        price: 0.999,
        event_slug: "ev",
        outcome_index: 1,
        transaction_hash: "0xtx",
      }),
    ]),
  );
  vi.stubGlobal("fetch", fetchMock);
  const trades = await getLargeTrades(10000);
  const url = fetchMock.mock.calls[0][0] as string;
  expect(new URL(url).pathname).toBe("/v2/trades");
  expect(param(url, "filter_type")).toBe("CASH");
  expect(param(url, "filter_amount")).toBe("10000");
  expect(param(url, "taker_only")).toBe("true");
  expect(param(url, "limit")).toBe("500");
  // v2 rejects `offset` with 400 even when it is 0 — it must never be sent.
  expect(param(url, "offset")).toBeNull();
  expect(param(url, "cursor")).toBeNull();
  // snake_case v2 row → the internal camelCase Trade (v1 field names).
  expect(trades).toEqual([
    {
      proxyWallet: "0xw",
      side: "BUY",
      asset: "123",
      conditionId: "0xcond",
      size: 5168.75,
      price: 0.999,
      timestamp: 1700000000,
      title: "M",
      slug: "s",
      eventSlug: "ev",
      outcome: "Yes",
      outcomeIndex: 1,
      transactionHash: "0xtx",
    },
  ]);
});

it("salvages valid rows and drops malformed ones instead of falling back to raw", async () => {
  // One bad row (size missing → notionalUsd would be NaN and slip past every
  // filter) mixed with a good one: the good row survives, the bad one is
  // dropped, and the warn names the first issue path for diagnosability.
  const good = trade({ transaction_hash: "0xgood" });
  const bad = trade({ transaction_hash: "0xbad" }) as Record<string, unknown>;
  delete bad.size;
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(okPage([good, bad])));
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  const trades = await getLargeTrades(10000);
  expect(trades.map((t) => t.transactionHash)).toEqual(["0xgood"]);
  expect(warnSpy).toHaveBeenCalledWith(
    expect.stringContaining("dropped 1/2 malformed row(s)"),
  );
  expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("size"));
  warnSpy.mockRestore();
});

it("treats a v1-shaped bare-array body as an empty page, with a warning", () => {
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(parseTradesPage([trade()], "t")).toEqual({
    rows: [],
    rawCount: 0,
    nextCursor: null,
  });
  expect(warnSpy).toHaveBeenCalledWith(
    expect.stringContaining("not a {data, pagination} page"),
  );
  warnSpy.mockRestore();
});

it("reads data:null as an empty page and only continues on a live next_cursor", () => {
  // A documented miss is `data: null`, never an error.
  expect(
    parseTradesPage(
      { data: null, pagination: { has_more: false, next_cursor: null } },
      "t",
    ),
  ).toEqual({ rows: [], rawCount: 0, nextCursor: null });
  // has_more:false ends the walk even if a cursor string is present.
  expect(
    parseTradesPage(
      { data: [], pagination: { has_more: false, next_cursor: "c" } },
      "t",
    ).nextCursor,
  ).toBeNull();
  expect(parseTradesPage(body([trade()], "c2"), "t").nextCursor).toBe("c2");
});

it("tradesPageUrl scopes a market with `condition` (v2 rejects `market`) and URL-encodes the cursor", () => {
  const first = tradesPageUrl({ minUsd: 500, condition: "0xc1" }, null, 250);
  expect(param(first, "condition")).toBe("0xc1");
  expect(param(first, "market")).toBeNull();
  expect(param(first, "limit")).toBe("250");
  // Cursors are opaque base64 — '+', '/' and '=' must survive the round trip.
  const next = tradesPageUrl(
    { minUsd: 500, condition: "0xc1" },
    "eyJ+a/b==",
    250,
  );
  expect(param(next, "cursor")).toBe("eyJ+a/b==");
  // The cursor carries its own page size: `limit` is first-page only.
  expect(param(next, "limit")).toBeNull();
  expect(param(next, "condition")).toBe("0xc1");
  expect(param(next, "filter_amount")).toBe("500");
});

// 点名补读（拆单聚合 S15）：按钱包和时间窗读，不带 CASH 下限，taker_only 两边都要能发。
it("walletTradesUrl asks one wallet's window with no CASH floor and an explicit taker_only", () => {
  const first = walletTradesUrl(
    {
      wallet: "0xABC",
      condition: "0xc1",
      side: "BUY",
      start: 1796264212.6,
      end: 1796264374.2,
      takerOnly: false,
    },
    null,
    500,
  );
  expect(new URL(first).pathname).toBe("/v2/trades");
  expect(param(first, "user")).toBe("0xabc");
  expect(param(first, "condition")).toBe("0xc1");
  expect(param(first, "side")).toBe("BUY");
  // Both ends inclusive: start floors, end ceils.
  expect(param(first, "start")).toBe("1796264212");
  expect(param(first, "end")).toBe("1796264375");
  expect(param(first, "taker_only")).toBe("false");
  expect(param(first, "filter_type")).toBeNull();
  expect(param(first, "filter_amount")).toBeNull();
  expect(param(first, "limit")).toBe("500");
  expect(param(first, "offset")).toBeNull();
  const next = walletTradesUrl(
    { wallet: "0xabc", start: 1, end: 2, takerOnly: true },
    "eyJ+a/b==",
    500,
  );
  expect(param(next, "taker_only")).toBe("true");
  expect(param(next, "cursor")).toBe("eyJ+a/b==");
  expect(param(next, "limit")).toBeNull();
  expect(param(next, "condition")).toBeNull();
  expect(param(next, "side")).toBeNull();
});

it("getWalletTrades walks the cursor pages and says when the page budget cut the window short", async () => {
  const q = { wallet: "0xw", start: 100, end: 300, takerOnly: true };
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(
      okPage([trade({ timestamp: 300, transaction_hash: "0xa" })], "c1"),
    )
    .mockResolvedValueOnce(
      okPage([trade({ timestamp: 200, transaction_hash: "0xb" })], null),
    );
  vi.stubGlobal("fetch", fetchMock);
  const done = await getWalletTrades(q);
  expect(done.rows.map((t) => t.transactionHash)).toEqual(["0xa", "0xb"]);
  expect(done.truncated).toBe(false);
  expect(param(fetchMock.mock.calls[1][0] as string, "cursor")).toBe("c1");
  expect(param(fetchMock.mock.calls[1][0] as string, "user")).toBe("0xw");

  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(okPage([trade({ timestamp: 250 })], "m1"))
      .mockResolvedValueOnce(okPage([trade({ timestamp: 240 })], "m2")),
  );
  const cut = await getWalletTrades(q, { maxPages: 2 });
  expect(cut.rows).toHaveLength(2);
  expect(cut.truncated).toBe(true);
});

it("getWalletTrades throws on a non-ok answer instead of returning a partial window", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(okPage([trade()], "c1"))
    .mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({}) });
  vi.stubGlobal("fetch", fetchMock);
  await expect(
    getWalletTrades({ wallet: "0xw", start: 1, end: 2, takerOnly: false }),
  ).rejects.toThrow("getWalletTrades 400");
});

// 合单的对手盘（拆单聚合 S28）：按市场读，不带 CASH 下限和 user，taker_only 两边都要能发。
it("marketTradesUrl asks one market with no CASH floor and an explicit taker_only", () => {
  const first = marketTradesUrl(
    { condition: "0xc1", takerOnly: false },
    null,
    500,
  );
  expect(new URL(first).pathname).toBe("/v2/trades");
  expect(param(first, "condition")).toBe("0xc1");
  expect(param(first, "taker_only")).toBe("false");
  expect(param(first, "filter_type")).toBeNull();
  expect(param(first, "user")).toBeNull();
  expect(param(first, "limit")).toBe("500");
  const next = marketTradesUrl(
    { condition: "0xc1", takerOnly: true },
    "c/1",
    500,
  );
  expect(param(next, "taker_only")).toBe("true");
  expect(param(next, "cursor")).toBe("c/1");
  expect(param(next, "limit")).toBeNull();
});

it("getMarketTrades walks back until it passes untilTs, and says when the page budget ran out first", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(
      okPage([trade({ timestamp: 300 }), trade({ timestamp: 250 })], "c1"),
    )
    .mockResolvedValueOnce(
      okPage([trade({ timestamp: 200 }), trade({ timestamp: 150 })], "c2"),
    );
  vi.stubGlobal("fetch", fetchMock);
  const done = await getMarketTrades(
    { condition: "0xc", takerOnly: false },
    { untilTs: 180 },
  );
  expect(done).toMatchObject({ pages: 2, oldestTs: 150, truncated: false });
  expect(done.rows).toHaveLength(4);
  expect(fetchMock).toHaveBeenCalledTimes(2);

  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(okPage([trade({ timestamp: 300 })], "c1"))
      .mockResolvedValueOnce(okPage([trade({ timestamp: 290 })], "c2"))
      .mockResolvedValueOnce(okPage([trade({ timestamp: 280 })], "c3")),
  );
  const cut = await getMarketTrades(
    { condition: "0xc", takerOnly: true },
    { untilTs: 100, maxPages: 3 },
  );
  expect(cut).toMatchObject({ pages: 3, oldestTs: 280, truncated: true });

  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(okPage([trade()], "c1"))
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        json: async () => ({}),
      }),
  );
  await expect(
    getMarketTrades({ condition: "0xc", takerOnly: false }, { attempts: 1 }),
  ).rejects.toThrow("getMarketTrades 429");
});

it("warns when the page budget runs out with more rows behind it", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(okPage([trade()], "c1")));
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  await getLargeTrades(10000, 1); // one page, and the feed has more
  expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("may be missed"));
  warnSpy.mockRestore();
});

it("getLargeTrades does not warn when the feed has no further page", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(okPage([trade()], null)));
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  const trades = await getLargeTrades(10000, 1);
  expect(trades).toHaveLength(1);
  expect(warnSpy).not.toHaveBeenCalled();
  warnSpy.mockRestore();
});

it("every read of the feed asks a URL nobody asked before, and one walk keeps one value", async () => {
  // The same URL kept answering from one frozen copy for minutes (2026-12-24),
  // so two polls must never share a URL; pages of one walk must, or the cursor
  // would be sent with filters other than the ones it was issued for.
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(okPage([trade({ timestamp: 2000 })], "c1"))
    .mockResolvedValueOnce(okPage([]))
    .mockResolvedValue(okPage([]));
  vi.stubGlobal("fetch", fetchMock);
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  await getLargeTrades(10000, 2, {
    sinceSec: 1000,
    maxPages: 2,
    hasSeenAny: () => false,
  });
  await getLargeTrades(10000, 2);
  await getTradesWindow({ minUsd: 10000, sinceSec: 1000 });
  await getWalletTrades({ wallet: "0xW", start: 1, end: 2, takerOnly: true });
  await getMarketTrades({ condition: "0xc", takerOnly: false });
  const cbs = fetchMock.mock.calls.map((c) => param(c[0] as string, "_cb"));
  expect(cbs).toHaveLength(6);
  expect(cbs.every((v) => v != null && v !== "")).toBe(true);
  expect(cbs[1]).toBe(cbs[0]); // page 2 of the first walk
  expect(new Set(cbs).size).toBe(5);
  warnSpy.mockRestore();
});

it("falls back to the plain URL when the feed refuses the cache-buster, instead of going silent", async () => {
  const answer = (url: string) =>
    param(url, "_cb") != null
      ? { ok: false, status: 400, json: async () => ({}) }
      : okPage([trade({ transaction_hash: "0xok" })]);
  const fetchMock = vi.fn(async (url: string) => answer(url));
  vi.stubGlobal("fetch", fetchMock);
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  const trades = await getLargeTrades(10000);
  expect(trades.map((t) => t.transactionHash)).toEqual(["0xok"]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(warnSpy).toHaveBeenCalledWith(
    expect.stringContaining("refused the cache-buster"),
  );
  const win = await getTradesWindow({ minUsd: 10000, sinceSec: 1 });
  expect(win.trades).toHaveLength(1);
  warnSpy.mockRestore();
});

it("getLargeTrades tops up with the next cursor page when a page is entirely unseen and in-window", async () => {
  const sinceSec = 1000;
  const page0 = [
    trade({ timestamp: 2000, transaction_hash: "0xa" }),
    trade({ timestamp: 1999, transaction_hash: "0xb" }),
  ];
  // Second page reaches the window edge mid-page: 0xc kept, the old row stops.
  const page1 = [
    trade({ timestamp: 1998, transaction_hash: "0xc" }),
    trade({ timestamp: 500, transaction_hash: "0xold" }),
  ];
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(okPage(page0, "c1"))
    .mockResolvedValueOnce(okPage(page1, "c2"));
  vi.stubGlobal("fetch", fetchMock);
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  const trades = await getLargeTrades(10000, 2, {
    sinceSec,
    maxPages: 3,
    hasSeenAny: () => false,
  });
  expect(trades.map((t) => t.transactionHash)).toEqual(["0xa", "0xb", "0xc"]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  const urls = fetchMock.mock.calls.map((c) => c[0] as string);
  expect(param(urls[0], "cursor")).toBeNull();
  expect(param(urls[0], "limit")).toBe("2");
  expect(param(urls[1], "cursor")).toBe("c1");
  expect(param(urls[1], "offset")).toBeNull();
  // Identical filters on every page — changing one re-anchors the feed.
  expect(param(urls[1], "filter_amount")).toBe("10000");
  expect(param(urls[1], "filter_type")).toBe("CASH");
  warnSpy.mockRestore();
});

it("getLargeTrades does NOT top up when the page already touches seen trades", async () => {
  const page0 = [
    trade({ timestamp: 2000, transaction_hash: "0xa" }),
    trade({ timestamp: 1999, transaction_hash: "0xseen" }),
  ];
  const fetchMock = vi.fn().mockResolvedValue(okPage(page0, "c1"));
  vi.stubGlobal("fetch", fetchMock);
  const trades = await getLargeTrades(10000, 2, {
    sinceSec: 1000,
    maxPages: 3,
    hasSeenAny: (rows) => rows.some((t) => t.transactionHash === "0xseen"),
  });
  expect(trades).toHaveLength(2); // fetched rows are still returned
  expect(fetchMock).toHaveBeenCalledTimes(1); // ...but no deeper page is requested
});

it("getLargeTrades warns 'may be missed' only when the top-up budget is exhausted", async () => {
  const sinceSec = 1000;
  const page = (tag: string) => [
    trade({ timestamp: 2000, transaction_hash: `${tag}a` }),
    trade({ timestamp: 1999, transaction_hash: `${tag}b` }),
  ];
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(okPage(page("0x0"), "c1"))
    .mockResolvedValueOnce(okPage(page("0x1"), "c2"));
  vi.stubGlobal("fetch", fetchMock);
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  const trades = await getLargeTrades(10000, 2, {
    sinceSec,
    maxPages: 2,
    hasSeenAny: () => false,
  });
  expect(trades).toHaveLength(4);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("may be missed"));
  warnSpy.mockRestore();
});

it("getLargeTrades degrades a failed top-up page to the fetched prefix (first-page failure still throws)", async () => {
  const page0 = [
    trade({ timestamp: 2000, transaction_hash: "0xa" }),
    trade({ timestamp: 1999, transaction_hash: "0xb" }),
  ];
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(okPage(page0, "c1"))
    .mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({}) });
  vi.stubGlobal("fetch", fetchMock);
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  const trades = await getLargeTrades(10000, 2, {
    sinceSec: 1000,
    maxPages: 3,
    hasSeenAny: () => false,
  });
  expect(trades).toHaveLength(2);
  expect(warnSpy).toHaveBeenCalledWith(
    expect.stringContaining("keeping 2 fetched rows"),
  );
  warnSpy.mockRestore();

  // First-page failure remains a hard error — e.g. the retired v1's 410.
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue({ ok: false, status: 410, json: async () => ({}) }),
  );
  await expect(getLargeTrades(10000, 2)).rejects.toThrow("getLargeTrades 410");
});

it("getTradesWindow stops at the first row older than sinceSec (in-window only, truncated:false)", async () => {
  // Single page mixing in-window and out-of-window rows; the second row is
  // older. The feed has more pages, but the window edge is already reached.
  const sinceSec = 1700000000;
  const page = [
    trade({ timestamp: sinceSec + 100, transaction_hash: "0xa" }), // in window
    trade({ timestamp: sinceSec - 1, transaction_hash: "0xb" }), // older -> stop here
    trade({ timestamp: sinceSec + 50, transaction_hash: "0xc" }), // never reached
  ];
  const fetchMock = vi.fn().mockResolvedValue(okPage(page, "c1"));
  vi.stubGlobal("fetch", fetchMock);
  const { trades, truncated } = await getTradesWindow({
    minUsd: 10000,
    sinceSec,
  });
  expect(truncated).toBe(false);
  expect(trades).toHaveLength(1);
  expect(trades[0].transactionHash).toBe("0xa");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("getTradesWindow puts side=BUY in the request URL", async () => {
  const fetchMock = vi.fn().mockResolvedValue(okPage([]));
  vi.stubGlobal("fetch", fetchMock);
  await getTradesWindow({
    minUsd: 10000,
    side: "BUY",
    sinceSec: 1700000000,
  });
  const url = fetchMock.mock.calls[0][0] as string;
  expect(param(url, "side")).toBe("BUY");
});

it("getTradesWindow follows next_cursor with identical filters until the feed ends", async () => {
  const sinceSec = 1000;
  const fetchMock = vi.fn(async (url: string) => {
    const cursor = param(url, "cursor");
    if (cursor == null)
      return okPage([trade({ timestamp: 2000, transaction_hash: "0xa" })], "c+/1=");
    if (cursor === "c+/1=")
      return okPage([trade({ timestamp: 1900, transaction_hash: "0xb" })], "c2");
    if (cursor === "c2")
      return okPage([trade({ timestamp: 1800, transaction_hash: "0xc" })], null);
    throw new Error(`unexpected request ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  const { trades, truncated } = await getTradesWindow({
    minUsd: 10000,
    side: "SELL",
    sinceSec,
  });
  // next_cursor:null inside the window = the feed itself ended: complete.
  expect(truncated).toBe(false);
  expect(trades.map((t) => t.transactionHash)).toEqual(["0xa", "0xb", "0xc"]);
  const urls = fetchMock.mock.calls.map((c) => c[0] as string);
  expect(urls).toHaveLength(3);
  for (const u of urls) {
    expect(param(u, "side")).toBe("SELL");
    expect(param(u, "filter_amount")).toBe("10000");
    expect(param(u, "offset")).toBeNull();
  }
  expect(param(urls[1], "limit")).toBeNull(); // the cursor fixes the page size
});

it("getTradesWindow keeps walking past a short or EMPTY page that still has a cursor", async () => {
  // has_more is exact: an empty page is not the end of the feed.
  const sinceSec = 1000;
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(okPage([], "c1"))
    .mockResolvedValueOnce(
      okPage([trade({ timestamp: 2000, transaction_hash: "0xa" })], "c2"),
    )
    .mockResolvedValueOnce(
      okPage([trade({ timestamp: 900, transaction_hash: "0xold" })], "c3"),
    );
  vi.stubGlobal("fetch", fetchMock);
  const { trades, truncated } = await getTradesWindow({
    minUsd: 10000,
    sinceSec,
  });
  expect(truncated).toBe(false);
  expect(trades.map((t) => t.transactionHash)).toEqual(["0xa"]);
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it("getTradesWindow stops (truncated) on a cursor that does not advance instead of looping", async () => {
  const fetchMock = vi.fn(async (url: string) =>
    okPage(
      [trade({ timestamp: 2000, transaction_hash: `0x${param(url, "cursor")}` })],
      "same",
    ),
  );
  vi.stubGlobal("fetch", fetchMock);
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { trades, truncated } = await getTradesWindow({
    minUsd: 10000,
    sinceSec: 1000,
  });
  expect(truncated).toBe(true);
  expect(fetchMock).toHaveBeenCalledTimes(2); // first page, then "same" once
  expect(trades).toHaveLength(2);
  expect(warnSpy).toHaveBeenCalledWith(
    expect.stringContaining("cursor did not advance"),
  );
  warnSpy.mockRestore();
});

it("getTradesWindow returns truncated:true when it hits the page cap with all rows in-window", async () => {
  const sinceSec = 1700000000;
  let n = 0;
  // Every page is 500 rows, all newer than sinceSec -> never reaches the edge.
  const fetchMock = vi.fn(async () =>
    okPage(
      Array.from({ length: 500 }, (_, i) =>
        trade({ timestamp: sinceSec + 1000, transaction_hash: `0x${n}-${i}` }),
      ),
      `c${++n}`,
    ),
  );
  vi.stubGlobal("fetch", fetchMock);
  const { trades, truncated } = await getTradesWindow({
    minUsd: 10000,
    sinceSec,
    maxPages: 2,
  });
  expect(truncated).toBe(true);
  expect(trades).toHaveLength(1000); // 2 pages
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("getTradesWindow keeps v1's 3000-row reach as its depth budget and reports truncated", async () => {
  const sinceSec = 1700000000;
  let n = 0;
  // 500 RAW rows per page, one of them malformed: depth counts raw rows (the
  // dropped row still occupied the page), exactly like v1's offset did.
  const fetchMock = vi.fn(async () => {
    const rows: Record<string, unknown>[] = Array.from(
      { length: 500 },
      (_, i) =>
        trade({ timestamp: sinceSec + 1000, transaction_hash: `0x${n}-${i}` }),
    );
    delete rows[0].size;
    return okPage(rows, `c${++n}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { trades, truncated } = await getTradesWindow({
    minUsd: 2000,
    sinceSec,
    maxPages: 20,
  });
  expect(truncated).toBe(true);
  // Pages at depth 0..3000 are walked (7 pages); depth 3500 is never asked for.
  expect(fetchMock).toHaveBeenCalledTimes(7);
  expect(trades).toHaveLength(7 * 499);
  expect(warnSpy).toHaveBeenCalledWith(
    expect.stringContaining("depth budget 3000 reached"),
  );
  warnSpy.mockRestore();
});

it("getTradesWindow takes a deeper row budget (maxDepth) and sizes its page guard from it", async () => {
  const sinceSec = 1700000000;
  let n = 0;
  const fetchMock = vi.fn(async () =>
    okPage(
      Array.from({ length: 250 }, (_, i) =>
        trade({ timestamp: sinceSec + 1000, transaction_hash: `0x${n}-${i}` }),
      ),
      `c${++n}`,
    ),
  );
  vi.stubGlobal("fetch", fetchMock);
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { trades, truncated } = await getTradesWindow({
    minUsd: 2000,
    sinceSec,
    maxDepth: 5000,
  });
  expect(truncated).toBe(true);
  // 250-row pages at depth 0..5000 → 21 pages; the guard (ceil(5000/250)+8 =
  // 28) never binds, so the walk reaches past v1's 3000 rows.
  expect(fetchMock).toHaveBeenCalledTimes(21);
  expect(trades).toHaveLength(21 * 250);
  expect(warnSpy).toHaveBeenCalledWith(
    expect.stringContaining("depth budget 5000 reached"),
  );
  warnSpy.mockRestore();
});

it("getTradesWindowDeep passes maxDepth to both sides", async () => {
  const sinceSec = 1700000000;
  let n = 0;
  const fetchMock = vi.fn(async () =>
    okPage(
      Array.from({ length: 250 }, (_, i) =>
        trade({ timestamp: sinceSec + 1000, transaction_hash: `0x${n}-${i}` }),
      ),
      `c${++n}`,
    ),
  );
  vi.stubGlobal("fetch", fetchMock);
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  await getTradesWindowDeep({ minUsd: 2000, sinceSec, maxDepth: 500 });
  // Each side: pages at depth 0, 250, 500 → 3; then 750 > 500 stops it.
  expect(fetchMock).toHaveBeenCalledTimes(6);
  warnSpy.mockRestore();
});

it("skips combo / unlabeled fills (outcome_index 999 or no outcome) without counting them as malformed", async () => {
  // Live shape of a combo fill on 2026-11-03: a 0x03… combo condition, the
  // legs joined with AND, no outcome / slug / event_slug, index 999.
  const combo = trade({
    condition_id: "0x03843c2584abeef381dea6121a19f33e7f0000000000000000000000000000",
    title: "Tennis: A vs B AND Counter-Strike: C vs D",
    slug: "",
    event_slug: "",
    outcome: "",
    outcome_index: 999,
    transaction_hash: "0xcombo",
  });
  const labelOnly = trade({ outcome_index: 999, transaction_hash: "0x999" });
  const noOutcome = trade({ outcome: " ", transaction_hash: "0xblank" });
  const good = trade({ outcome_index: 1, outcome: "No", transaction_hash: "0xgood" });
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(okPage([combo, labelOnly, noOutcome, good])),
  );
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  const trades = await getLargeTrades(10000, 500, { maxPages: 1 });
  expect(trades.map((t) => t.transactionHash)).toEqual(["0xgood"]);
  expect(warnSpy).not.toHaveBeenCalledWith(
    expect.stringContaining("malformed"),
  );
  expect(logSpy).toHaveBeenCalledWith(
    expect.stringContaining("skipped 3/4 unlabeled row(s)"),
  );
  // The engine re-reads the same page every few seconds: the skip is not
  // re-logged on the next poll.
  logSpy.mockClear();
  await getLargeTrades(10000, 500, { maxPages: 1 });
  expect(logSpy).not.toHaveBeenCalled();
  warnSpy.mockRestore();
  logSpy.mockRestore();
});

it("isUnlabeledTrade flags the 999 sentinel and a blank outcome only", () => {
  expect(isUnlabeledTrade({ outcomeIndex: 999, outcome: "Yes" })).toBe(true);
  expect(isUnlabeledTrade({ outcomeIndex: 0, outcome: "" })).toBe(true);
  expect(isUnlabeledTrade({ outcomeIndex: 0, outcome: "Yes" })).toBe(false);
  expect(isUnlabeledTrade({ outcomeIndex: 1, outcome: "Team Falcons" })).toBe(
    false,
  );
});

it("getTradesWindow degrades a mid-walk 400 (rejected cursor) to a truncated window", async () => {
  const sinceSec = 1700000000;
  const page0 = Array.from({ length: 500 }, (_, i) =>
    trade({ timestamp: sinceSec + 1000, transaction_hash: `0x${i}` }),
  );
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(okPage(page0, "c1"))
    .mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({}) });
  vi.stubGlobal("fetch", fetchMock);
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { trades, truncated } = await getTradesWindow({
    minUsd: 2000,
    sinceSec,
  });
  expect(truncated).toBe(true);
  expect(trades).toHaveLength(500); // the fetched prefix survives
  expect(warnSpy).toHaveBeenCalledWith(
    expect.stringContaining("cursor rejected"),
  );
  warnSpy.mockRestore();
});

it("getTradesWindow still throws on a FIRST-page 400 (genuinely bad request)", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue({ ok: false, status: 400, json: async () => ({}) }),
  );
  await expect(
    getTradesWindow({ minUsd: 2000, sinceSec: 1700000000 }),
  ).rejects.toThrow("400");
});

it("getTradesWindow surfaces a FIRST-page 410 (retired route) as 'getTradesWindow 410'", async () => {
  // The exact failure the scanner showed once Data API v1 was retired: a
  // non-transient first-page status is a real error, not an empty window.
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue({ ok: false, status: 410, json: async () => ({}) }),
  );
  await expect(
    getTradesWindow({ minUsd: 10000, sinceSec: 1700000000 }),
  ).rejects.toThrow("getTradesWindow 410");
});

it("getTradesWindowDeep gives each side its own depth budget and trims to the newest truncation edge", async () => {
  const sinceSec = 1000;
  // BUY side: one page (maxPages=1) of in-window rows with more behind it →
  // truncated, oldest 1501.
  const buyPage = Array.from({ length: 500 }, (_, i) =>
    trade({ side: "BUY", timestamp: 2000 - i, transaction_hash: `0xb${i}` }),
  );
  // SELL side: complete — one row newer than the BUY edge, one older.
  const sellPage = [
    trade({ side: "SELL", timestamp: 1900, transaction_hash: "0xs1" }),
    trade({ side: "SELL", timestamp: 1200, transaction_hash: "0xs2" }), // older than BUY edge → dropped
    trade({ side: "SELL", timestamp: 900, transaction_hash: "0xs3" }), // out of window → stops SELL sweep
  ];
  const fetchMock = vi.fn(async (url: string) =>
    param(url, "side") === "BUY" ? okPage(buyPage, "cb") : okPage(sellPage, "cs"),
  );
  vi.stubGlobal("fetch", fetchMock);
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { trades, truncated, effectiveSinceSec, sideFailed } =
    await getTradesWindowDeep({
      minUsd: 2000,
      sinceSec,
      maxPages: 1,
    });
  expect(truncated).toBe(true);
  // Running out of depth is not a failed side: both sides are whole from the edge.
  expect(sideFailed).toBe(false);
  expect(effectiveSinceSec).toBe(1501); // BUY's oldest fetched row
  // 500 BUY rows + the one SELL row inside the complete window.
  expect(trades).toHaveLength(501);
  expect(trades.some((t) => t.transactionHash === "0xs2")).toBe(false);
  // Merged output is newest-first.
  expect(trades[0].timestamp).toBe(2000);
  warnSpy.mockRestore();
});

it("getTradesWindowDeep merges complete sides untruncated and dedups re-served rows", async () => {
  const sinceSec = 1000;
  const dupe = trade({ side: "BUY", timestamp: 1500, transaction_hash: "0xa" });
  const buyPage = [
    dupe,
    { ...dupe }, // pagination re-serve of the same fill
    trade({ side: "BUY", timestamp: 900, transaction_hash: "0xold" }), // edge
  ];
  const sellPage = [
    trade({ side: "SELL", timestamp: 1400, transaction_hash: "0xs" }),
    trade({ side: "SELL", timestamp: 800, transaction_hash: "0xsold" }),
  ];
  const fetchMock = vi.fn(async (url: string) =>
    okPage(param(url, "side") === "BUY" ? buyPage : sellPage, "more"),
  );
  vi.stubGlobal("fetch", fetchMock);
  const { trades, truncated, effectiveSinceSec } = await getTradesWindowDeep({
    minUsd: 2000,
    sinceSec,
  });
  expect(truncated).toBe(false);
  expect(effectiveSinceSec).toBe(sinceSec);
  expect(trades).toHaveLength(2); // dupe collapsed, out-of-window rows gone
  expect(trades.map((t) => t.transactionHash)).toEqual(["0xa", "0xs"]);
});

it("getTradesWindow retries a transient 408 then succeeds", async () => {
  const sinceSec = 1700000000;
  const page = [
    trade({ timestamp: sinceSec + 100, transaction_hash: "0xa" }),
    trade({ timestamp: sinceSec - 1, transaction_hash: "0xb" }),
  ];
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce({ ok: false, status: 408, json: async () => ({}) })
    .mockResolvedValueOnce(okPage(page, "c1"));
  vi.stubGlobal("fetch", fetchMock);
  const { trades } = await getTradesWindow({ minUsd: 100000, sinceSec });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(trades).toHaveLength(1);
  expect(trades[0].transactionHash).toBe("0xa");
});

/* ---------------------------------------------------- transient degradation
 * The upstream can time out filling expensive cold-cache pages. Recovery
 * ladder: fetchWithRetry backoff → first-page shrink retry (250→125→60; a
 * cursor page can't shrink, its cursor fixes the size) → keep-the-prefix
 * degradation (mid-window) / throw (first page). These tests exhaust
 * fetchWithRetry's backoff, so they run on fake timers.
 */

const status408 = { ok: false, status: 408, json: async () => ({}) };
// Collapse fetchWithRetry's identical retry attempts so assertions see the
// logical page sequence.
const distinctUrls = (fetchMock: { mock: { calls: unknown[][] } }) =>
  fetchMock.mock.calls
    .map((c) => c[0] as string)
    .filter((u, i, a) => i === 0 || u !== a[i - 1]);
const pageKey = (url: string) =>
  param(url, "cursor") != null
    ? `cursor=${param(url, "cursor")}`
    : `limit=${param(url, "limit")}`;

it("getTradesWindow shrinks the FIRST page when a 408 survives the backoff", async () => {
  vi.useFakeTimers();
  try {
    const sinceSec = 1000;
    const mkRows = (start: number, n: number) =>
      Array.from({ length: n }, (_, i) =>
        trade({ timestamp: 2000, transaction_hash: `0x${start + i}` }),
      );
    const fetchMock = vi.fn(async (url: string) => {
      const key = pageKey(url);
      // The full-size first-page query 408s every attempt; the halved one works.
      if (key === "limit=250") return status408;
      if (key === "limit=125") return okPage(mkRows(0, 125), "c1");
      if (key === "cursor=c1") return okPage(mkRows(125, 10), null); // feed ends
      throw new Error(`unexpected request ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const promise = getTradesWindow({ minUsd: 10000, sinceSec });
    await vi.runAllTimersAsync();
    const { trades, truncated } = await promise;
    expect(truncated).toBe(false);
    expect(trades).toHaveLength(135);
    // No dupes, no gaps across the mixed page sizes.
    expect(new Set(trades.map((t) => t.transactionHash)).size).toBe(135);
    expect(distinctUrls(fetchMock).map(pageKey)).toEqual([
      "limit=250",
      "limit=125",
      "cursor=c1",
    ]);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("retrying with limit=125"),
    );
    warnSpy.mockRestore();
  } finally {
    vi.useRealTimers();
  }
});

it("getTradesWindow degrades a mid-window 408 to the fetched prefix after retries (cursor pages are not shrunk)", async () => {
  vi.useFakeTimers();
  try {
    const sinceSec = 1000;
    const page0 = Array.from({ length: 250 }, (_, i) =>
      trade({ timestamp: 2000, transaction_hash: `0x${i}` }),
    );
    const fetchMock = vi.fn(async (url: string) =>
      param(url, "cursor") == null ? okPage(page0, "c1") : status408,
    );
    vi.stubGlobal("fetch", fetchMock);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const promise = getTradesWindow({ minUsd: 10000, sinceSec });
    await vi.runAllTimersAsync();
    const { trades, truncated } = await promise;
    expect(truncated).toBe(true);
    expect(trades).toHaveLength(250); // the fetched prefix survives
    // A cursor fixes its own page size, so no shrink ladder is attempted.
    expect(distinctUrls(fetchMock).map(pageKey)).toEqual([
      "limit=250",
      "cursor=c1",
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1 + 4); // page 0 + 4 retry attempts
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("transient 408 persisted after 250 rows"),
    );
    warnSpy.mockRestore();
  } finally {
    vi.useRealTimers();
  }
});

it("getTradesWindow still throws when the FIRST page 408s through retries and shrinks (no prefix to salvage)", async () => {
  vi.useFakeTimers();
  try {
    const fetchMock = vi.fn().mockResolvedValue(status408);
    vi.stubGlobal("fetch", fetchMock);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const promise = getTradesWindow({ minUsd: 10000, sinceSec: 1000 });
    const assertion = expect(promise).rejects.toThrow("getTradesWindow 408");
    await vi.runAllTimersAsync();
    await assertion;
    // 3 limit sizes × 4 fetchWithRetry attempts each.
    expect(fetchMock).toHaveBeenCalledTimes(12);
    warnSpy.mockRestore();
  } finally {
    vi.useRealTimers();
  }
});

it("getTradesWindowDeep degrades to the surviving side when one side fails outright", async () => {
  vi.useFakeTimers();
  try {
    const sinceSec = 1000;
    const buyPage = [
      trade({ side: "BUY", timestamp: 1900, transaction_hash: "0xb1" }),
      trade({ side: "BUY", timestamp: 1500, transaction_hash: "0xb2" }),
      trade({ side: "BUY", timestamp: 900, transaction_hash: "0xbold" }), // window edge
    ];
    const fetchMock = vi.fn(async (url: string) =>
      param(url, "side") === "BUY" ? okPage(buyPage, "c1") : status408,
    );
    vi.stubGlobal("fetch", fetchMock);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const promise = getTradesWindowDeep({ minUsd: 10000, sinceSec });
    await vi.runAllTimersAsync();
    const { trades, truncated, effectiveSinceSec, sideFailed } = await promise;
    expect(truncated).toBe(true);
    // The rows are one side's only: a consumer that needs both must skip them.
    expect(sideFailed).toBe(true);
    // Honest coverage only reaches back to the survivor's own oldest row.
    expect(effectiveSinceSec).toBe(1500);
    expect(trades.map((t) => t.transactionHash)).toEqual(["0xb1", "0xb2"]);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("SELL side failed"),
    );
    warnSpy.mockRestore();
  } finally {
    vi.useRealTimers();
  }
});

it("getTradesWindowDeep reports zero coverage (empty window, effectiveSinceSec=now) when the survivor is empty", async () => {
  vi.useFakeTimers();
  try {
    const fetchMock = vi.fn(async (url: string) =>
      param(url, "side") === "BUY"
        ? okPage([])
        : { ok: false, status: 503, json: async () => ({}) },
    );
    vi.stubGlobal("fetch", fetchMock);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const promise = getTradesWindowDeep({ minUsd: 10000, sinceSec: 1000 });
    await vi.runAllTimersAsync();
    const { trades, truncated, effectiveSinceSec } = await promise;
    expect(trades).toEqual([]);
    expect(truncated).toBe(true);
    // Fake timers freeze Date after runAllTimersAsync, so "now" is exact.
    expect(effectiveSinceSec).toBe(Math.floor(Date.now() / 1000));
    warnSpy.mockRestore();
  } finally {
    vi.useRealTimers();
  }
});

it("getTradesWindowDeep throws only when BOTH sides fail (keeps the getTradesWindow error shape)", async () => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(status408));
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const promise = getTradesWindowDeep({ minUsd: 10000, sinceSec: 1000 });
    const assertion = expect(promise).rejects.toThrow("getTradesWindow 408");
    await vi.runAllTimersAsync();
    await assertion;
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("BOTH sides failed"),
    );
    warnSpy.mockRestore();
  } finally {
    vi.useRealTimers();
  }
});
