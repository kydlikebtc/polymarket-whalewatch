import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchGammaPage,
  gammaPages,
  gammaQuery,
  KEYSET_MAX_LIMIT,
  keysetUrl,
  legacyUrl,
  readKeysetPage,
  readLegacyRows,
  resetGammaFallbackLog,
  type GammaFetcher,
  type GammaPageStep,
} from "./gammaClient";

const ok = (body: unknown) =>
  ({ ok: true, status: 200, json: async () => body }) as unknown as Response;
const status = (code: number) =>
  ({
    ok: false,
    status: code,
    json: async () => ({ error: "nope" }),
  }) as unknown as Response;

const isKeyset = (url: string) => /\/(markets|events)\/keyset(\?|$)/.test(url);

/** 按路由分派的假上游:keyset 一个处理函数,旧路由一个。 */
function fakeGamma(handlers: {
  keyset?: (url: URL) => Response | Promise<Response>;
  legacy?: (url: URL) => Response | Promise<Response>;
}) {
  const calls: string[] = [];
  const fetcher = vi.fn(async (raw: string) => {
    calls.push(raw);
    const u = new URL(raw);
    const h = isKeyset(raw) ? handlers.keyset : handlers.legacy;
    if (!h) throw new Error(`unexpected request ${raw}`);
    return h(u);
  });
  return { fetcher: fetcher as unknown as GammaFetcher, calls, mock: fetcher };
}

async function collect(
  it: AsyncGenerator<GammaPageStep>,
): Promise<GammaPageStep[]> {
  const out: GammaPageStep[] = [];
  for await (const p of it) out.push(p);
  return out;
}

beforeEach(() => {
  resetGammaFallbackLog();
});

describe("query strings", () => {
  it("repeats array params, skips null/undefined, encodes values", () => {
    expect(
      gammaQuery({
        condition_ids: ["0xa", "0xb"],
        closed: true,
        slug: "a b",
        limit: 100,
        skip: null,
        gone: undefined,
      }),
    ).toBe(
      "condition_ids=0xa&condition_ids=0xb&closed=true&slug=a%20b&limit=100",
    );
  });

  it("keyset URLs carry after_cursor only when there is one", () => {
    expect(keysetUrl("markets", { slug: "x" })).toBe(
      "https://gamma-api.polymarket.com/markets/keyset?slug=x",
    );
    expect(keysetUrl("events", { slug: "x" }, "abc=")).toBe(
      "https://gamma-api.polymarket.com/events/keyset?slug=x&after_cursor=abc%3D",
    );
    expect(keysetUrl("markets", {})).toBe(
      "https://gamma-api.polymarket.com/markets/keyset",
    );
    expect(legacyUrl("events", { slug: "x" })).toBe(
      "https://gamma-api.polymarket.com/events?slug=x",
    );
  });
});

describe("response shapes", () => {
  it("reads the keyset envelope (2026-11-04 live shape)", () => {
    const body = {
      $schema:
        "https://gamma-api.polymarket.com/schemas/MarketsKeysetResponse.json",
      markets: [{ conditionId: "0xa" }, "junk", { conditionId: "0xb" }],
      next_cursor: "Y3Vyc29y",
    };
    expect(readKeysetPage("markets", body)).toEqual({
      rows: [{ conditionId: "0xa" }, { conditionId: "0xb" }],
      nextCursor: "Y3Vyc29y",
    });
    // 最后一页:没有 next_cursor,或者是空串。
    expect(readKeysetPage("events", { events: [] })).toEqual({
      rows: [],
      nextCursor: null,
    });
    expect(readKeysetPage("events", { events: [], next_cursor: "" })).toEqual({
      rows: [],
      nextCursor: null,
    });
  });

  it("an unknown keyset shape is null, never an empty page", () => {
    expect(readKeysetPage("markets", [{ conditionId: "0xa" }])).toBeNull();
    expect(readKeysetPage("markets", { events: [] })).toBeNull();
    expect(readKeysetPage("markets", { markets: "x" })).toBeNull();
    expect(readKeysetPage("markets", null)).toBeNull();
  });

  it("legacy rows must be a bare array", () => {
    expect(readLegacyRows([{ a: 1 }, 2])).toEqual([{ a: 1 }]);
    expect(readLegacyRows({ markets: [] })).toBeNull();
  });
});

