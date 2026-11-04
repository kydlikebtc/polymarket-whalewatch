import { describe, expect, it } from "vitest";
import { openDb } from "./db";
import { MOVE_FLOOR_USD } from "./holdingsRules";
import {
  diffWalletBook,
  insertMove,
  LAG_SLACK_SEC,
  MASS_WIPE_MIN,
  moveUsd,
  planWallets,
  posKey,
  queryMoves,
  tradePriceOf,
  WIPE_MIN_POSITIONS,
  type FetchedBook,
  type PositionMove,
  type WalletState,
} from "./positionMoves";
import type { SmartPosition, StoredPosition } from "./smartPositions";

const T0 = 1_793_700_000; // 上一份快照(2026-11-03 ~10:40Z)
const T1 = T0 + 3600; // 这一份
const W = `0xab${"1".padStart(38, "0")}`;
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

function sp(
  n: number,
  outcomeIndex: 0 | 1,
  over: Partial<SmartPosition> = {},
): SmartPosition {
  return {
    wallet: W,
    conditionId: cid(n),
    outcomeIndex,
    outcome: outcomeIndex === 0 ? "Yes" : "No",
    title: `Market ${n}`,
    slug: `market-${n}`,
    eventSlug: `event-${n}`,
    endDate: "2026-12-31",
    name: "Whale",
    size: 10_000,
    costUsd: 4_000,
    curPrice: 0.5,
    valueUsd: 5_000,
    firstEntryAt: T0 - 5 * 86_400,
    lastEventAt: T0 + 600, // 两份快照之间动过
    mergeable: false,
    ...over,
  };
}

const stored = (ps: SmartPosition[], fetchedAt = T0): StoredPosition[] =>
  ps.map((p) => ({ ...p, fetchedAt }));

const prevBook = (positions: SmartPosition[], complete = true) => ({
  fetchedAt: T0,
  complete,
  positions,
});
const nextBook = (
  positions: SmartPosition[],
  complete = true,
  settled: string[] = [],
) => ({ fetchedAt: T1, complete, positions, settledKeys: new Set(settled) });

const kinds = (moves: PositionMove[]) =>
  moves.map((m) => `${m.kind}:${m.title}`).sort();

describe("moveUsd / tradePriceOf", () => {
  it("金额:|Δ股数| × 价格 与 |Δ成本| 取大的;价格缺失只看成本", () => {
    expect(moveUsd(5_000, 0.55, 2_700)).toBe(2_750);
    expect(moveUsd(-3_000, 0.2, -1_200)).toBe(1_200);
    expect(moveUsd(4_000, null, 900)).toBe(900);
  });

  it("加进来的股数的均价只给新开 / 加仓,算出来不在 0–1 之间当不知道", () => {
    const m = (over: Partial<PositionMove>): PositionMove => ({
      ts: T1,
      prevTs: T0,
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
      title: "t",
      slug: "s",
      eventSlug: "e",
      endDate: null,
      name: null,
      ...over,
    });
    expect(tradePriceOf(m({}))).toBeCloseTo(0.54, 6);
    expect(tradePriceOf(m({ kind: "reduce" }))).toBeNull();
    expect(tradePriceOf(m({ costAfter: 4_000 }))).toBeNull(); // 成本没涨
    expect(tradePriceOf(m({ costAfter: 30_000 }))).toBeNull(); // 均价 > 1
  });
});

