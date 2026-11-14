import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { BOARDS_RUN_KEY } from "./officialBoards";
import {
  mainCategory,
  PNL_SPARK_SLOTS,
  pnlSparkSlots,
  readWhalesBoard,
} from "./whalesBoard";

const NOW = 1_800_000_000;
const HOUR = 3600;

const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;

function poolWallet(
  db: DB,
  address: string,
  over: {
    score?: number | null;
    pnl?: number | null;
    win?: number | null;
    roi?: number | null;
    whitelist?: boolean;
    source?: string | null;
  } = {},
): void {
  db.prepare(
    `INSERT INTO smart_wallets (address, score, realized_pnl, win_rate, roi, is_whitelist, updated_at, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    address,
    over.score === undefined ? 70 : over.score,
    over.pnl === undefined ? 1000 : over.pnl,
    over.win === undefined ? 0.6 : over.win,
    over.roi === undefined ? 0.2 : over.roi,
    over.whitelist ? 1 : 0,
    NOW - HOUR,
    over.source === undefined ? "leaderboard" : over.source,
  );
}

function walletStats(
  db: DB,
  wallet: string,
  over: Partial<{
    win: number | null;
    pnl: number | null;
    roi: number | null;
    settled: number;
    markets: number | null;
    econ: number | null;
    pnl7d: number | null;
    pnl30d: number | null;
    curve: string | null;
    at: number;
  }> = {},
): void {
  db.prepare(
    `INSERT INTO wallet_stats (wallet, win_rate, realized_pnl, roi, settled_count, truncated, markets_traded, fetched_at, economic_pnl, wallet_income, pnl_7d, pnl_30d, pnl_curve)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, NULL, ?, ?, ?)`,
  ).run(
    wallet,
    over.win === undefined ? 0.55 : over.win,
    over.pnl === undefined ? 5000 : over.pnl,
    over.roi === undefined ? 0.3 : over.roi,
    over.settled ?? 40,
    over.markets === undefined ? 80 : over.markets,
    over.at ?? NOW - 2 * HOUR,
    over.econ === undefined ? 5200 : over.econ,
    over.pnl7d === undefined ? 300 : over.pnl7d,
    over.pnl30d === undefined ? 1200 : over.pnl30d,
    over.curve ?? null,
  );
}

let cidSeq = 0;
function position(
  db: DB,
  wallet: string,
  usd: number,
  event: string,
  fetchedAt: number,
  name: string | null = null,
): void {
  cidSeq += 1;
  db.prepare(
    `INSERT INTO smart_positions
       (wallet, condition_id, outcome_index, outcome, title, slug, event_slug, name, size, cost_usd, value_usd, fetched_at)
     VALUES (?, ?, 0, 'Yes', ?, ?, ?, ?, 1000, ?, ?, ?)`,
  ).run(
    wallet,
    `0x${cidSeq.toString(16).padStart(64, "0")}`,
    `Market ${cidSeq}?`,
    `m-${cidSeq}`,
    event,
    name,
    usd * 0.8,
    usd,
    fetchedAt,
  );
}

function walletState(
  db: DB,
  wallet: string,
  fetchedAt: number,
  complete: boolean,
): void {
  db.prepare(
    "INSERT OR REPLACE INTO smart_positions_wallets (wallet, fetched_at, complete, held_at) VALUES (?, ?, ?, NULL)",
  ).run(wallet, fetchedAt, complete ? 1 : 0);
}

function category(db: DB, event: string, cat: string | null): void {
  db.prepare(
    "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, NULL, ?)",
  ).run(event, cat, NOW - HOUR);
}

function boardRow(
  db: DB,
  period: string,
  rank: number,
  wallet: string,
  over: Partial<{
    name: string | null;
    pnl: number;
    volume: number | null;
    readAt: number;
  }> = {},
): void {
  db.prepare(
    `INSERT INTO official_board (period, rank, wallet, name, pnl, volume, read_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    period,
    rank,
    wallet,
    over.name ?? null,
    over.pnl ?? 100_000 / rank,
    over.volume === undefined ? 50_000 : over.volume,
    over.readAt ?? NOW - 300,
  );
}

