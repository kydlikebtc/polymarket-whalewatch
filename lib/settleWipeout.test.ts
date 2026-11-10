import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import type { GammaFetcher, GammaRow } from "./gammaClient";
import {
  HOLDERS_PER_SIDE,
  NEG_RISK_NO_BURN_ADDRESS,
  parseHoldersBody,
} from "./marketHolders";
import { DAY_SEC, HOUR_SEC } from "./seriesRollup";
import {
  HoldersHttpError,
  WIPEOUT_ABORT_AFTER,
  WIPEOUT_BACKFILL_SEC,
  WIPEOUT_CURSOR_KEY,
  WIPEOUT_GAPS_KEPT,
  WIPEOUT_GAPS_KEY,
  WIPEOUT_LOSER_KEEP_DAYS,
  WIPEOUT_MAX_ERRORS,
  WIPEOUT_MAX_TRIES,
  WIPEOUT_MIN_VOLUME_USD,
  WIPEOUT_OVERLAP_SEC,
  WIPEOUT_PER_PASS,
  WIPEOUT_RUN_KEY,
  WIPEOUT_TOP_LOSERS,
  fetchClosedHolders,
  listClosedMarkets,
  parseClosedRow,
  pruneWipeoutLosers,
  readWipeoutCoverage,
  resetWipeoutState,
  runWipeoutPass,
  summarizeLosingSide,
  wipeoutHourLine,
  wipeoutWarnLine,
  type HoldersFetcher,
  type WipeoutPassResult,
} from "./settleWipeout";

// 2026-11-10 06:00:00 UTC。
const NOW = Date.UTC(2026, 10, 10, 6, 0, 0) / 1000;

const cid = (n: number): string => `0x${n.toString(16).padStart(64, "0")}`;
const wallet = (n: number): string => `0x${n.toString(16).padStart(40, "0")}`;
const tokens = (n: number): [string, string] => [`${n}000`, `${n}111`];

/** gamma 的 closedTime 是这个样子(2026-11-10 实测,带微秒)。 */
const closedTime = (sec: number): string =>
  `${new Date(sec * 1000).toISOString().slice(0, 19).replace("T", " ")}.292779+00`;

/** 一行已结算的市场,字段和 2026-11-10 线上看到的一样;第一个结果赢。 */
function closedRow(n: number, closedAt: number, over: GammaRow = {}): GammaRow {
  return {
    conditionId: cid(n),
    slug: `market-${n}`,
    question: `Market ${n}?`,
    closed: true,
    closedTime: closedTime(closedAt),
    endDate: new Date((closedAt - 3 * HOUR_SEC) * 1000).toISOString(),
    gameStartTime: closedTime(closedAt - 3 * HOUR_SEC),
    outcomes: '["Warriors", "Pelicans"]',
    outcomePrices: '["1", "0"]',
    clobTokenIds: JSON.stringify(tokens(n)),
    volumeNum: 138_142.96881299998,
    negRisk: false,
    umaResolutionStatus: "resolved",
    events: [{ slug: `event-${n}`, title: `Event ${n}` }],
    ...over,
  };
}

interface H {
  w: number | string;
  shares: number;
  cost?: number | null;
  value?: number;
  idx?: number | null;
}

/** /v2/holders 的一组。losing = 结算后现价 0;idx 是持有人行上的 outcome_index。 */
function group(tokenId: string, idx: number, losing: boolean, hs: H[]) {
  return {
    token_id: tokenId,
    holders: hs.map((h) => ({
      proxy_wallet: typeof h.w === "string" ? h.w : wallet(h.w),
      amount: h.shares,
      outcome_index: h.idx === undefined ? idx : h.idx,
      name: "",
      pseudonym: "",
      entry_cost_usdc: h.cost === undefined ? h.shares * 0.5 : h.cost,
      current_price: losing ? 0 : 1,
      current_value: h.value ?? (losing ? 0 : h.shares),
      unrealized_pnl: 0,
    })),
  };
}

/** 市场 n(第一个结果赢)的持有人 body:输的一侧两个人,赢的一侧一个人。 */
const holdersBody = (
  n: number,
  losers: H[] = [
    { w: 1, shares: 1000 },
    { w: 2, shares: 400 },
  ],
) => ({
  data: [
    group(tokens(n)[0], 0, false, [{ w: 9, shares: 50 }]),
    group(tokens(n)[1], 1, true, losers),
  ],
  pagination: { has_more: true, next_cursor: "abc" },
});

/** gamma 列表:rows 从新到旧,按 limit 分页,游标是下一页的起始下标。 */
function gammaList(rows: GammaRow[]): {
  fetcher: GammaFetcher;
  urls: string[];
} {
  const urls: string[] = [];
  const fetcher: GammaFetcher = async (url) => {
    urls.push(url);
    const q = new URL(url).searchParams;
    const limit = Number(q.get("limit"));
    const from = Number(q.get("after_cursor") ?? "0");
    const page = rows.slice(from, from + limit);
    const next = from + limit < rows.length ? String(from + limit) : null;
    return Response.json({ markets: page, next_cursor: next });
  };
  return { fetcher, urls };
}

const conditionOf = (url: string): string =>
  new URL(url).searchParams.get("condition") ?? "";

/** 每个市场答它自己的 holdersBody;可以按市场改答法。 */
function holdersUpstream(
  over: Record<string, () => Response | Promise<Response>> = {},
): { fetcher: HoldersFetcher; urls: string[] } {
  const urls: string[] = [];
  const fetcher: HoldersFetcher = async (url) => {
    urls.push(url);
    const c = conditionOf(url);
    if (over[c]) return over[c]();
    return Response.json(holdersBody(Number(BigInt(c))));
  };
  return { fetcher, urls };
}

const records = (db: DB) =>
  db
    .prepare(
      `SELECT condition_id AS cid, closed_at AS closedAt, read_at AS readAt, market_id AS marketId,
              slug, title, event_slug AS eventSlug, event_title AS eventTitle, loser,
              loser_name AS loserName, winner_name AS winnerName, neg_risk AS negRisk, vol,
              holders, capped, shares, cost, cost_holders AS costHolders, cost_shares AS costShares
         FROM settle_wipeout ORDER BY closed_at, condition_id`,
    )
    .all() as Record<string, unknown>[];
const losers = (db: DB) =>
  db
    .prepare(
      `SELECT closed_at AS closedAt, wipeout_id AS id, rank, wallet, shares, cost, both_sides AS both
         FROM settle_wipeout_loser ORDER BY closed_at, wipeout_id, rank`,
    )
    .all() as {
    closedAt: number;
    id: number;
    rank: number;
    wallet: string;
    shares: number;
    cost: number | null;
    both: number;
  }[];