describe("diffWalletBook", () => {
  it("新开、加仓、减仓、清仓;金额不到门槛的不记;清仓用上一份的现价", () => {
    const prev = [
      sp(1, 0), // 加仓
      sp(2, 1, { size: 5_000, costUsd: 2_000, curPrice: 0.4, valueUsd: 2_000 }), // 减仓
      sp(3, 0, { size: 8_000, costUsd: 3_000, curPrice: 0.5, valueUsd: 4_000 }), // 清仓
      sp(4, 0, { size: 3_000, costUsd: 1_500, valueUsd: 1_500 }), // 小加仓
    ];
    const next = [
      sp(1, 0, {
        size: 15_000,
        costUsd: 6_700,
        curPrice: 0.55,
        valueUsd: 8_250,
      }),
      sp(2, 1, { size: 2_000, costUsd: 800, curPrice: 0.45, valueUsd: 900 }),
      sp(4, 0, { size: 3_500, costUsd: 1_750, valueUsd: 1_750 }), // +$250
      sp(5, 1, {
        size: 4_000,
        costUsd: 2_000,
        valueUsd: 2_000,
        firstEntryAt: T0 + 300,
      }),
      sp(6, 0, { size: 1_000, costUsd: 300, curPrice: 0.3, valueUsd: 300 }), // 小新开
    ];
    const d = diffWalletBook(W, prevBook(prev), nextBook(next));
    expect(d.inconsistent).toBe(0);
    expect(d.reappeared).toEqual([]);
    const by = new Map(d.moves.map((m) => [m.title, m]));
    expect(kinds(d.moves)).toEqual([
      "add:Market 1",
      "exit:Market 3",
      "open:Market 5",
      "reduce:Market 2",
    ]);
    expect(by.get("Market 1")).toMatchObject({
      ts: T1,
      prevTs: T0,
      sizeBefore: 10_000,
      sizeAfter: 15_000,
      costBefore: 4_000,
      costAfter: 6_700,
      price: 0.55,
      usd: 2_750,
    });
    expect(by.get("Market 2")).toMatchObject({ usd: 1_350, price: 0.45 });
    expect(by.get("Market 3")).toMatchObject({
      sizeBefore: 8_000,
      sizeAfter: 0,
      costAfter: 0,
      price: 0.5,
      usd: 4_000,
      outcome: "Yes",
      name: "Whale",
    });
    expect(by.get("Market 5")).toMatchObject({
      sizeBefore: 0,
      costBefore: 0,
      usd: 2_000,
      outcomeIndex: 1,
    });
    for (const m of d.moves)
      expect(m.usd).toBeGreaterThanOrEqual(MOVE_FLOOR_USD);
  });

  it("上一份不是整本:新出现的仓只有首次建仓晚于上一份才算新开", () => {
    const next = [
      sp(1, 0),
      sp(7, 0, { firstEntryAt: T0 + 60 }), // 上一份之后才建仓 → 新开
      sp(8, 0, { firstEntryAt: T0 - 86_400 }), // 可能在上一份的页外 → 不判
    ];
    const d = diffWalletBook(W, prevBook([sp(1, 0)], false), nextBook(next));
    expect(kinds(d.moves)).toEqual(["open:Market 7"]);
  });

  it("这一份不是整本,或上游标了已结算:不见了不算清仓", () => {
    const prev = [sp(1, 0), sp(3, 0)];
    expect(
      diffWalletBook(W, prevBook(prev), nextBook([sp(1, 0)], false)).moves,
    ).toEqual([]);
    expect(
      diffWalletBook(
        W,
        prevBook(prev),
        nextBook([sp(1, 0)], true, [posKey(cid(3), 0)]),
      ).moves,
    ).toEqual([]);
    // 另一边结算不算这一边:键带 outcomeIndex
    expect(
      kinds(
        diffWalletBook(
          W,
          prevBook(prev),
          nextBook([sp(1, 0)], true, [posKey(cid(3), 1)]),
        ).moves,
      ),
    ).toEqual(["exit:Market 3"]);
  });

  it("仓位变了、最近一次动作却早于上一份快照:不记;新出现的这种是上一份漏读", () => {
    const quiet = T0 - LAG_SLACK_SEC - 1;
    const prev = [sp(1, 0), sp(2, 0)];
    const next = [
      sp(1, 0, { size: 20_000, costUsd: 9_000, lastEventAt: quiet }), // 不一致
      sp(2, 0, { size: 20_000, costUsd: 9_000, lastEventAt: T0 - 60 }), // 上游入库慢,照记
      sp(9, 1, { lastEventAt: T0 - 2 * 86_400 }), // 上一份漏读了它
      sp(10, 0, { lastEventAt: T0 - LAG_SLACK_SEC + 60, firstEntryAt: null }), // 入库慢的新开
    ];
    const d = diffWalletBook(W, prevBook(prev), nextBook(next));
    expect(d.inconsistent).toBe(1);
    expect(d.reappeared).toEqual([{ conditionId: cid(9), outcomeIndex: 1 }]);
    expect(kinds(d.moves)).toEqual(["add:Market 2", "open:Market 10"]);
  });

  it("股数没变不记(成本、市值变了也不算);没有现价按市值反推", () => {
    const d = diffWalletBook(
      W,
      prevBook([sp(1, 0)]),
      nextBook([
        sp(1, 0, { size: 10_000.004, costUsd: 9_000, valueUsd: 9_000 }),
        sp(2, 0, { curPrice: null, size: 4_000, valueUsd: 2_400, costUsd: 0 }),
      ]),
    );
    expect(d.moves).toHaveLength(1);
    expect(d.moves[0]).toMatchObject({ kind: "open", price: 0.6, usd: 2_400 });
  });
});