describe("fetchGammaPage", () => {
  it("uses keyset when it answers", async () => {
    const g = fakeGamma({
      keyset: () => ok({ markets: [{ conditionId: "0xa" }] }),
    });
    const page = await fetchGammaPage(
      "markets",
      { condition_ids: ["0xa"], limit: 100 },
      { label: "t", fetcher: g.fetcher },
    );
    expect(page).toEqual({
      rows: [{ conditionId: "0xa" }],
      nextCursor: null,
      via: "keyset",
    });
    expect(g.calls).toEqual([
      "https://gamma-api.polymarket.com/markets/keyset?condition_ids=0xa&limit=100",
    ]);
  });

  it("falls back to the legacy route with the same params, and says so once per label", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const g = fakeGamma({
      keyset: () => status(404),
      legacy: () => ok([{ conditionId: "0xa" }]),
    });
    const opts = { label: "t", fetcher: g.fetcher };
    const page = await fetchGammaPage(
      "markets",
      { slug: "s", closed: true },
      opts,
    );
    expect(page.via).toBe("legacy");
    expect(page.rows).toEqual([{ conditionId: "0xa" }]);
    expect(g.calls[1]).toBe(
      "https://gamma-api.polymarket.com/markets?slug=s&closed=true",
    );
    await fetchGammaPage("markets", { slug: "s" }, opts);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain("HTTP 404");
    // 另一个标签单独计
    await fetchGammaPage("markets", { slug: "s" }, { ...opts, label: "u" });
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it("falls back when keyset answers 2xx in a shape it cannot read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const g = fakeGamma({
      keyset: () => ok([{ slug: "e" }]),
      legacy: () => ok([{ slug: "e" }]),
    });
    const page = await fetchGammaPage(
      "events",
      { slug: "e" },
      { label: "t", fetcher: g.fetcher },
    );
    expect(page.via).toBe("legacy");
    expect(warn.mock.calls[0][0]).toContain("unrecognized response shape");
    warn.mockRestore();
  });

  it("falls back when the keyset request throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const g = fakeGamma({
      keyset: () => {
        throw new Error("socket hang up");
      },
      legacy: () => ok([]),
    });
    const page = await fetchGammaPage(
      "events",
      { slug: "e" },
      { label: "t", fetcher: g.fetcher },
    );
    expect(page).toEqual({ rows: [], nextCursor: null, via: "legacy" });
    warn.mockRestore();
  });

  it("throws with both reasons when both routes fail", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const g = fakeGamma({
      keyset: () => status(410),
      legacy: () => status(410),
    });
    await expect(
      fetchGammaPage(
        "markets",
        { slug: "s" },
        { label: "t", fetcher: g.fetcher },
      ),
    ).rejects.toThrow("gamma /markets: keyset HTTP 410, legacy HTTP 410");
    const g2 = fakeGamma({
      keyset: () => status(500),
      legacy: () => ok({ not: "an array" }),
    });
    await expect(
      fetchGammaPage(
        "markets",
        { slug: "s" },
        { label: "t", fetcher: g2.fetcher },
      ),
    ).rejects.toThrow("legacy unrecognized response shape");
    warn.mockRestore();
  });

  it("goes through the global fetch with retries by default", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 502 })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ events: [] }),
      });
    vi.stubGlobal("fetch", fetchMock);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const page = await fetchGammaPage("events", { slug: "e" }, { label: "t" });
    expect(page.via).toBe("keyset");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.headers).toEqual({ "User-Agent": "polymarket-whalewatch" });
    warn.mockRestore();
    vi.unstubAllGlobals();
  });
});