describe("mainCategory", () => {
  it("picks the category with the most value and its share of all value", () => {
    const m = new Map([
      ["politics", 600],
      ["sports", 300],
    ]);
    // 100 of the 1,000 sit in markets without a category.
    expect(mainCategory(m, 1000)).toEqual({ cat: "politics", share: 0.6 });
  });

  it("breaks a tie toward the smaller key and knows nothing without categories", () => {
    const tie = new Map([
      ["sports", 500],
      ["crypto", 500],
    ]);
    expect(mainCategory(tie, 1000).cat).toBe("crypto");
    expect(mainCategory(new Map(), 1000)).toEqual({ cat: null, share: null });
    expect(mainCategory(new Map([["sports", 0]]), 0)).toEqual({
      cat: null,
      share: null,
    });
  });
});

describe("readWhalesBoard", () => {
  it("is empty and quiet on a fresh database", () => {
    const db = openDb(":memory:");
    const b = readWhalesBoard(db, NOW);
    expect(b.pool).toEqual([]);
    for (const p of ["day", "week", "month", "all"] as const) {
      expect(b.boards[p]).toEqual({ rows: [], readAt: null, stale: false });
    }
    expect(b.holdingsAt).toBeNull();
    expect(b.holdingsStale).toBe(false);
    expect(b.boardsOkAt).toBeNull();
  });

  it("reads the stats off wallet_stats and falls back to the pool's own numbers", () => {
    const db = openDb(":memory:");
    const a = addr(1);
    const b = addr(2);
    poolWallet(db, a, { score: 85.456, pnl: 1, win: 0.1, roi: 0.1 });
    walletStats(db, a, { pnl: 5000, win: 0.55123, roi: 0.3, econ: 5200 });
    poolWallet(db, b, { score: 62, pnl: 900, win: 0.7, roi: 0.25 });
    const pool = readWhalesBoard(db, NOW).pool;
    expect(pool.map((r) => r.address)).toEqual([a, b]);
    expect(pool[0]).toMatchObject({
      score: 85.46,
      netPnl: 5000,
      economicPnl: 5200,
      winRate: 0.5512,
      roi: 0.3,
      settled: 40,
      pnl7d: 300,
      pnl30d: 1200,
      statsAt: NOW - 2 * HOUR,
      isMarketMaker: false,
    });
    expect(pool[1]).toMatchObject({
      score: 62,
      netPnl: 900,
      winRate: 0.7,
      roi: 0.25,
      settled: null,
      economicPnl: null,
      pnl7d: null,
      pnl30d: null,
      statsAt: null,
    });
  });

  it("orders by score, then net P/L, with unscored wallets last", () => {
    const db = openDb(":memory:");
    poolWallet(db, addr(1), { score: null, pnl: 99_999 });
    poolWallet(db, addr(2), { score: 70, pnl: 100 });
    poolWallet(db, addr(3), { score: 70, pnl: 500 });
    poolWallet(db, addr(4), { score: 90, pnl: -50 });
    const pool = readWhalesBoard(db, NOW).pool;
    expect(pool.map((r) => r.address)).toEqual([
      addr(4),
      addr(3),
      addr(2),
      addr(1),
    ]);
    expect(pool[3].score).toBeNull();
  });

  it("keeps one row for an address listed twice in different case", () => {
    const db = openDb(":memory:");
    const a = addr(0xabc);
    poolWallet(db, a);
    poolWallet(db, a.toUpperCase().replace("0X", "0x"), { whitelist: true });
    const pool = readWhalesBoard(db, NOW).pool;
    expect(pool).toHaveLength(1);
    expect(pool[0].address).toBe(a);
  });

  it("flags a market maker from the markets it traded", () => {
    const db = openDb(":memory:");
    poolWallet(db, addr(1));
    walletStats(db, addr(1), { markets: 1000 });
    expect(readWhalesBoard(db, NOW).pool[0].isMarketMaker).toBe(true);
  });

  it("sums the open holdings into an exposure with its main category", () => {
    const db = openDb(":memory:");
    const a = addr(1);
    const b = addr(2);
    const c = addr(3);
    const d = addr(4);
    for (const w of [a, b, c, d]) poolWallet(db, w);
    category(db, "ev-pol", "politics");
    category(db, "ev-spo", "sports");
    category(db, "ev-none", null);
    const at = NOW - HOUR;
    position(db, a, 6000, "ev-pol", at, "Big Fish");
    position(db, a, 3000, "ev-spo", at);
    position(db, a, 1000, "ev-none", at);
    walletState(db, a, at, true);
    // Truncated book: the sum is a lower bound.
    position(db, b, 2500, "ev-spo", at);
    walletState(db, b, at, false);
    // Read and empty: known to hold nothing.
    walletState(db, c, at, true);
    // d was never read (a market maker, say): unknown.
    const board = readWhalesBoard(db, NOW);
    const row = (w: string) => board.pool.find((r) => r.address === w)!;
    expect(row(a)).toMatchObject({
      exposure: 10_000,
      exposureFull: true,
      positions: 3,
      mainCat: "politics",
      mainCatShare: 0.6,
      name: "Big Fish",
    });
    expect(row(b)).toMatchObject({
      exposure: 2500,
      exposureFull: false,
      positions: 1,
      mainCat: "sports",
      mainCatShare: 1,
    });
    expect(row(c)).toMatchObject({
      exposure: 0,
      exposureFull: true,
      positions: 0,
      mainCat: null,
      mainCatShare: null,
    });
    expect(row(d)).toMatchObject({
      exposure: null,
      exposureFull: false,
      positions: 0,
      mainCat: null,
    });
    expect(board.holdingsAt).toBe(at);
    expect(board.holdingsStale).toBe(false);
  });

  it("drops a wallet whose last read is outside the snapshot window, and marks an old snapshot stale", () => {
    const db = openDb(":memory:");
    const a = addr(1);
    const b = addr(2);
    poolWallet(db, a);
    poolWallet(db, b);
    const head = NOW - 4 * HOUR;
    position(db, a, 1000, "ev", head);
    walletState(db, a, head, true);
    // b's last read is 4 hours before the newest snapshot: not in it.
    walletState(db, b, head - 4 * HOUR, true);
    const board = readWhalesBoard(db, NOW);
    expect(board.holdingsAt).toBe(head);
    expect(board.holdingsStale).toBe(true);
    expect(board.pool.find((r) => r.address === b)?.exposure).toBeNull();
    expect(board.pool.find((r) => r.address === a)?.exposure).toBe(1000);
  });

  it("lists each official board with what this site knows of each wallet", () => {
    const db = openDb(":memory:");
    const white = addr(1);
    const pooled = addr(2);
    const cand = addr(3);
    const stranger = addr(4);
    poolWallet(db, white, { whitelist: true, score: 88 });
    poolWallet(db, pooled, { score: 64 });
    walletStats(db, pooled, { markets: 1500 });
    db.prepare(
      `INSERT INTO wallet_candidates (address, channel, condition_id, evidence_ts, usd, created_at)
       VALUES (?, 'echo', '0xc', ?, 5000, ?)`,
    ).run(cand, NOW - 86_400, NOW - 86_400);
    category(db, "ev-c", "crypto");
    position(db, pooled, 4000, "ev-c", NOW - HOUR, "Holder Name");
    walletState(db, pooled, NOW - HOUR, true);
    // An outside wallet's holdings are never shown, even if a stray row exists.
    position(db, stranger, 9000, "ev-c", NOW - HOUR);
    walletState(db, stranger, NOW - HOUR, true);

    boardRow(db, "week", 1, stranger, { name: "Top Dog", pnl: 250_000.4 });
    boardRow(db, "week", 2, pooled, { name: `${pooled}-1712345678` });
    boardRow(db, "week", 3, white, { volume: null });
    boardRow(db, "week", 4, cand);
    boardRow(db, "all", 7, pooled, { readAt: NOW - 3 * HOUR });

    const b = readWhalesBoard(db, NOW);
    const week = b.boards.week;
    expect(week.readAt).toBe(NOW - 300);
    expect(week.stale).toBe(false);
    expect(week.rows.map((r) => [r.rank, r.status])).toEqual([
      [1, "none"],
      [2, "pool"],
      [3, "whitelist"],
      [4, "candidate"],
    ]);
    expect(week.rows[0]).toMatchObject({
      address: stranger,
      name: "Top Dog",
      pnl: 250_000,
      volume: 50_000,
      score: null,
      exposure: null,
      mainCat: null,
    });
    // An auto name (address plus suffix) is not a name; the holdings one stands in.
    expect(week.rows[1]).toMatchObject({
      name: "Holder Name",
      score: 64,
      isMarketMaker: true,
      exposure: 4000,
      exposureFull: true,
      mainCat: "crypto",
    });
    expect(week.rows[2]).toMatchObject({ score: 88, volume: null });
    // Win rate: a pool wallet carries its pool row's (stats first, then the pool's own);
    // an outside wallet has one only when the site has read its stats.
    expect(week.rows.map((r) => [r.winRate, r.settled])).toEqual([
      [null, null],
      [0.55, 40],
      [0.6, null],
      [null, null],
    ]);
    expect(b.boards.all.stale).toBe(true);
    expect(b.boards.day.rows).toEqual([]);

    // The pool rows carry their ranks.
    const pooledRow = b.pool.find((r) => r.address === pooled)!;
    expect(pooledRow.ranks).toEqual({ week: 2, all: 7 });
    expect(b.pool.find((r) => r.address === white)!.ranks).toEqual({ week: 3 });
  });

  it("reads an outside board wallet's win rate from its stats when the site has them", () => {
    const db = openDb(":memory:");
    const outside = addr(9);
    walletStats(db, outside, { win: 0.71234, settled: 88 });
    boardRow(db, "month", 1, outside);
    const row = readWhalesBoard(db, NOW).boards.month.rows[0];
    expect(row).toMatchObject({ status: "none", winRate: 0.7123, settled: 88 });
  });

  it("names a pool wallet from a board before its holdings", () => {
    const db = openDb(":memory:");
    const a = addr(1);
    poolWallet(db, a);
    position(db, a, 100, "ev", NOW - HOUR, "From Holdings");
    walletState(db, a, NOW - HOUR, true);
    boardRow(db, "day", 5, a, { name: "From Board" });
    expect(readWhalesBoard(db, NOW).pool[0].name).toBe("From Board");
  });

  it("passes the boards loop's last good read through", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      BOARDS_RUN_KEY,
      JSON.stringify({
        startedAt: NOW - 600,
        ms: 900,
        ok: [],
        failed: ["day", "week", "month", "all"],
        rows: 0,
        error: "day: timeout",
        lastOkAt: NOW - 3000,
      }),
    );
    expect(readWhalesBoard(db, NOW).boardsOkAt).toBe(NOW - 3000);
  });
});