const configInt = (db: DB, key: string): number | null => {
  const row = db.prepare("SELECT value FROM config WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  return row ? Number(row.value) : null;
};

beforeEach(() => resetWipeoutState());

describe("parseClosedRow", () => {
  it("第一个结果赢:输的是第二个,名字、token、结算时刻都读出来", () => {
    const at = NOW - 1306; // 05:38:14
    const row = parseClosedRow(closedRow(7, at));
    expect(row).toEqual({
      kind: "market",
      market: {
        conditionId: cid(7),
        closedAt: at,
        slug: "market-7",
        title: "Market 7?",
        eventSlug: "event-7",
        eventTitle: "Event 7",
        loser: 1,
        loserName: "Pelicans",
        winnerName: "Warriors",
        negRisk: false,
        volume: 138_142.96881299998,
        tokenIds: tokens(7),
      },
    });
  });

  it("第二个结果赢:输的是第一个", () => {
    const row = parseClosedRow(
      closedRow(7, NOW - 60, { outcomePrices: '["0", "1"]', negRisk: true }),
    );
    expect(row?.kind).toBe("market");
    if (row?.kind !== "market") return;
    expect(row.market.loser).toBe(0);
    expect(row.market.loserName).toBe("Warriors");
    expect(row.market.winnerName).toBe("Pelicans");
    expect(row.market.negRisk).toBe(true);
  });

  it("成交不到下限、或者没有成交数的不记", () => {
    const small = closedRow(1, NOW - 60, {
      volumeNum: WIPEOUT_MIN_VOLUME_USD - 1,
    });
    expect(parseClosedRow(small)).toEqual({
      kind: "skip",
      reason: "small",
      conditionId: cid(1),
      closedAt: NOW - 60,
    });
    const none = closedRow(1, NOW - 60);
    delete none.volumeNum;
    expect(parseClosedRow(none)).toMatchObject({ reason: "small" });
    // 下限正好够:记。
    expect(
      parseClosedRow(
        closedRow(1, NOW - 60, { volumeNum: WIPEOUT_MIN_VOLUME_USD }),
      )?.kind,
    ).toBe("market");
  });

  it("短周期盘不记:5 分钟涨跌盘的 slug,或者窗口不超过 2 小时又没有开赛时刻", () => {
    const updown = closedRow(1, NOW - 60, {
      slug: `btc-updown-5m-${NOW - 600}`,
    });
    expect(parseClosedRow(updown)).toMatchObject({ reason: "short" });
    const hourly = closedRow(1, NOW - 60, {
      eventStartTime: new Date((NOW - 4000) * 1000).toISOString(),
      endDate: new Date((NOW - 400) * 1000).toISOString(),
    });
    delete hourly.gameStartTime;
    expect(parseClosedRow(hourly)).toMatchObject({ reason: "short" });
  });

  it("还在争议中的不记", () => {
    expect(
      parseClosedRow(
        closedRow(1, NOW - 60, { umaResolutionStatus: "disputed" }),
      ),
    ).toMatchObject({ reason: "disputed" });
  });

  it("没有一赢一输的不记:五五开、三个结果、贴近 1 和 0 的成交价、缺结算价", () => {
    for (const outcomePrices of [
      '["0.5", "0.5"]',
      '["1", "0", "0"]',
      '["1", "1"]',
      '["0.97", "0.03"]',
      // 收盘了还没出结果的市场,挂单簿最小一档上的价格:不是结算价。
      '["0.9999", "0.0001"]',
      '["0.0005", "0.9995"]',
      '["1", "0.001"]',
      "[]",
    ]) {
      expect(
        parseClosedRow(closedRow(1, NOW - 60, { outcomePrices })),
        outcomePrices,
      ).toMatchObject({ kind: "skip", reason: "no_loser" });
    }
    const noPrices = closedRow(1, NOW - 60, { lastTradePrice: 1 });
    delete noPrices.outcomePrices;
    expect(parseClosedRow(noPrices)).toMatchObject({ reason: "no_loser" });
    // 浮点误差以内算结算价。
    expect(
      parseClosedRow(
        closedRow(1, NOW - 60, { outcomePrices: '["0.9999999999", "1e-10"]' }),
      )?.kind,
    ).toBe("market");
  });

  it("这一行读不出来就是 null:没说 closed、结算时刻坏了、id 不对", () => {
    expect(
      parseClosedRow(closedRow(1, NOW - 60, { closed: false })),
    ).toBeNull();
    expect(
      parseClosedRow(closedRow(1, NOW - 60, { closedTime: "soon" })),
    ).toBeNull();
    expect(
      parseClosedRow(closedRow(1, NOW - 60, { conditionId: "0x12" })),
    ).toBeNull();
  });

  it("没给两个 token 就是 null,靠持有人行上的结果序号认", () => {
    const row = parseClosedRow(
      closedRow(1, NOW - 60, { clobTokenIds: '["only-one"]' }),
    );
    expect(row?.kind === "market" && row.market.tokenIds).toBeNull();
  });
});

describe("listClosedMarkets", () => {
  it("按结算时间从新到旧翻页,翻到 sinceSec 之前就停", async () => {
    // 250 行,一分钟一个,最新的在 NOW - 60。
    const rows = Array.from({ length: 250 }, (_, i) =>
      closedRow(i + 1, NOW - 60 * (i + 1)),
    );
    const { fetcher, urls } = gammaList(rows);
    const since = NOW - 60 * 130;
    const got = await listClosedMarkets({ sinceSec: since, fetcher });
    expect(got.rows).toHaveLength(130);
    expect(got.reachedSince).toBe(true);
    expect(got.pages).toBe(2);
    expect(got.oldestSeenAt).toBe(NOW - 60 * 200);
    const at = got.rows.map((r) =>
      r.kind === "market" ? r.market.closedAt : 0,
    );
    expect(at[0]).toBe(NOW - 60);
    expect(at[129]).toBe(since);
    expect([...at].sort((a, b) => b - a)).toEqual(at);

    const q = new URL(urls[0]).searchParams;
    expect(new URL(urls[0]).pathname).toBe("/markets/keyset");
    expect(q.get("closed")).toBe("true");
    expect(q.get("order")).toBe("closedTime");
    expect(q.get("ascending")).toBe("false");
    expect(q.get("volume_num_min")).toBe(String(WIPEOUT_MIN_VOLUME_USD));
    expect(q.get("limit")).toBe("100");
    expect(q.get("after_cursor")).toBeNull();
    expect(new URL(urls[1]).searchParams.get("after_cursor")).toBe("100");
  });

  it("列表到头了也算翻到了;同一个市场只留一次", async () => {
    const rows = [
      closedRow(1, NOW - 60),
      closedRow(1, NOW - 60),
      closedRow(2, NOW - 120, { volumeNum: 5 }),
    ];
    const got = await listClosedMarkets({
      sinceSec: NOW - DAY_SEC,
      fetcher: gammaList(rows).fetcher,
    });
    expect(got.reachedSince).toBe(true);
    expect(got.rows.map((r) => r.kind)).toEqual(["market", "skip"]);
  });

  it("页数用完了还没翻到:reachedSince 是 false", async () => {
    const rows = Array.from({ length: 250 }, (_, i) =>
      closedRow(i + 1, NOW - 60 * (i + 1)),
    );
    const got = await listClosedMarkets({
      sinceSec: NOW - DAY_SEC,
      fetcher: gammaList(rows).fetcher,
      maxPages: 2,
    });
    expect(got.reachedSince).toBe(false);
    expect(got.rows).toHaveLength(200);
    expect(got.pages).toBe(2);
  });

  it("gamma 两条路都不通就抛", async () => {
    await expect(
      listClosedMarkets({
        sinceSec: NOW - DAY_SEC,
        fetcher: async () => new Response("nope", { status: 503 }),
      }),
    ).rejects.toThrow(/503/);
  });
});

describe("summarizeLosingSide", () => {
  const market = { loser: 1 as const, tokenIds: tokens(5) };
  const parse = (body: unknown) => parseHoldersBody(body);

  it("取输的一侧:人数、份额、成本,清零最多的排前面", () => {
    const side = summarizeLosingSide(
      parse({
        data: [
          group(tokens(5)[0], 0, false, [
            { w: 2, shares: 70 },
            { w: 9, shares: 50 },
          ]),
          group(tokens(5)[1], 1, true, [
            { w: 1, shares: 1000, cost: 300.4 },
            { w: 2, shares: 400, cost: 380.2 },
            { w: 3, shares: 250, cost: null },
            { w: 4, shares: 90, cost: 0 },
          ]),
        ],
      }),
      market,
    );
    expect(side).toEqual({
      ok: true,
      reading: {
        holders: 4,
        capped: false,
        shares: 1740,
        cost: 300.4 + 380.2,
        costHolders: 2,
        costShares: 1400,
        losers: [
          { wallet: wallet(2), shares: 400, cost: 380.2, bothSides: true },
          { wallet: wallet(1), shares: 1000, cost: 300.4, bothSides: false },
          { wallet: wallet(3), shares: 250, cost: null, bothSides: false },
          { wallet: wallet(4), shares: 90, cost: null, bothSides: false },
        ],
      },
    });
  });

  it("给满 100 条是 capped;只留清零最多的 10 个", () => {
    const hs = Array.from({ length: HOLDERS_PER_SIDE }, (_, i) => ({
      w: i + 1,
      shares: 1000 - i,
      cost: i + 1, // 份额最少的成本最高
    }));
    const side = summarizeLosingSide(
      parse({ data: [group(tokens(5)[1], 1, true, hs)] }),
      market,
    );
    expect(side.ok).toBe(true);
    if (!side.ok) return;
    expect(side.reading.holders).toBe(100);
    expect(side.reading.capped).toBe(true);
    expect(side.reading.losers).toHaveLength(WIPEOUT_TOP_LOSERS);
    expect(side.reading.losers[0]).toMatchObject({
      wallet: wallet(100),
      cost: 100,
    });
    expect(side.reading.losers[9].cost).toBe(91);
  });

  it("负风险盘的销毁地址不算持有人", () => {
    const side = summarizeLosingSide(
      parse({
        data: [
          group(tokens(5)[1], 1, true, [
            { w: NEG_RISK_NO_BURN_ADDRESS, shares: 9_000_000, cost: 0 },
            { w: 1, shares: 100, cost: 40 },
          ]),
        ],
      }),
      market,
    );
    expect(side.ok && side.reading).toMatchObject({
      holders: 1,
      shares: 100,
      cost: 40,
    });
  });

  it("没有 token 时按持有人行上的结果序号认", () => {
    const side = summarizeLosingSide(parse(holdersBody(5)), {
      loser: 1,
      tokenIds: null,
    });
    expect(side.ok && side.reading.holders).toBe(2);
    // 第二个结果赢的市场:行上序号 0 的那一组才是输的一侧。
    const other = summarizeLosingSide(
      parse({
        data: [
          group(tokens(5)[0], 0, true, [{ w: 9, shares: 50 }]),
          group(tokens(5)[1], 1, false, [{ w: 1, shares: 1000 }]),
        ],
      }),
      { loser: 0, tokenIds: null },
    );
    expect(other.ok && other.reading.losers.map((l) => l.wallet)).toEqual([
      wallet(9),
    ]);
    // 说第一个结果输了,名单里它却还值钱:不记。
    expect(
      summarizeLosingSide(parse(holdersBody(5)), { loser: 0, tokenIds: null }),
    ).toEqual({ ok: false, reason: "unsettled" });
  });

  it("只有赢的一侧有人:输的一侧是 0,不是失败", () => {
    const side = summarizeLosingSide(
      parse({ data: [group(tokens(5)[0], 0, false, [{ w: 9, shares: 50 }])] }),
      market,
    );
    expect(side).toEqual({
      ok: true,
      reading: {
        holders: 0,
        capped: false,
        shares: 0,
        cost: 0,
        costHolders: 0,
        costShares: 0,
        losers: [],
      },
    });
  });

  it("一边都没给是 empty", () => {
    expect(summarizeLosingSide(parse({ data: [] }), market)).toEqual({
      ok: false,
      reason: "empty",
    });
    // 认不出是哪一边的组也不算数。
    expect(
      summarizeLosingSide(
        parse({
          data: [group("unknown", 0, true, [{ w: 1, shares: 5, idx: null }])],
        }),
        market,
      ),
    ).toEqual({ ok: false, reason: "empty" });
  });

  it("token 和行上的结果序号对不上是 mismatch", () => {
    const side = summarizeLosingSide(
      parse({ data: [group(tokens(5)[1], 0, true, [{ w: 1, shares: 5 }])] }),
      market,
    );
    expect(side).toEqual({ ok: false, reason: "mismatch" });
  });

  it("「输的一侧」现值还超过份额的一半,是 unsettled;略高于 0 的现价不算", () => {
    const worth = (value: number) =>
      summarizeLosingSide(
        parse({
          data: [group(tokens(5)[1], 1, true, [{ w: 1, shares: 100, value }])],
        }),
        market,
      );
    expect(worth(100)).toEqual({ ok: false, reason: "unsettled" });
    expect(worth(51)).toEqual({ ok: false, reason: "unsettled" });
    expect(worth(50).ok).toBe(true);
    expect(worth(3).ok).toBe(true);
  });
});

describe("fetchClosedHolders", () => {
  it("带成本、每边 100 条、带防缓存参数", async () => {
    const { fetcher, urls } = holdersUpstream();
    const groups = await fetchClosedHolders(cid(3), "123", fetcher);
    expect(groups).toHaveLength(2);
    const u = new URL(urls[0]);
    expect(u.pathname).toBe("/v2/holders");
    expect(u.searchParams.get("condition")).toBe(cid(3));
    expect(u.searchParams.get("include_pnl")).toBe("true");
    expect(u.searchParams.get("limit")).toBe("100");
    expect(u.searchParams.get("_cb")).toBe("123");
  });

  it("非 2xx 抛带状态码的错", async () => {
    const err = await fetchClosedHolders(
      cid(3),
      "1",
      async () => new Response("slow down", { status: 429 }),
    ).catch((e) => e);
    expect(err).toBeInstanceOf(HoldersHttpError);
    expect(err.status).toBe(429);
    expect(err.message).toBe("holders 429");
  });
});

describe("runWipeoutPass", () => {
  /** 跑一轮;now 是这一轮的时刻。 */
  const pass = (
    db: DB,
    list: GammaFetcher,
    holders: HoldersFetcher,
    now = NOW,
    over: { perPass?: number; maxPages?: number; budgetMs?: number } = {},
  ): Promise<WipeoutPassResult> =>
    runWipeoutPass(db, {
      nowSec: () => now,
      nowMs: () => now * 1000,
      listFetcher: list,
      holdersFetcher: holders,
      ...over,
    });

  it("第一轮往回补 24 小时:一个市场一行,清零最多的钱包记进明细", async () => {
    const db = openDb(":memory:");
    // 市场 2 进过行情快照的字典。
    db.prepare(
      "INSERT INTO series_market (id, condition_id, first_seen, updated_at) VALUES (41, ?, ?, ?)",
    ).run(cid(2), NOW, NOW);
    const rows = [
      closedRow(3, NOW - 600, { outcomePrices: '["0", "1"]', negRisk: true }),
      closedRow(2, NOW - 3600),
      closedRow(1, NOW - WIPEOUT_BACKFILL_SEC - 5), // 太旧,不补
    ];
    const list = gammaList(rows);
    const holders = holdersUpstream({
      // 市场 3 是第二个结果赢:输的一侧是第一个 token。
      [cid(3)]: () =>
        Response.json({
          data: [
            group(tokens(3)[0], 0, true, [
              { w: 7, shares: 5000.6, cost: 2100.5 },
              { w: 8, shares: 20, cost: null },
            ]),
            group(tokens(3)[1], 1, false, [{ w: 7, shares: 10 }]),
          ],
        }),
    });
    const r = await pass(db, list.fetcher, holders.fetcher);

    expect(r).toMatchObject({
      sinceSec: NOW - WIPEOUT_BACKFILL_SEC,
      pages: 1,
      listed: 2,
      due: 2,
      asked: 2,
      recorded: 2,
      unreadable: 0,
      failed: 0,
      pending: 0,
      gap: null,
      aborted: false,
      lastError: null,
      cursor: NOW - 600,
    });
    // 从旧到新问。
    expect(holders.urls.map(conditionOf)).toEqual([cid(2), cid(3)]);
    expect(records(db)).toEqual([
      {
        cid: cid(2),
        closedAt: NOW - 3600,
        readAt: NOW,
        marketId: 41,
        slug: "market-2",
        title: "Market 2?",
        eventSlug: "event-2",
        eventTitle: "Event 2",
        loser: 1,
        loserName: "Pelicans",
        winnerName: "Warriors",
        negRisk: 0,
        vol: 138_143,
        holders: 2,
        capped: 0,
        shares: 1400,
        cost: 700,
        costHolders: 2,
        costShares: 1400,
      },
      {
        cid: cid(3),
        closedAt: NOW - 600,
        readAt: NOW,
        marketId: null,
        slug: "market-3",
        title: "Market 3?",
        eventSlug: "event-3",
        eventTitle: "Event 3",
        loser: 0,
        loserName: "Warriors",
        winnerName: "Pelicans",
        negRisk: 1,
        vol: 138_143,
        holders: 2,
        capped: 0,
        shares: 5021,
        cost: 2101,
        costHolders: 1,
        costShares: 5001,
      },
    ]);
    const ids = db
      .prepare("SELECT id FROM settle_wipeout ORDER BY closed_at")
      .all() as { id: number }[];
    expect(losers(db)).toEqual([
      {
        closedAt: NOW - 3600,
        id: ids[0].id,
        rank: 1,
        wallet: wallet(1),
        shares: 1000,
        cost: 500,
        both: 0,
      },
      {
        closedAt: NOW - 3600,
        id: ids[0].id,
        rank: 2,
        wallet: wallet(2),
        shares: 400,
        cost: 200,
        both: 0,
      },
      {
        closedAt: NOW - 600,
        id: ids[1].id,
        rank: 1,
        wallet: wallet(7),
        shares: 5001,
        cost: 2101,
        both: 1,
      },
      {
        closedAt: NOW - 600,
        id: ids[1].id,
        rank: 2,
        wallet: wallet(8),
        shares: 20,
        cost: null,
        both: 0,
      },
    ]);
    expect(configInt(db, WIPEOUT_CURSOR_KEY)).toBe(NOW - 600);
    expect(configInt(db, WIPEOUT_RUN_KEY)).toBe(NOW);
  });

  it("下一轮从游标往前多看 2 小时:记过的不再问,晚出现的补上", async () => {
    const db = openDb(":memory:");
    const first = [closedRow(2, NOW - 600), closedRow(1, NOW - 3600)];
    const h1 = holdersUpstream();
    await pass(db, gammaList(first).fetcher, h1.fetcher);
    expect(h1.urls).toHaveLength(2);

    // 10 分钟后:多了一个刚结算的(4),和一个结算时刻在游标之前、现在才出现的(3)。
    const later = [
      closedRow(4, NOW + 300),
      ...first.slice(0, 1),
      closedRow(3, NOW - 1800),
      ...first.slice(1),
      closedRow(9, NOW - 600 - WIPEOUT_OVERLAP_SEC - 60), // 比多看的范围还旧
    ];
    const h2 = holdersUpstream();
    const r = await pass(db, gammaList(later).fetcher, h2.fetcher, NOW + 600);
    expect(r.sinceSec).toBe(NOW - 600 - WIPEOUT_OVERLAP_SEC);
    expect(r).toMatchObject({ listed: 4, due: 2, asked: 2, recorded: 2 });
    expect(h2.urls.map(conditionOf)).toEqual([cid(3), cid(4)]);
    expect(records(db).map((x) => x.cid)).toEqual([
      cid(1),
      cid(3),
      cid(2),
      cid(4),
    ]);
    expect(r.cursor).toBe(NOW + 300);

    // 再跑一轮,列表没变:什么都不问,游标不动。
    const h3 = holdersUpstream();
    const again = await pass(
      db,
      gammaList(later).fetcher,
      h3.fetcher,
      NOW + 1200,
    );
    expect(h3.urls).toHaveLength(0);
    expect(again).toMatchObject({
      due: 0,
      asked: 0,
      recorded: 0,
      cursor: NOW + 300,
    });
    expect(configInt(db, WIPEOUT_RUN_KEY)).toBe(NOW + 1200);
  });

  it("一轮最多读 30 个:游标停在最旧的那个没记的市场上,下一轮接着", async () => {
    const db = openDb(":memory:");
    const n = WIPEOUT_PER_PASS + 5;
    // 市场 k 结算于 NOW - 60k:k 越大越旧。
    const rows = Array.from({ length: n }, (_, i) =>
      closedRow(i + 1, NOW - 60 * (i + 1)),
    );
    const h = holdersUpstream();
    const r = await pass(db, gammaList(rows).fetcher, h.fetcher);
    expect(r).toMatchObject({
      due: n,
      asked: WIPEOUT_PER_PASS,
      recorded: WIPEOUT_PER_PASS,
      pending: 5,
    });
    // 最旧的 30 个记了,剩下最新的 5 个;游标是其中最旧的(市场 5)。
    expect(r.cursor).toBe(NOW - 60 * 5);
    expect(records(db)).toHaveLength(WIPEOUT_PER_PASS);

    const r2 = await pass(db, gammaList(rows).fetcher, h.fetcher, NOW + 600);
    expect(r2).toMatchObject({ due: 5, asked: 5, recorded: 5, pending: 0 });
    expect(r2.cursor).toBe(NOW - 60);
    expect(records(db)).toHaveLength(n);
  });

  it("上游没答的市场留给下一轮,游标停在它那里;别的照记", async () => {
    const db = openDb(":memory:");
    const rows = [
      closedRow(3, NOW - 600),
      closedRow(2, NOW - 1200),
      closedRow(1, NOW - 1800),
    ];
    let down = true;
    const h = holdersUpstream({
      [cid(2)]: () =>
        down
          ? new Response("busy", { status: 503 })
          : Response.json(holdersBody(2)),
    });
    const r = await pass(db, gammaList(rows).fetcher, h.fetcher);
    expect(r).toMatchObject({
      asked: 3,
      recorded: 2,
      failed: 1,
      pending: 1,
      lastError: "holders 503",
      cursor: NOW - 1200,
    });
    expect(records(db).map((x) => x.cid)).toEqual([cid(1), cid(3)]);

    down = false;
    const r2 = await pass(db, gammaList(rows).fetcher, h.fetcher, NOW + 600);
    expect(r2).toMatchObject({ due: 1, asked: 1, recorded: 1, failed: 0 });
    expect(r2.cursor).toBe(NOW - 600);
    expect(records(db)).toHaveLength(3);
  });

  it("网络错误也算没答", async () => {
    const db = openDb(":memory:");
    const h = holdersUpstream({
      [cid(1)]: () => Promise.reject(new Error("socket hang up")),
    });
    const r = await pass(
      db,
      gammaList([closedRow(1, NOW - 600)]).fetcher,
      h.fetcher,
    );
    expect(r).toMatchObject({
      recorded: 0,
      failed: 1,
      lastError: "socket hang up",
      cursor: NOW - 600,
    });
  });

  it("一轮里没答满 6 次就收手,剩下的不问", async () => {
    const db = openDb(":memory:");
    const rows = Array.from({ length: 20 }, (_, i) =>
      closedRow(i + 1, NOW - 60 * (i + 1)),
    );
    const urls: string[] = [];
    const r = await pass(db, gammaList(rows).fetcher, async (url) => {
      urls.push(url);
      return new Response("busy", { status: 502 });
    });
    expect(r.aborted).toBe(true);
    // 2 路并发:满 6 次时最多还有 1 个已经发出去了。
    expect(r.asked).toBeGreaterThanOrEqual(WIPEOUT_ABORT_AFTER);
    expect(r.asked).toBeLessThanOrEqual(WIPEOUT_ABORT_AFTER + 1);
    expect(urls).toHaveLength(r.asked);
    expect(r).toMatchObject({ recorded: 0, pending: 20 });
    // 游标停在最旧的那个。
    expect(r.cursor).toBe(NOW - 60 * 20);
  });

  it("上游答了但用不了:问满 4 次记一行没有名单的,游标往前走", async () => {
    const db = openDb(":memory:");
    const rows = [closedRow(2, NOW - 600), closedRow(1, NOW - 1200)];
    const h = holdersUpstream({
      [cid(1)]: () => Response.json({ data: [] }),
    });
    for (let i = 1; i < WIPEOUT_MAX_TRIES; i++) {
      const r = await pass(
        db,
        gammaList(rows).fetcher,
        h.fetcher,
        NOW + 600 * (i - 1),
      );
      expect(r, `pass ${i}`).toMatchObject({
        failed: 1,
        unreadable: 0,
        lastError: "holders empty",
        cursor: NOW - 1200,
      });
    }
    const last = await pass(
      db,
      gammaList(rows).fetcher,
      h.fetcher,
      NOW + 600 * WIPEOUT_MAX_TRIES,
    );
    expect(last).toMatchObject({
      asked: 1,
      recorded: 0,
      unreadable: 1,
      failed: 0,
      pending: 0,
      cursor: NOW - 600,
    });
    const rec = records(db).find((x) => x.cid === cid(1));
    expect(rec).toMatchObject({
      closedAt: NOW - 1200,
      readAt: NOW + 600 * WIPEOUT_MAX_TRIES,
      loser: 1,
      holders: null,
      capped: 0,
      shares: null,
      cost: null,
      costHolders: null,
      costShares: null,
    });
    expect(losers(db).every((l) => l.closedAt !== NOW - 1200)).toBe(true);

    // 记过了:以后不再问。
    const calls = h.urls.length;
    await pass(db, gammaList(rows).fetcher, h.fetcher, NOW + 6000);
    expect(h.urls).toHaveLength(calls);
  });

  it("4xx(不是限流)和两边对不上,都按「答了但用不了」数", async () => {
    const db = openDb(":memory:");
    const rows = [closedRow(2, NOW - 600), closedRow(1, NOW - 1200)];
    const h = holdersUpstream({
      [cid(1)]: () => new Response("bad", { status: 400 }),
      [cid(2)]: () =>
        Response.json({
          data: [group(tokens(2)[1], 0, true, [{ w: 1, shares: 5 }])],
        }),
    });
    let r: WipeoutPassResult | undefined;
    for (let i = 0; i < WIPEOUT_MAX_TRIES; i++) {
      r = await pass(db, gammaList(rows).fetcher, h.fetcher, NOW + 600 * i);
    }
    expect(r).toMatchObject({ unreadable: 2, failed: 0, aborted: false });
    expect(records(db).map((x) => x.holders)).toEqual([null, null]);
  });

  it("一直没答的问满 36 次也记一行没有名单的,免得卡住游标", async () => {
    const db = openDb(":memory:");
    const rows = [closedRow(1, NOW - 600)];
    const h = holdersUpstream({
      [cid(1)]: () => new Response("slow down", { status: 429 }),
    });
    let r: WipeoutPassResult | undefined;
    for (let i = 0; i < WIPEOUT_MAX_ERRORS; i++) {
      r = await pass(db, gammaList(rows).fetcher, h.fetcher, NOW + 600 * i);
      if (i < WIPEOUT_MAX_ERRORS - 1) {
        expect(r.unreadable, `pass ${i + 1}`).toBe(0);
      }
    }
    expect(r).toMatchObject({ unreadable: 1, failed: 0, pending: 0 });
    expect(records(db)[0]).toMatchObject({ cid: cid(1), holders: null });
  });

  it("名单上输的一侧还没标成 0(爆冷的结果):等它改过来再记,不算上游没答", async () => {
    const db = openDb(":memory:");
    // 8 个市场都还标着赢家的现值:一轮问完 8 个,不因为「没答」提前收手。
    const rows = Array.from({ length: 8 }, (_, i) =>
      closedRow(i + 1, NOW - 60 * (i + 1)),
    );
    let settled = false;
    const stale = (n: number) => () =>
      Response.json({
        data: [
          group(tokens(n)[0], 0, false, [{ w: 9, shares: 50 }]),
          // 输的一侧 1,000 份,现值还标着 $800。
          group(tokens(n)[1], 1, settled, [
            { w: 1, shares: 1000, cost: 700, value: settled ? 0 : 800 },
          ]),
        ],
      });
    const h = holdersUpstream(
      Object.fromEntries(rows.map((_, i) => [cid(i + 1), stale(i + 1)])),
    );
    // 比「答了但用不了」的 4 次多等几轮:一直不记,也不放弃。
    for (let i = 0; i < WIPEOUT_MAX_TRIES + 2; i++) {
      const r = await pass(
        db,
        gammaList(rows).fetcher,
        h.fetcher,
        NOW + 600 * i,
      );
      expect(r, `pass ${i + 1}`).toMatchObject({
        asked: 8,
        recorded: 0,
        unreadable: 0,
        failed: 8,
        aborted: false,
        lastError: "holders unsettled",
        cursor: NOW - 480,
      });
    }
    expect(records(db)).toHaveLength(0);
    // 上游把输的一侧标成 0 了:下一轮全记下。
    settled = true;
    const r = await pass(db, gammaList(rows).fetcher, h.fetcher, NOW + 6000);
    expect(r).toMatchObject({ recorded: 8, failed: 0, cursor: NOW - 60 });
    expect(records(db).map((x) => x.cost)).toEqual(Array(8).fill(700));
  });

  it("一直没标成 0 的,问满 36 次也记一行没有名单的", async () => {
    const db = openDb(":memory:");
    const rows = [closedRow(1, NOW - 600)];
    const h = holdersUpstream({
      [cid(1)]: () =>
        Response.json({
          data: [group(tokens(1)[1], 1, false, [{ w: 1, shares: 1000 }])],
        }),
    });
    let r: WipeoutPassResult | undefined;
    for (let i = 0; i < WIPEOUT_MAX_ERRORS; i++) {
      r = await pass(db, gammaList(rows).fetcher, h.fetcher, NOW + 600 * i);
      if (i < WIPEOUT_MAX_ERRORS - 1) {
        expect(r.unreadable, `pass ${i + 1}`).toBe(0);
      }
    }
    expect(r).toMatchObject({ unreadable: 1, failed: 0, pending: 0 });
    expect(records(db)[0]).toMatchObject({ cid: cid(1), holders: null });
  });

  it("不记的行只数个数,游标照样走过去", async () => {
    const db = openDb(":memory:");
    const rows = [
      closedRow(5, NOW - 60, { slug: `eth-updown-15m-${NOW - 900}` }),
      closedRow(4, NOW - 120, { outcomePrices: '["0.5", "0.5"]' }),
      closedRow(3, NOW - 180, { umaResolutionStatus: "disputed" }),
      closedRow(2, NOW - 240, { volumeNum: 10 }),
      closedRow(1, NOW - 300),
    ];
    const h = holdersUpstream();
    const r = await pass(db, gammaList(rows).fetcher, h.fetcher);
    expect(r.skipped).toEqual({ small: 1, short: 1, disputed: 1, no_loser: 1 });
    expect(r).toMatchObject({
      listed: 5,
      due: 1,
      recorded: 1,
      cursor: NOW - 60,
    });
    expect(h.urls.map(conditionOf)).toEqual([cid(1)]);
  });

  it("没有新结算的:什么都不写,游标不动,但记下跑过了", async () => {
    const db = openDb(":memory:");
    const r = await pass(db, gammaList([]).fetcher, holdersUpstream().fetcher);
    expect(r).toMatchObject({ listed: 0, due: 0, cursor: null, gap: null });
    expect(configInt(db, WIPEOUT_CURSOR_KEY)).toBeNull();
    expect(configInt(db, WIPEOUT_RUN_KEY)).toBe(NOW);
  });

  it("列表读不到就抛:游标和上次跑的时刻都不动", async () => {
    const db = openDb(":memory:");
    await pass(
      db,
      gammaList([closedRow(1, NOW - 600)]).fetcher,
      holdersUpstream().fetcher,
    );
    await expect(
      pass(
        db,
        async () => new Response("down", { status: 500 }),
        holdersUpstream().fetcher,
        NOW + 600,
      ),
    ).rejects.toThrow();
    expect(configInt(db, WIPEOUT_CURSOR_KEY)).toBe(NOW - 600);
    expect(configInt(db, WIPEOUT_RUN_KEY)).toBe(NOW);
  });

  it("第一轮:记录从往回补的那一刻算起;页数不够补满就从列到的最旧一行算", async () => {
    const db = openDb(":memory:");
    expect(readWipeoutCoverage(db)).toEqual({ since: null, gaps: [] });
    await pass(
      db,
      gammaList([closedRow(1, NOW - 600)]).fetcher,
      holdersUpstream().fetcher,
    );
    expect(readWipeoutCoverage(db)).toEqual({
      since: NOW - WIPEOUT_BACKFILL_SEC,
      gaps: [],
    });
    // 以后的轮次不动它。
    await pass(
      db,
      gammaList([closedRow(2, NOW + 100), closedRow(1, NOW - 600)]).fetcher,
      holdersUpstream().fetcher,
      NOW + 600,
    );
    expect(readWipeoutCoverage(db).since).toBe(NOW - WIPEOUT_BACKFILL_SEC);

    // 另一个库:24 小时里结算了 250 个,只翻得了 1 页。不算缺口,记录从第 100 行开始。
    const db2 = openDb(":memory:");
    const rows = Array.from({ length: 250 }, (_, i) =>
      closedRow(i + 1, NOW - 60 * (i + 1)),
    );
    const r = await pass(
      db2,
      gammaList(rows).fetcher,
      holdersUpstream().fetcher,
      NOW,
      { maxPages: 1, perPass: 200 },
    );
    expect(r).toMatchObject({
      gap: null,
      pages: 1,
      listed: 100,
      recorded: 100,
    });
    expect(wipeoutWarnLine(r)).toBeNull();
    expect(readWipeoutCoverage(db2)).toEqual({
      since: NOW - 60 * 100,
      gaps: [],
    });
  });

  it("停了很久:列表翻完页数还没翻到上次的游标,中间那一段记成缺口", async () => {
    const db = openDb(":memory:");
    await pass(
      db,
      gammaList([closedRow(900, NOW - 600)]).fetcher,
      holdersUpstream().fetcher,
    );
    expect(configInt(db, WIPEOUT_CURSOR_KEY)).toBe(NOW - 600);

    // 五天以后才再跑:这期间结算了 250 个(一分钟一个),一页只列得到最新的 100 个。
    const later = NOW + 5 * DAY_SEC;
    const rows = Array.from({ length: 250 }, (_, i) =>
      closedRow(i + 1, later - 60 * (i + 1)),
    );
    const r = await pass(
      db,
      gammaList(rows).fetcher,
      holdersUpstream().fetcher,
      later,
      { maxPages: 1, perPass: 200 },
    );
    const gap = { from: NOW - 600, to: later - 60 * 100 };
    expect(r).toMatchObject({ gap, pages: 1, listed: 100, recorded: 100 });
    expect(wipeoutWarnLine(r)).toBe(
      "[wipeout] 100 recorded · the closed list ran out of pages: markets settled between " +
        "2026-11-10T05:50Z and 2026-11-15T04:20Z were not listed and are not recorded" +
        " · 0 still queued · 0.0s",
    );
    expect(readWipeoutCoverage(db)).toEqual({
      since: NOW - WIPEOUT_BACKFILL_SEC,
      gaps: [gap],
    });

    // 下一轮游标已经过了缺口:列得到头,不再报,缺口还记着。
    const next = await pass(
      db,
      gammaList(rows).fetcher,
      holdersUpstream().fetcher,
      later + 600,
      { maxPages: 3 },
    );
    expect(next.gap).toBeNull();
    expect(readWipeoutCoverage(db).gaps).toEqual([gap]);
  });

  it("只是没翻够往前多看的那 2 小时,不算缺口;缺口只留最近 20 段", async () => {
    const db = openDb(":memory:");
    // 游标在 NOW - 50 分钟:第一页(100 行,一分钟一个)翻过了游标,没翻够再往前的 2 小时。
    await pass(
      db,
      gammaList([closedRow(900, NOW - 3000)]).fetcher,
      holdersUpstream().fetcher,
      NOW - 2400,
    );
    const rows = Array.from({ length: 250 }, (_, i) =>
      closedRow(i + 1, NOW - 60 * (i + 1)),
    );
    const r = await pass(
      db,
      gammaList(rows).fetcher,
      holdersUpstream().fetcher,
      NOW,
      { maxPages: 1, perPass: 200 },
    );
    expect(r.gap).toBeNull();
    expect(readWipeoutCoverage(db).gaps).toEqual([]);

    // 写坏了的、空的配置都当成没有缺口。
    const set = db.prepare(
      "INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)",
    );
    set.run(WIPEOUT_GAPS_KEY, "not json");
    expect(readWipeoutCoverage(db).gaps).toEqual([]);
    set.run(WIPEOUT_GAPS_KEY, '[[5, 3], [1, 2], "x", [7, 9]]');
    expect(readWipeoutCoverage(db).gaps).toEqual([
      { from: 1, to: 2 },
      { from: 7, to: 9 },
    ]);
    // 已经有 25 段:再记一段,只留最近 20 段。
    set.run(
      WIPEOUT_GAPS_KEY,
      JSON.stringify(
        Array.from({ length: 25 }, (_, i) => [i * 10, i * 10 + 5]),
      ),
    );
    const later = NOW + 9 * DAY_SEC;
    const far = Array.from({ length: 150 }, (_, i) =>
      closedRow(1000 + i, later - 60 * (i + 1)),
    );
    const g = await pass(
      db,
      gammaList(far).fetcher,
      holdersUpstream().fetcher,
      later,
      { maxPages: 1, perPass: 200 },
    );
    expect(g.gap).toEqual({ from: NOW - 60, to: later - 60 * 100 });
    const gaps = readWipeoutCoverage(db).gaps;
    expect(gaps).toHaveLength(WIPEOUT_GAPS_KEPT);
    expect(gaps[0]).toEqual({ from: 60, to: 65 });
    expect(gaps[19]).toEqual(g.gap);
  });

  it("一直没有该记的市场(没有游标)时,从上一轮开始的时刻算缺口", async () => {
    const db = openDb(":memory:");
    await pass(db, gammaList([]).fetcher, holdersUpstream().fetcher);
    expect(configInt(db, WIPEOUT_CURSOR_KEY)).toBeNull();
    const later = NOW + 3 * DAY_SEC;
    const rows = Array.from({ length: 150 }, (_, i) =>
      closedRow(i + 1, later - 60 * (i + 1)),
    );
    const r = await pass(
      db,
      gammaList(rows).fetcher,
      holdersUpstream().fetcher,
      later,
      { maxPages: 1, perPass: 200 },
    );
    expect(r.gap).toEqual({ from: NOW, to: later - 60 * 100 });
  });

  it("超过时间预算就不再发新请求", async () => {
    const db = openDb(":memory:");
    const rows = Array.from({ length: 10 }, (_, i) =>
      closedRow(i + 1, NOW - 60 * (i + 1)),
    );
    let ms = NOW * 1000;
    const h = holdersUpstream();
    const r = await runWipeoutPass(db, {
      nowSec: () => NOW,
      nowMs: () => ms,
      listFetcher: gammaList(rows).fetcher,
      holdersFetcher: async (url) => {
        ms += 3000; // 每个请求 3 秒
        return h.fetcher(url);
      },
      budgetMs: 7000,
    });
    expect(r.asked).toBeLessThan(10);
    expect(r.asked).toBeGreaterThanOrEqual(3);
    expect(r.recorded).toBe(r.asked);
    expect(r.pending).toBe(10 - r.asked);
    expect(r.aborted).toBe(false);
  });

  it("同一个市场已经有行(另一个进程记的):不重复写", async () => {
    const db = openDb(":memory:");
    const rows = [closedRow(1, NOW - 600)];
    const h = holdersUpstream({
      [cid(1)]: () => {
        // 读的过程中别处先写了这一行。
        db.prepare(
          `INSERT INTO settle_wipeout (condition_id, closed_at, read_at, loser, holders)
           VALUES (?, ?, ?, 1, 7)`,
        ).run(cid(1), NOW - 600, NOW - 1);
        return Response.json(holdersBody(1));
      },
    });
    const r = await pass(db, gammaList(rows).fetcher, h.fetcher);
    expect(r).toMatchObject({ asked: 1, recorded: 0, unreadable: 0 });
    expect(records(db)).toHaveLength(1);
    expect(records(db)[0].holders).toBe(7);
    expect(losers(db)).toHaveLength(0);
  });
});

describe("pruneWipeoutLosers", () => {
  it("钱包明细超过 400 天的从表头删,一次一天;每个市场的那一行不删", () => {
    const db = openDb(":memory:");
    const old = NOW - (WIPEOUT_LOSER_KEEP_DAYS + 3) * DAY_SEC;
    const ins = db.prepare(
      `INSERT INTO settle_wipeout_loser (closed_at, wipeout_id, rank, wallet, shares, cost)
       VALUES (?, ?, 1, ?, 10, 5)`,
    );
    const insW = db.prepare(
      `INSERT INTO settle_wipeout (id, condition_id, closed_at, read_at, loser, holders)
       VALUES (?, ?, ?, ?, 1, 1)`,
    );
    const times = [
      old,
      old + DAY_SEC - 1,
      old + DAY_SEC,
      old + 2.5 * DAY_SEC,
      NOW - DAY_SEC,
    ];
    times.forEach((t, i) => {
      insW.run(i + 1, cid(i + 1), t, t);
      ins.run(t, i + 1, wallet(i + 1));
    });
    expect(pruneWipeoutLosers(db, NOW)).toBe(2);
    expect(losers(db).map((l) => l.id)).toEqual([3, 4, 5]);
    expect(pruneWipeoutLosers(db, NOW)).toBe(1);
    expect(pruneWipeoutLosers(db, NOW)).toBe(1);
    // 剩下的不到 400 天:不删。
    expect(pruneWipeoutLosers(db, NOW)).toBe(0);
    expect(losers(db).map((l) => l.id)).toEqual([5]);
    expect(records(db)).toHaveLength(5);
  });

  it("正好 400 天的留着;空表是 0", () => {
    const db = openDb(":memory:");
    expect(pruneWipeoutLosers(db, NOW)).toBe(0);
    db.prepare(
      `INSERT INTO settle_wipeout_loser (closed_at, wipeout_id, rank, wallet, shares)
       VALUES (?, 1, 1, ?, 10)`,
    ).run(NOW - WIPEOUT_LOSER_KEEP_DAYS * DAY_SEC, wallet(1));
    expect(pruneWipeoutLosers(db, NOW)).toBe(0);
  });
});

describe("日志", () => {
  const base: WipeoutPassResult = {
    sinceSec: NOW - 7200,
    pages: 1,
    listed: 12,
    skipped: { small: 0, short: 2, disputed: 0, no_loser: 0 },
    due: 5,
    asked: 5,
    recorded: 5,
    unreadable: 0,
    failed: 0,
    pending: 0,
    gap: null,
    aborted: false,
    lastError: null,
    cursor: NOW - 60,
    pruned: 0,
    ms: 8400,
  };

  it("没出问题的轮次不打警告", () => {
    expect(wipeoutWarnLine(base)).toBeNull();
  });

  it("有没读成的、放弃的、提前收手的,打一行", () => {
    expect(
      wipeoutWarnLine({
        ...base,
        recorded: 2,
        unreadable: 1,
        failed: 2,
        pending: 9,
        aborted: true,
        lastError: "holders 429",
      }),
    ).toBe(
      "[wipeout] 2 recorded · 1 given up without a holder list · 2 to retry (holders 429) · stopped early · 9 still queued · 8.4s",
    );
  });

  it("一小时一行小结,按读到的时刻算;没有就是 null", () => {
    const db = openDb(":memory:");
    const hour = NOW - HOUR_SEC;
    expect(wipeoutHourLine(db, hour)).toBeNull();
    const ins = db.prepare(
      `INSERT INTO settle_wipeout (condition_id, closed_at, read_at, loser, holders, cost)
       VALUES (?, ?, ?, 1, ?, ?)`,
    );
    ins.run(cid(1), hour - 500, hour + 10, 80, 1_250_000);
    ins.run(cid(2), hour + 100, hour + 700, 3, 34_567);
    ins.run(cid(3), hour + 200, hour + 800, null, null);
    ins.run(cid(4), hour + 300, hour + HOUR_SEC, 9, 999); // 下一个小时读到的
    expect(wipeoutHourLine(db, hour)).toBe(
      "[wipeout] 2026-11-10T05h: 3 settled market(s) recorded · $1,284,567 of listed cost wiped · 1 without a holder list",
    );
  });
});