describe("planWallets", () => {
  const book = (wallet: string, positions: SmartPosition[]): FetchedBook => ({
    wallet,
    complete: true,
    positions: positions.map((p) => ({ ...p, wallet })),
    settledKeys: [],
  });
  const addr = (n: number) => `0xcd${n.toString(16).padStart(38, "0")}`;

  it("新钱包只存不比;表里有行、没有状态的(上线前留下的)按「不知道是不是整本」比", () => {
    const fresh = addr(1);
    const legacy = addr(2);
    const rows = new Map([
      [legacy, stored([sp(1, 0)]).map((r) => ({ ...r, wallet: legacy }))],
    ]);
    const { plans } = planWallets(
      [
        book(fresh, [sp(1, 0)]),
        book(legacy, [
          sp(1, 0, { size: 16_000, costUsd: 7_000 }),
          sp(2, 0, { firstEntryAt: T0 - 86_400 }),
        ]),
      ],
      rows,
      new Map(),
      T1,
    );
    expect(plans[0]).toMatchObject({
      action: "apply",
      diff: null,
      prevTs: null,
    });
    expect(plans[1].action).toBe("apply");
    expect(plans[1].prevTs).toBe(T0);
    // 不知道上一份是不是整本:老仓的加仓照记,建仓早于上一份的新仓不判
    expect(kinds(plans[1].diff!.moves)).toEqual(["add:Market 1"]);
  });

  it("读空:上一份 ≥3 个仓、这次一个都没有,先不信;下一轮还是空才认;不到 3 个的照认", () => {
    const big = addr(3);
    const small = addr(4);
    const three = [sp(1, 0), sp(2, 0), sp(3, 1)];
    const rows = new Map([
      [big, stored(three).map((r) => ({ ...r, wallet: big }))],
      [
        small,
        stored([sp(4, 0), sp(5, 0)]).map((r) => ({ ...r, wallet: small })),
      ],
    ]);
    expect(WIPE_MIN_POSITIONS).toBe(3);
    const first = planWallets(
      [book(big, []), book(small, [])],
      rows,
      new Map(),
      T1,
    );
    expect(first.massWipe).toBe(false);
    expect(first.plans[0]).toMatchObject({
      action: "hold",
      diff: null,
      prevTs: T0,
    });
    expect(first.plans[1].action).toBe("apply");
    expect(first.plans[1].diff!.moves.map((m) => m.kind)).toEqual([
      "exit",
      "exit",
    ]);

    const held = new Map<string, WalletState>([
      [big, { fetchedAt: T0, complete: true, heldAt: T1 }],
    ]);
    const second = planWallets([book(big, [])], rows, held, T1 + 3600);
    expect(second.plans[0].action).toBe("apply");
    expect(second.plans[0].diff!.moves.map((m) => m.kind)).toEqual([
      "exit",
      "exit",
      "exit",
    ]);
    expect(second.plans[0].diff!.prevTs).toBe(T0);

    // 只剩已结算的行(这一轮全结算了):不是读空,照常比(已结算的不算清仓)
    const settled = planWallets(
      [
        {
          ...book(big, []),
          settledKeys: three.map((p) => posKey(p.conditionId, p.outcomeIndex)),
        },
      ],
      rows,
      new Map(),
      T1,
    );
    expect(settled.plans[0].action).toBe("apply");
    expect(settled.plans[0].diff!.moves).toEqual([]);
  });

  it("一轮里一半以上可能读空的钱包都读空:整轮都不认,等过一轮的也不认", () => {
    const wallets = Array.from({ length: MASS_WIPE_MIN + 1 }, (_, i) =>
      addr(10 + i),
    );
    const rows = new Map(
      wallets.map((w) => [
        w,
        stored([sp(1, 0), sp(2, 0), sp(3, 0)]).map((r) => ({
          ...r,
          wallet: w,
        })),
      ]),
    );
    const states = new Map<string, WalletState>(
      wallets.map((w) => [w, { fetchedAt: T0, complete: true, heldAt: T1 }]),
    );
    const books = wallets.map((w, i) =>
      i === 0 ? book(w, [sp(1, 0), sp(2, 0), sp(3, 0)]) : book(w, []),
    );
    const { plans, massWipe } = planWallets(books, rows, states, T1 + 3600);
    expect(massWipe).toBe(true);
    expect(plans.map((p) => p.action)).toEqual([
      "apply",
      ...Array(MASS_WIPE_MIN).fill("hold"),
    ]);
  });
});