describe("gammaPages", () => {
  it("walks keyset by cursor until the cursor runs out", async () => {
    const g = fakeGamma({
      keyset: (u) => {
        const c = u.searchParams.get("after_cursor");
        if (c == null)
          return ok({ markets: [{ i: 1 }, { i: 2 }], next_cursor: "p2" });
        if (c === "p2") return ok({ markets: [{ i: 3 }], next_cursor: "p3" });
        return ok({ markets: [{ i: 4 }] });
      },
    });
    const pages = await collect(
      gammaPages(
        "markets",
        { closed: true, order: "closedTime", ascending: false },
        { label: "t", fetcher: g.fetcher, pageSize: 2, maxPages: 10 },
      ),
    );
    expect(pages.map((p) => p.rows.length)).toEqual([2, 1, 1]);
    expect(pages.map((p) => p.last)).toEqual([false, false, true]);
    expect(pages.every((p) => p.via === "keyset")).toBe(true);
    expect(g.calls[0]).toBe(
      "https://gamma-api.polymarket.com/markets/keyset?closed=true&order=closedTime&ascending=false&limit=2",
    );
    expect(g.calls[1]).toContain("after_cursor=p2");
    // keyset 没有 offset:带了会 422
    expect(g.calls.some((c) => c.includes("offset="))).toBe(false);
  });

  it("a keyset page that is short but has a cursor is not the end", async () => {
    // keyset 可能先按游标取一段再过滤(volume_num_min),页不满不代表到头。
    const g = fakeGamma({
      keyset: (u) =>
        u.searchParams.get("after_cursor") == null
          ? ok({ markets: [{ i: 1 }], next_cursor: "p2" })
          : ok({ markets: [], next_cursor: "p3" }),
    });
    const pages = await collect(
      gammaPages(
        "markets",
        {},
        { label: "t", fetcher: g.fetcher, pageSize: 100, maxPages: 10 },
      ),
    );
    expect(pages.map((p) => [p.rows.length, p.last])).toEqual([
      [1, false],
      [0, true], // 空页就停,不跟着游标空转
    ]);
  });

  it("stops at maxPages and clamps the page size to the keyset maximum", async () => {
    const g = fakeGamma({
      keyset: () => ok({ markets: [{ i: 1 }], next_cursor: "more" }),
    });
    const pages = await collect(
      gammaPages(
        "markets",
        {},
        { label: "t", fetcher: g.fetcher, pageSize: 500, maxPages: 3 },
      ),
    );
    expect(pages).toHaveLength(3);
    expect(pages[2].last).toBe(false);
    expect(g.calls[0]).toContain(`limit=${KEYSET_MAX_LIMIT}`);
  });

  it("first keyset page failing switches the whole walk to legacy offset paging", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const g = fakeGamma({
      keyset: () => status(404),
      legacy: (u) => {
        const offset = Number(u.searchParams.get("offset"));
        return ok(offset === 0 ? [{ i: 1 }, { i: 2 }] : [{ i: 3 }]);
      },
    });
    const pages = await collect(
      gammaPages(
        "markets",
        { closed: true },
        { label: "t", fetcher: g.fetcher, pageSize: 2, maxPages: 10 },
      ),
    );
    expect(pages.map((p) => [p.via, p.rows.length, p.last])).toEqual([
      ["legacy", 2, false],
      ["legacy", 1, true], // 旧路由:页不满就是到头
    ]);
    // keyset 只试一次,之后每页都直接走旧路由
    expect(g.calls.filter(isKeyset)).toHaveLength(1);
    expect(g.calls[1]).toBe(
      "https://gamma-api.polymarket.com/markets?closed=true&limit=2&offset=0",
    );
    expect(g.calls[2]).toContain("offset=2");
    warn.mockRestore();
  });

  it("keyset failing mid-walk throws instead of restarting by offset", async () => {
    const g = fakeGamma({
      keyset: (u) =>
        u.searchParams.get("after_cursor") == null
          ? ok({ markets: [{ i: 1 }], next_cursor: "p2" })
          : status(500),
      legacy: () => ok([{ i: 1 }]),
    });
    const seen: GammaPageStep[] = [];
    await expect(async () => {
      for await (const p of gammaPages(
        "markets",
        {},
        {
          label: "t",
          fetcher: g.fetcher,
          pageSize: 1,
          maxPages: 10,
        },
      )) {
        seen.push(p);
      }
    }).rejects.toThrow("gamma /markets/keyset page 2: HTTP 500");
    expect(seen).toHaveLength(1);
    expect(g.calls.some((c) => !isKeyset(c))).toBe(false);
  });

  it("both routes failing on the first page throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const g = fakeGamma({
      keyset: () => status(503),
      legacy: () => status(503),
    });
    await expect(
      collect(
        gammaPages(
          "markets",
          {},
          { label: "t", fetcher: g.fetcher, pageSize: 1, maxPages: 2 },
        ),
      ),
    ).rejects.toThrow("keyset HTTP 503, legacy HTTP 503");
    warn.mockRestore();
  });
});
