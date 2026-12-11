import { describe, expect, it } from "vitest";
import { FILTER_CAT_OTHER } from "../../lib/siteFilterRules";
import type { BoardWhaleRow, PoolWhaleRow } from "../../lib/whalesBoard";
import {
  bestRank,
  boardKpis,
  DEFAULT_WHALES_QUERY,
  defaultSort,
  filterBoard,
  filterPool,
  isIdleBoardRow,
  parseWhalesQuery,
  poolCategoryOptions,
  poolKpis,
  rankList,
  readAgeSec,
  STATS_FRESH_SEC,
  walletMatches,
  whalesQueryEntries,
} from "./whalesView";

const addr = (n: number): string => `0x${n.toString(16).padStart(40, "0")}`;

const pool = (n: number, over: Partial<PoolWhaleRow> = {}): PoolWhaleRow => ({
  address: addr(n),
  name: null,
  source: "leaderboard",
  isWhitelist: false,
  score: 70,
  pnl7d: null,
  pnl30d: null,
  pnlSpark: null,
  netPnl: 1000,
  economicPnl: null,
  winRate: 0.6,
  roi: 0.2,
  settled: 20,
  isMarketMaker: false,
  statsAt: null,
  exposure: null,
  exposureFull: false,
  positions: 0,
  mainCat: null,
  mainCatShare: null,
  tags: [],
  ranks: {},
  follow: null,
  ...over,
});

const board = (
  rank: number,
  over: Partial<BoardWhaleRow> = {},
): BoardWhaleRow => ({
  rank,
  address: addr(rank),
  name: null,
  pnl: 1000,
  volume: 5000,
  status: "none",
  score: null,
  isMarketMaker: false,
  exposure: null,
  exposureFull: false,
  mainCat: null,
  winRate: null,
  settled: null,
  ...over,
});

describe("walletMatches", () => {
  const a = "0xabcdef0000000000000000000000000000000001";
  it("matches a 0x word by the start of the address and other words in the name", () => {
    expect(walletMatches(a, "Theo4", ["0xabcd"])).toBe(true);
    expect(walletMatches(a, "Theo4", ["0xbcde"])).toBe(false);
    expect(walletMatches(a, "Theo4", ["theo"])).toBe(true);
    expect(walletMatches(a, "Theo4", ["theo", "0xab"])).toBe(true);
    expect(walletMatches(a, "Theo4", ["theo", "fred"])).toBe(false);
  });

  it("does not match digits in the middle of an address", () => {
    expect(walletMatches(a, null, ["cdef"])).toBe(false);
    expect(walletMatches(a, null, ["0xABCD".toLowerCase()])).toBe(true);
  });
});

describe("filterPool", () => {
  const rows = [
    pool(1, { name: "Alpha", exposure: 5000, mainCat: "Politics" }),
    pool(2, { name: "Beta", exposure: 3000, mainCat: null }),
    pool(3, { name: "Gamma", exposure: null }),
    pool(4, { name: "Delta", exposure: 0 }),
  ];

  it("keeps everything with no category and no search", () => {
    expect(filterPool(rows, "", null)).toHaveLength(4);
  });

  it("filters by main category; wallets without positions are in no category", () => {
    expect(filterPool(rows, "", "Politics").map((r) => r.name)).toEqual([
      "Alpha",
    ]);
    // Positions in uncategorised events count as 「其他」; no positions never do.
    expect(filterPool(rows, "", FILTER_CAT_OTHER).map((r) => r.name)).toEqual([
      "Beta",
    ]);
  });

  it("searches names and address starts", () => {
    expect(filterPool(rows, "gam", null).map((r) => r.name)).toEqual(["Gamma"]);
    expect(filterPool(rows, addr(4).slice(0, 42), null)).toHaveLength(1);
  });
});

describe("filterBoard", () => {
  it("only searches; the official boards have no categories", () => {
    const rows = [board(1, { name: "Top" }), board(2, { name: "Next" })];
    expect(filterBoard(rows, "")).toEqual(rows);
    expect(filterBoard(rows, "top").map((r) => r.rank)).toEqual([1]);
  });
});

describe("poolCategoryOptions", () => {
  it("counts wallets per main category, ordered by their exposure", () => {
    const rows = [
      pool(1, { exposure: 1000, mainCat: "Sports" }),
      pool(2, { exposure: 9000, mainCat: "Politics" }),
      pool(3, { exposure: 2000, mainCat: "Sports" }),
      pool(4, { exposure: 500, mainCat: null }),
      pool(5, { exposure: null, mainCat: null }),
      pool(6, { exposure: 0, mainCat: null }),
    ];
    expect(poolCategoryOptions(rows)).toEqual([
      { key: "Politics", markets: 1 },
      { key: "Sports", markets: 2 },
      { key: FILTER_CAT_OTHER, markets: 1 },
    ]);
  });
});

describe("rankList and bestRank", () => {
  it("lists ranks day, week, month, all and picks the best", () => {
    const ranks = { all: 7, week: 2 };
    expect(rankList(ranks)).toEqual([
      { period: "week", rank: 2 },
      { period: "all", rank: 7 },
    ]);
    expect(bestRank(ranks)).toBe(2);
    expect(bestRank({})).toBeNull();
  });
});

