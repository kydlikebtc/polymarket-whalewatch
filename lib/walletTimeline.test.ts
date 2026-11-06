import { describe, expect, it } from "vitest";
import { openDb } from "./db";
import { MOVE_FLOOR_USD, MOVES_KEEP_DAYS } from "./holdingsRules";
import { insertMove, type PositionMove } from "./positionMoves";
import { loadWalletTimeline, WALLET_TIMELINE_LIMIT } from "./walletTimeline";

// 钱包档案「持仓时间线」(第二轮 U8):按钱包读持仓变动表,零上游。

const NOW = 1_793_800_000;
const T1 = NOW - 3600;
const W = `0xab${"1".padStart(38, "0")}`;
const W2 = `0xef${"2".padStart(38, "0")}`;
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

const move = (over: Partial<PositionMove>): PositionMove => ({
  ts: T1,
  prevTs: T1 - 3600,
  wallet: W,
  conditionId: cid(1),
  outcomeIndex: 0,
  kind: "add",
  sizeBefore: 10_000,
  sizeAfter: 15_000,
  costBefore: 4_000,
  costAfter: 6_700,
  price: 0.55,
  usd: 2_750,
  outcome: "Yes",
  title: "Will Lazio win?",
  slug: "lazio-win",
  eventSlug: "lazio",
  endDate: "2026-12-01",
  name: "Whale",
  ...over,
});

const snapshot = (
  db: ReturnType<typeof openDb>,
  wallet: string,
  fetchedAt: number,
  complete: boolean,
) =>
  db
    .prepare(
      "INSERT INTO smart_positions_wallets (wallet, fetched_at, complete, held_at) VALUES (?, ?, ?, NULL)",
    )
    .run(wallet, fetchedAt, complete ? 1 : 0);

function seed() {
  const db = openDb(":memory:");
  for (const m of [
    move({}),
    move({
      conditionId: cid(2),
      kind: "open",
      sizeBefore: 0,
      costBefore: 0,
      usd: 60_000,
      title: "Fed cut?",
    }),
    move({ conditionId: cid(3), kind: "reduce", usd: 500, title: "Tiny" }), // 门槛以下
    move({
      ts: NOW - 2 * 86_400,
      prevTs: NOW - 2 * 86_400 - 3600,
      conditionId: cid(4),
      kind: "exit",
      usd: 12_000,
      title: "BTC 100k?",
    }),
    move({
      ts: NOW - (MOVES_KEEP_DAYS + 1) * 86_400,
      prevTs: NOW - (MOVES_KEEP_DAYS + 1) * 86_400 - 3600,
      conditionId: cid(5),
      kind: "open",
      usd: 9_000,
      title: "Ancient",
    }),
    move({ wallet: W2, conditionId: cid(6), kind: "open", usd: 50_000 }),
  ]) {
    insertMove(db, m);
  }
  return db;
}

describe("loadWalletTimeline", () => {
  it("池外钱包(不在快照名单、近 30 天也没有变动)= null,档案上整块不出", () => {
    const db = seed();
    expect(loadWalletTimeline(db, `0x${"9".repeat(40)}`, NOW)).toBeNull();
    expect(loadWalletTimeline(openDb(":memory:"), W, NOW)).toBeNull();
  });

  it("只读这个钱包、近 30 天、单笔 ≥ 门槛的;新的快照在前、同一张里金额大的在前", () => {
    const db = seed();
    snapshot(db, W, NOW - 600, true);
    const t = loadWalletTimeline(db, W.toUpperCase().replace("0X", "0x"), NOW);
    expect(t).not.toBeNull();
    expect(t?.snapshotAt).toBe(NOW - 600);
    expect(t?.complete).toBe(true);
    expect(t?.total).toBe(3);
    expect(t?.moves.map((m) => m.title)).toEqual([
      "Fed cut?",
      "Will Lazio win?",
      "BTC 100k?",
    ]);
    expect(t?.moves.every((m) => m.wallet === W)).toBe(true);
    expect(t?.summary).toEqual({
      open: { moves: 1, wallets: 1, usd: 60_000 },
      add: { moves: 1, wallets: 1, usd: 2_750 },
      reduce: { moves: 0, wallets: 0, usd: 0 },
      exit: { moves: 1, wallets: 1, usd: 12_000 },
    });
    // 「记录从哪天起」是整张表最早的一笔,不只看这个钱包。
    expect(t?.firstTs).toBe(NOW - (MOVES_KEEP_DAYS + 1) * 86_400);
    expect(t?.rules).toEqual({
      keepDays: MOVES_KEEP_DAYS,
      floorUsd: MOVE_FLOOR_USD,
      limit: WALLET_TIMELINE_LIMIT,
    });
  });

  it("离开了池子(名单里没有了)但近 30 天有变动:snapshotAt = null,变动照列", () => {
    const db = seed();
    const t = loadWalletTimeline(db, W2, NOW);
    expect(t?.snapshotAt).toBeNull();
    expect(t?.complete).toBe(false);
    expect(t?.total).toBe(1);
  });

  it("在名单里但近 30 天没有变动:给空的时间线,不是 null;没整本取到照实说", () => {
    const db = openDb(":memory:");
    snapshot(db, W, NOW - 600, false);
    const t = loadWalletTimeline(db, W, NOW);
    expect(t).toMatchObject({
      snapshotAt: NOW - 600,
      complete: false,
      total: 0,
      moves: [],
      firstTs: null,
    });
  });

  it("超过上限只列最新的那些,total 照算全部", () => {
    const db = openDb(":memory:");
    snapshot(db, W, NOW - 600, true);
    const n = WALLET_TIMELINE_LIMIT + 5;
    for (let i = 0; i < n; i++) {
      insertMove(
        db,
        move({
          ts: T1 - i * 3600,
          prevTs: T1 - (i + 1) * 3600,
          conditionId: cid(i + 1),
        }),
      );
    }
    const t = loadWalletTimeline(db, W, NOW);
    expect(t?.total).toBe(n);
    expect(t?.moves).toHaveLength(WALLET_TIMELINE_LIMIT);
    expect(t?.moves[0].ts).toBe(T1);
  });
});
