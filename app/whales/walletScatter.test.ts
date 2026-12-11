import { describe, expect, it } from "vitest";
import type {
  BoardWhaleRow,
  PoolWhaleRow,
  WhaleBoardTable,
} from "../../lib/whalesBoard";
import {
  PNL_C,
  pnlRange,
  SCATTER_LABELS,
  walletScatter,
  winBounds,
} from "./walletScatter";

const addr = (n: number): string => `0x${n.toString(16).padStart(40, "0")}`;

const pool = (n: number, over: Partial<PoolWhaleRow> = {}): PoolWhaleRow => ({
  address: addr(n),
  name: null,
  source: "leaderboard",
  isWhitelist: false,
  score: 70,
  pnl7d: 100,
  pnl30d: 1000,
  pnlSpark: null,
  netPnl: 1000,
  economicPnl: null,
  winRate: 0.6,
  roi: 0.2,
  settled: 20,
  isMarketMaker: false,
  statsAt: null,
  exposure: 5000,
  exposureFull: true,
  positions: 3,
  mainCat: "sports",
  mainCatShare: 0.7,
  tags: [],
  ranks: {},
  follow: null,
  ...over,
});

const row = (
  rank: number,
  n: number,
  over: Partial<BoardWhaleRow> = {},
): BoardWhaleRow => ({
  rank,
  address: addr(n),
  name: null,
  pnl: 50_000,
  volume: 5000,
  status: "none",
  score: null,
  isMarketMaker: false,
  exposure: null,
  exposureFull: false,
  mainCat: null,
  winRate: 0.5,
  settled: 10,
  ...over,
});

const table = (rows: BoardWhaleRow[]): WhaleBoardTable => ({
  rows,
  readAt: 1,
  stale: false,
});

describe("walletScatter", () => {
  const p = [
    pool(1, { pnl7d: 200, pnl30d: 9000 }),
    pool(2, { pnl7d: null, pnl30d: -3000 }),
    pool(3, { winRate: null, settled: null, isMarketMaker: true }),
  ];
  const week = table([
    row(1, 1, { pnl: 80_000, status: "pool" }),
    row(2, 10, { pnl: 60_000 }),
    row(3, 11, { winRate: null, settled: null }),
  ]);
  const month = table([
    row(1, 12, { pnl: 400_000, name: "far" }),
    row(2, 2, { pnl: 300_000, status: "pool" }),
  ]);
  const boards = { week, month };

  it("draws the pool with its own 30-day pnl and counts what it cannot place", () => {
    const s = walletScatter(p, boards, "pool", "30d");
    expect(s.dots.map((d) => [d.address, d.from, d.pnl])).toEqual([
      [addr(1), "pool", 9000],
      [addr(2), "pool", -3000],
    ]);
    expect(s.noPnl).toBe(0);
    // 做市商没有胜率。
    expect(s.noWin).toBe(1);
    expect(s.dots[1].rank).toBe(2);
  });

  it("uses the 7-day pnl for the week span and skips wallets without one", () => {
    const s = walletScatter(p, boards, "pool", "7d");
    expect(s.dots.map((d) => [d.address, d.pnl, d.rank])).toEqual([
      [addr(1), 200, 1],
    ]);
    expect(s.noPnl).toBe(1);
    expect(s.noWin).toBe(1);
  });

  it("draws every board row with a win rate for the board view, pool or not", () => {
    const s = walletScatter(p, boards, "board", "7d");
    expect(s.dots.map((d) => [d.address, d.from, d.pnl])).toEqual([
      [addr(1), "board", 80_000],
      [addr(10), "board", 60_000],
    ]);
    expect(s.noWin).toBe(1);
    expect(s.noPnl).toBe(0);
  });

  it("draws a wallet on both lists once, as a pool dot", () => {
    const s = walletScatter(p, boards, "both", "30d");
    expect(s.dots.map((d) => [d.address, d.from])).toEqual([
      [addr(1), "pool"],
      [addr(2), "pool"],
      [addr(12), "board"],
    ]);
    // 池里那一行的盈亏,不是榜上那个。
    expect(s.dots[1].pnl).toBe(-3000);
    expect(s.dots[1].rank).toBe(2);
  });

  it("skips a pool-status board row even when the pool list is filtered out", () => {
    const s = walletScatter([], boards, "both", "30d");
    expect(s.dots.map((d) => d.address)).toEqual([addr(12)]);
  });

  it("labels the dots furthest from zero", () => {
    const many = Array.from({ length: 8 }, (_, k) =>
      pool(k + 1, { pnl30d: (k % 2 ? -1 : 1) * (k + 1) * 1000 }),
    );
    const s = walletScatter(many, boards, "pool", "30d");
    const labelled = s.dots.filter((d) => d.label).map((d) => d.pnl);
    expect(labelled).toHaveLength(SCATTER_LABELS);
    expect(labelled.sort((a, b) => a - b)).toEqual([-8000, -6000, 5000, 7000]);
  });

  it("splits the labels between the pool and the board when both are drawn", () => {
    const many = Array.from({ length: 6 }, (_, k) =>
      pool(k + 1, { pnl30d: (k + 1) * 1000 }),
    );
    const s = walletScatter(many, boards, "both", "30d");
    const labelled = s.dots.filter((d) => d.label).map((d) => [d.from, d.pnl]);
    expect(labelled).toEqual([
      ["pool", 5000],
      ["pool", 6000],
      ["board", 400_000],
    ]);
    const narrow = walletScatter(many, boards, "both", "30d", 2);
    expect(
      narrow.dots.filter((d) => d.label).map((d) => [d.from, d.pnl]),
    ).toEqual([
      ["pool", 6000],
      ["board", 400_000],
    ]);
  });
});

describe("pnlRange", () => {
  it("pads the far side by a fifth and stops at zero on a side with no dots", () => {
    expect(pnlRange([])).toEqual({ min: -PNL_C, max: PNL_C });
    expect(pnlRange([500_000, 2000])).toEqual({ min: 0, max: 600_000 });
    expect(pnlRange([-1_000_000, -3000])).toEqual({ min: -1_200_000, max: 0 });
    expect(pnlRange([-2000, 3000])).toEqual({ min: -PNL_C, max: PNL_C });
    expect(pnlRange([-50_000, 200_000])).toEqual({
      min: -60_000,
      max: 240_000,
    });
  });
});

describe("winBounds", () => {
  it("pads five points and rounds to 5%", () => {
    expect(winBounds([])).toEqual({ min: 0, max: 1 });
    expect(winBounds([0.42, 0.81])).toEqual({ min: 0.35, max: 0.9 });
    expect(winBounds([0.02, 0.99])).toEqual({ min: 0, max: 1 });
  });
});