describe("pnlSparkSlots (charting V23)", () => {
  const DAY = 86_400;
  const t = 1_800_000_000;

  it("counts days back from the curve's own newest point, newest in the last slot", () => {
    const s = pnlSparkSlots([
      [t - 30 * DAY, 100],
      [t - 2 * DAY - 3600, 400],
      [t, 900],
    ])!;
    expect(s).toHaveLength(PNL_SPARK_SLOTS);
    expect(s[0]).toBe(100);
    expect(s[PNL_SPARK_SLOTS - 3]).toBe(400);
    expect(s[PNL_SPARK_SLOTS - 1]).toBe(900);
    expect(s.filter((v) => v != null)).toHaveLength(3);
  });

  it("drops points older than 30 days and keeps the later point of a shared day", () => {
    const s = pnlSparkSlots([
      [t - 40 * DAY, 1],
      [t - DAY - 7200, 5],
      [t - DAY + 7200, 6],
      [t, 7],
    ])!;
    expect(s[PNL_SPARK_SLOTS - 2]).toBe(6);
    expect(s.filter((v) => v != null)).toEqual([6, 7]);
  });

  it("is null without two days of points", () => {
    expect(pnlSparkSlots(null)).toBeNull();
    expect(pnlSparkSlots([[t, 1]])).toBeNull();
    expect(
      pnlSparkSlots([
        [t - 50 * DAY, 1],
        [t, 2],
      ]),
    ).toBeNull();
  });

  it("readWhalesBoard puts the stored curve on pool rows; no stored curve is null", () => {
    const db = openDb(":memory:");
    const a = addr(1);
    const b = addr(2);
    poolWallet(db, a, { score: 80 });
    walletStats(db, a, {
      curve: JSON.stringify([
        [t - DAY, -50],
        [t, 120],
      ]),
    });
    poolWallet(db, b, { score: 70 });
    walletStats(db, b, { curve: "garbage" });
    const pool = readWhalesBoard(db, NOW).pool;
    expect(pool[0].pnlSpark?.slice(-2)).toEqual([-50, 120]);
    expect(pool[1].pnlSpark).toBeNull();
  });
});