describe("queryMoves", () => {
  const move = (over: Partial<PositionMove>): PositionMove => ({
    ts: T1,
    prevTs: T0,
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
  const W2 = `0xef${"2".padStart(38, "0")}`;

  function seed() {
    const db = openDb(":memory:");
    for (const m of [
      move({}),
      move({ outcomeIndex: 1, kind: "reduce", usd: 1_500, outcome: "No" }), // 同一轮另一边
      move({
        conditionId: cid(2),
        kind: "open",
        usd: 60_000,
        title: "Fed cut?",
        slug: "fed",
      }),
      move({
        wallet: W2,
        name: "Shark",
        conditionId: cid(3),
        kind: "exit",
        usd: 12_000,
        title: "BTC 100k?",
      }),
      move({
        ts: T0,
        prevTs: T0 - 3600,
        conditionId: cid(4),
        kind: "exit",
        usd: 3_000,
        title: "Old",
      }),
      move({
        ts: T0 - 8 * 86_400,
        prevTs: T0 - 8 * 86_400 - 3600,
        conditionId: cid(5),
        kind: "open",
        usd: 9_000,
        title: "Ancient",
      }),
    ]) {
      insertMove(db, m);
    }
    return db;
  }

  it("新的快照在前,同一张里金额大的在前;分类合计不看 kind;两边同时变动打标", () => {
    const db = seed();
    const r = queryMoves(db, {
      kind: "all",
      sinceSec: T0 - 86_400,
      minUsd: 1_000,
      limit: 10,
    });
    expect(r.total).toBe(5);
    expect(r.moves.map((m) => m.title)).toEqual([
      "Fed cut?",
      "BTC 100k?",
      "Will Lazio win?",
      "Will Lazio win?",
      "Old",
    ]);
    expect(r.moves.map((m) => m.bothSides)).toEqual([
      false,
      false,
      true,
      true,
      false,
    ]);
    expect(r.summary).toEqual({
      open: { moves: 1, wallets: 1, usd: 60_000 },
      add: { moves: 1, wallets: 1, usd: 2_750 },
      reduce: { moves: 1, wallets: 1, usd: 1_500 },
      exit: { moves: 2, wallets: 2, usd: 15_000 },
    });
    expect(r.firstTs).toBe(T0 - 8 * 86_400);
    expect(r.moves[2]).toMatchObject({
      key: `${T1}:${W}:${cid(1)}:0`,
      tradePrice: expect.closeTo(0.54, 6),
    });
  });

  it("kind、金额、搜索(标题 / slug / 钱包名 / 地址)、钱包、市场都能筛;limit 只截列表", () => {
    const db = seed();
    const base = { sinceSec: T0 - 86_400, minUsd: 1_000, limit: 10 } as const;
    const exits = queryMoves(db, { ...base, kind: "exit" });
    expect(exits.total).toBe(2);
    expect(exits.moves.map((m) => m.title)).toEqual(["BTC 100k?", "Old"]);
    expect(exits.summary.open.moves).toBe(1); // 合计不看 kind

    expect(queryMoves(db, { ...base, kind: "all", minUsd: 10_000 }).total).toBe(
      2,
    );
    expect(
      queryMoves(db, { ...base, kind: "all", q: "FED" }).moves[0].title,
    ).toBe("Fed cut?");
    expect(queryMoves(db, { ...base, kind: "all", q: "shark" }).total).toBe(1);
    expect(queryMoves(db, { ...base, kind: "all", q: "0xef" }).total).toBe(1);
    expect(queryMoves(db, { ...base, kind: "all", q: "100%" }).total).toBe(0); // % 不当通配
    expect(
      queryMoves(db, {
        ...base,
        kind: "all",
        wallet: W2.toUpperCase().replace("0X", "0x"),
      }).total,
    ).toBe(1);
    expect(
      queryMoves(db, { ...base, kind: "all", conditionId: cid(1) }).total,
    ).toBe(2);
    const one = queryMoves(db, { ...base, kind: "all", limit: 1 });
    expect(one.total).toBe(5);
    expect(one.moves).toHaveLength(1);
  });

  it("空表:全是 0,firstTs 为 null", () => {
    const r = queryMoves(openDb(":memory:"), {
      kind: "all",
      sinceSec: 0,
      minUsd: 0,
      limit: 10,
    });
    expect(r.total).toBe(0);
    expect(r.moves).toEqual([]);
    expect(r.firstTs).toBeNull();
    expect(r.summary.exit).toEqual({ moves: 0, wallets: 0, usd: 0 });
  });
});