describe("readAgeSec", () => {
  it("is null for a fresh or missing reading and the age past 36 hours", () => {
    const now = 1_800_000_000;
    expect(readAgeSec(null, now)).toBeNull();
    expect(readAgeSec(now - STATS_FRESH_SEC, now)).toBeNull();
    expect(readAgeSec(now - STATS_FRESH_SEC - 1, now)).toBe(
      STATS_FRESH_SEC + 1,
    );
  });
});

describe("poolKpis", () => {
  it("counts the shown wallets", () => {
    const k = poolKpis([
      pool(1, {
        isWhitelist: true,
        exposure: 1000,
        exposureFull: true,
        pnl7d: 50,
        ranks: { week: 3 },
      }),
      pool(2, { exposure: 2500, exposureFull: false, pnl7d: -20 }),
      pool(3, { pnl7d: 0.2, ranks: { all: 9 } }),
      pool(4),
    ]);
    expect(k).toEqual({
      wallets: 4,
      whitelist: 1,
      exposure: 3500,
      exposureWallets: 2,
      exposureLowerBound: true,
      up7d: 1,
      down7d: 1,
      known7d: 3,
      onBoards: 2,
      onWeek: 1,
    });
  });

  it("knows no exposure without a reading, not $0", () => {
    expect(poolKpis([pool(1)]).exposure).toBeNull();
    expect(poolKpis([]).wallets).toBe(0);
  });
});

describe("boardKpis", () => {
  it("counts this site's wallets on the board and sums the profit", () => {
    expect(
      boardKpis([
        board(1, { status: "whitelist", pnl: 500 }),
        board(2, { status: "pool", pnl: 300 }),
        board(3, { status: "candidate", pnl: -100 }),
        board(4),
      ]),
    ).toEqual({
      rows: 4,
      inPool: 2,
      whitelist: 1,
      candidates: 1,
      pnlSum: 1700,
      idle: 0,
    });
    expect(boardKpis([]).pnlSum).toBeNull();
  });

  it("counts the rows that traded nothing this period (W1)", () => {
    const k = boardKpis([
      board(1, { volume: 0 }),
      board(2, { volume: null }),
      board(3, { volume: 120 }),
    ]);
    expect(k.idle).toBe(1);
  });
});

describe("isIdleBoardRow", () => {
  it("is a known zero volume only, not an unknown one", () => {
    expect(isIdleBoardRow({ volume: 0 })).toBe(true);
    expect(isIdleBoardRow({ volume: null })).toBe(false);
    expect(isIdleBoardRow({ volume: 0.5 })).toBe(false);
  });
});

describe("parseWhalesQuery / whalesQueryEntries", () => {
  it("defaults to the pool view sorted by score", () => {
    expect(parseWhalesQuery("")).toEqual(DEFAULT_WHALES_QUERY);
    expect(defaultSort("pool")).toEqual({ key: "score", dir: "desc" });
    expect(defaultSort("week")).toEqual({ key: "rank", dir: "asc" });
  });

  it("reads the view, search and a sort that belongs to that view", () => {
    expect(parseWhalesQuery("?v=week&q=%20theo%20&sort=pnl")).toEqual({
      view: "week",
      q: "theo",
      sort: { key: "pnl", dir: "desc" },
      idleInRank: false,
    });
    expect(parseWhalesQuery("?v=week&idle=rank").idleInRank).toBe(true);
    expect(parseWhalesQuery("?v=week&idle=1").idleInRank).toBe(false);
    // A pool-only sort on a board view falls back to the default.
    expect(parseWhalesQuery("?v=day&sort=pnl7d").sort).toBeNull();
    expect(parseWhalesQuery("?v=year").view).toBe("pool");
    expect(parseWhalesQuery("?sort=exposure&dir=asc").sort).toEqual({
      key: "exposure",
      dir: "asc",
    });
    // 「跟得上」那一列(W7)能排序,也记在地址里。
    expect(parseWhalesQuery("?sort=follow").sort).toEqual({
      key: "follow",
      dir: "desc",
    });
  });

  it("writes back only what differs from the defaults and round-trips", () => {
    expect(whalesQueryEntries(DEFAULT_WHALES_QUERY)).toEqual([
      ["v", null],
      ["q", null],
      ["sort", null],
      ["dir", null],
      ["idle", null],
    ]);
    // The idle switch is only written on a board view.
    expect(
      whalesQueryEntries({ ...DEFAULT_WHALES_QUERY, idleInRank: true }).at(-1),
    ).toEqual(["idle", null]);
    // A board sorted by rank, ascending, is the board's default.
    expect(
      whalesQueryEntries({
        view: "month",
        q: "",
        sort: { key: "rank", dir: "asc" },
        idleInRank: false,
      }),
    ).toEqual([
      ["v", "month"],
      ["q", null],
      ["sort", null],
      ["dir", null],
      ["idle", null],
    ]);
    const q = {
      view: "all" as const,
      q: "whale",
      sort: { key: "rank", dir: "desc" as const },
      idleInRank: true,
    };
    const qs = new URLSearchParams(
      whalesQueryEntries(q).filter((e): e is [string, string] => e[1] != null),
    ).toString();
    expect(parseWhalesQuery(`?${qs}`)).toEqual(q);
  });
});
