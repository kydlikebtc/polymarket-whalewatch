import { describe, expect, it } from "vitest";
import type { WalletLocal, WinnersView } from "./bigWinners";
import type { ComboFillView, ComboMarketView } from "./comboFills";
import type { ComboRecord } from "./comboRecord";
import {
  toBigWinners,
  toComboRadarFill,
  toComboRadarMarket,
  toComboRadarRecord,
  toComboRadarRun,
  toComboRadarSummary,
  toEventCard,
  toHoldingsBoardMarket,
  toHoldingsBoardRun,
  toHoldingsBoardSettlement,
  toHoldingsBoardSettlementOverview,
  toHoldingsMove,
  toHoldingsMovesRun,
  toHoldingsMovesSummary,
  toMarketHolders,
  toMarketReplay,
  toMarketResolution,
  toOiHistory,
  toOrderFill,
  toOrderQuote,
  toOrderView,
  toStreamItem,
  toWalletPnl,
  toWalletReading,
  VIEW_NOTICE,
} from "./contractViews";
import type { EventView } from "./eventView";
import type { OrderFillRow, OrderQuoteRow, OrderStateRow } from "./orders/api";
import type { HoldersResult } from "./holdersService";
import type { OiHistory } from "./oiHistory";
import type {
  HoldingSettlement,
  SettlementOverview,
} from "./holdingsSettlement";
import type { MoveView } from "./positionMoves";
import type { MarketReplayBody } from "./replayService";
import type { ResolutionState } from "./resolutions";
import type { HoldingMarket, SideWallet, SnapshotRun } from "./smartPositions";
import type { WalletPnlResult } from "./walletPnlService";
import type { FeedItem } from "./whaleFeed";

// 对外投影层的键集金样。这些测试**就是**契约的一部分:对外字段只增不改,
// 加一个字段 = 先改这里、再改 docs/api-access.md §18/§19。站内类型多长一个字段,
// 这里一条也不该红 —— 每个投影都喂一个带「站内私货」的输入来钉这一点。

const LEAK = "__internal_only__";

/** 对象里出现过的全部键(递归,含数组元素)。 */
function allKeys(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) {
    for (const x of v) allKeys(x, out);
  } else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      out.add(k);
      allKeys(x, out);
    }
  }
  return out;
}

/** 原始评分、站内私货、站内命名一个都不能漏出去。 */
function expectNoLeak(v: unknown, extra: string[] = []) {
  const keys = allKeys(v);
  for (const k of ["score", "local", LEAK, ...extra]) {
    expect(keys.has(k), `对外响应里出现了「${k}」`).toBe(false);
  }
}

const sorted = (o: object) => Object.keys(o).sort();

const local = (over: Partial<WalletLocal> = {}): WalletLocal => ({
  status: "pool",
  score: 85,
  winRate: 0.61,
  isMarketMaker: false,
  ...over,
});

describe("VIEW_NOTICE", () => {
  it("是读物不是信号,带非投资建议", () => {
    expect(VIEW_NOTICE).toContain("不是信号");
    expect(VIEW_NOTICE).toContain("非投资建议");
  });
});

describe("toWalletReading", () => {
  it("没有本站读数 → none,其余为空", () => {
    expect(toWalletReading(null)).toEqual({
      poolStatus: "none",
      scoreBand: null,
      winRate: null,
      isMarketMaker: false,
    });
    expect(toWalletReading(undefined).poolStatus).toBe("none");
  });

  it("原始分换分档,winRate 照给", () => {
    expect(toWalletReading(local({ score: 85 }))).toEqual({
      poolStatus: "pool",
      scoreBand: "high",
      winRate: 0.61,
      isMarketMaker: false,
    });
    expect(toWalletReading(local({ score: 65 })).scoreBand).toBe("mid");
    expect(toWalletReading(local({ score: 12 })).scoreBand).toBe("low");
    expect(toWalletReading(local({ score: null })).scoreBand).toBeNull();
  });
});

// ---------------------------------------------------------------- 持仓榜

const sideWallet = (wallet: string, valueUsd: number): SideWallet =>
  ({
    wallet,
    name: null,
    valueUsd,
    costUsd: valueUsd * 0.8,
    size: valueUsd * 2,
    avgPrice: 0.4,
    unrealizedUsd: valueUsd * 0.2,
    firstEntryAt: 1_790_000_000,
    lastEventAt: 1_790_100_000,
    otherSideUsd: null,
    score: 91,
    isWhitelist: true,
    [LEAK]: 1,
  }) as SideWallet;

function holdingMarket(walletCount: number): HoldingMarket {
  const wallets = Array.from({ length: walletCount }, (_, i) =>
    sideWallet(`0x${String(i + 1).padStart(40, "0")}`, 10_000 - i),
  );
  return {
    conditionId: `0x${"1".repeat(64)}`,
    title: "Fed cuts in December?",
    eventTitle: "Fed decision in December",
    groupItemTitle: "25 bps cut",
    slug: "fed-dec",
    eventSlug: "fed",
    endDate: "2026-12-10",
    sides: [
      {
        outcomeIndex: 0,
        outcome: "Yes",
        walletCount,
        valueUsd: 50_000,
        costUsd: 40_000,
        size: 100_000,
        avgPrice: 0.4,
        curPrice: 0.5,
        unrealizedUsd: 10_000,
        firstEntryMin: 1_790_000_000,
        firstEntryMax: 1_790_000_100,
        entryComplete: true,
        rankUsd: 50_000,
        topShare: 0.3,
        wallets,
        [LEAK]: 1,
      } as HoldingMarket["sides"][number],
    ],
    hedged: [{ wallet: "0xh", name: "hedger", valueUsd: [1_000, 900] }],
    [LEAK]: 1,
  } as HoldingMarket;
}

describe("toHoldingsBoardMarket", () => {
  it("键集金样;size → shares;排序用的 rankUsd 不外露", () => {
    const out = toHoldingsBoardMarket(holdingMarket(2), new Map(), 25);
    expect(sorted(out)).toEqual(
      [
        "conditionId",
        "endDate",
        "eventSlug",
        "hedged",
        "settlement",
        "sides",
        "slug",
        "title",
      ].sort(),
    );
    // 不在前列、或还没查过的市场:settlement 是 null。
    expect(out.settlement).toBeNull();
    expect(sorted(out.sides[0])).toEqual(
      [
        "avgPrice",
        "costUsd",
        "curPrice",
        "entryComplete",
        "firstEntryMax",
        "firstEntryMin",
        "outcome",
        "outcomeIndex",
        "shares",
        "topShare",
        "unrealizedUsd",
        "valueUsd",
        "walletCount",
        "wallets",
      ].sort(),
    );
    expect(sorted(out.sides[0].wallets[0])).toEqual(
      [
        "avgPrice",
        "costUsd",
        "firstEntryAt",
        "lastEventAt",
        "name",
        "otherSideUsd",
        "reading",
        "shares",
        "unrealizedUsd",
        "valueUsd",
        "wallet",
      ].sort(),
    );
    expect(out.sides[0].shares).toBe(100_000);
    expect(out.sides[0].wallets[0].shares).toBe(20_000);
    expect(out.hedged).toEqual([
      { wallet: "0xh", name: "hedger", valueUsd: [1_000, 900] },
    ]);
    expectNoLeak(out, ["size", "rankUsd", "isWhitelist"]);
  });

  it("每边钱包截到 walletsPerSide 个,walletCount 仍是全部", () => {
    const out = toHoldingsBoardMarket(holdingMarket(30), new Map(), 25);
    expect(out.sides[0].wallets).toHaveLength(25);
    expect(out.sides[0].walletCount).toBe(30);
  });

  it("本站读数按小写地址查;查不到就是 none", () => {
    const m = holdingMarket(2);
    m.sides[0].wallets[0].wallet = m.sides[0].wallets[0].wallet.toUpperCase();
    const first = m.sides[0].wallets[0].wallet.toLowerCase();
    const out = toHoldingsBoardMarket(
      m,
      new Map([[first, local({ status: "whitelist", score: 70 })]]),
      25,
    );
    expect(out.sides[0].wallets[0].reading).toEqual({
      poolStatus: "whitelist",
      scoreBand: "mid",
      winRate: 0.61,
      isMarketMaker: false,
    });
    expect(out.sides[0].wallets[1].reading.poolStatus).toBe("none");
  });
});

describe("toHoldingsBoardSettlement / Overview", () => {
  const s: HoldingSettlement = {
    phase: "proposed",
    status: "reproposed",
    verdict: { kind: "outcome", index: 1 },
    verdictOutcome: "No",
    contested: true,
    extendedReview: false,
    expectedAt: 1_800_007_200,
    updatedAt: 1_800_000_000,
    resolvedAt: null,
    wasArbitrated: null,
    phaseSince: 1_800_000_300,
    checkedAt: 1_800_000_600,
  };

  it("键集金样;提议带那一边的名字(与市场卡 resolution 同形)", () => {
    const out = toHoldingsBoardSettlement(s);
    expect(sorted(out)).toEqual(
      [
        "checkedAt",
        "contested",
        "expectedAt",
        "extendedReview",
        "phase",
        "phaseSince",
        "resolvedAt",
        "status",
        "updatedAt",
        "verdict",
        "wasArbitrated",
      ].sort(),
    );
    expect(out.verdict).toEqual({ kind: "outcome", index: 1, outcome: "No" });
    expect(
      toHoldingsBoardSettlement({ ...s, verdict: { kind: "split" } }).verdict,
    ).toEqual({ kind: "split" });
    expect(
      toHoldingsBoardSettlement({ ...s, verdict: null, verdictOutcome: null })
        .verdict,
    ).toBeNull();
  });

  it("总览键集金样,计数逐个点名", () => {
    const o: SettlementOverview = {
      checkedAt: 1_800_000_600,
      stale: false,
      topMarkets: 50,
      counts: {
        pending: 40,
        proposed: 2,
        challenged: 1,
        disputed: 0,
        resolved: 1,
        unknown: 0,
        missing: 3,
        unchecked: 3,
      },
    };
    const out = toHoldingsBoardSettlementOverview(o, "active", {
      everyMin: 10,
      quietEveryMin: 60,
      staleAfterMin: 30,
    });
    expect(sorted(out)).toEqual(
      [
        "checkedAt",
        "counts",
        "everyMin",
        "filter",
        "quietEveryMin",
        "stale",
        "staleAfterMin",
        "topMarkets",
      ].sort(),
    );
    expect(out.counts).toEqual(o.counts);
    expect(out.filter).toBe("active");
  });
});

describe("toHoldingsBoardRun", () => {
  it("不带 startedAt / rows / 原始报错", () => {
    const run: SnapshotRun = {
      startedAt: 1,
      finishedAt: 2,
      pool: 300,
      skippedMm: 4,
      ok: 290,
      failed: 6,
      truncated: 1,
      rows: 5000,
      firstError: "smartPositions 429 https://data-api…",
      compared: 280,
      moves: 40,
      held: 1,
      exitsUnconfirmed: 2,
      retracted: 0,
      inconsistent: 3,
    };
    // 持仓榜的上一轮统计不带变动流的计数(那些在 /api/holdings-moves 的 run 里)。
    expect(toHoldingsBoardRun(run)).toEqual({
      finishedAt: 2,
      pool: 300,
      skippedMm: 4,
      ok: 290,
      failed: 6,
      truncated: 1,
    });
    expect(toHoldingsBoardRun(null)).toBeNull();
  });
});

// ---------------------------------------------------------------- 持仓变动流

function moveView(over: Partial<MoveView> = {}): MoveView {
  return {
    key: `1790003600:0xab00000000000000000000000000000000000001:0x${"1".repeat(64)}:0`,
    ts: 1_790_003_600,
    prevTs: 1_790_000_000,
    wallet: "0xab00000000000000000000000000000000000001",
    conditionId: `0x${"1".repeat(64)}`,
    outcomeIndex: 0,
    kind: "add",
    sizeBefore: 1_000,
    sizeAfter: 5_000,
    costBefore: 400,
    costAfter: 2_000,
    price: 0.45,
    usd: 1_800,
    outcome: "Yes",
    title: "Will it rain?",
    slug: "rain",
    eventSlug: "rain-event",
    endDate: "2026-12-31",
    name: "rainmaker",
    tradePrice: 0.4,
    bothSides: false,
    [LEAK]: 1,
    ...over,
  } as MoveView;
}

describe("持仓变动流投影", () => {
  it("一笔变动:键集金样;size → shares;本站读数换成 reading", () => {
    const m = moveView();
    const out = toHoldingsMove(m, new Map([[m.wallet, local()]]));
    expect(sorted(out)).toEqual(
      [
        "key",
        "ts",
        "prevTs",
        "kind",
        "wallet",
        "name",
        "conditionId",
        "outcomeIndex",
        "outcome",
        "title",
        "slug",
        "eventSlug",
        "endDate",
        "sharesBefore",
        "sharesAfter",
        "costBefore",
        "costAfter",
        "price",
        "usd",
        "tradePrice",
        "bothSides",
        "reading",
      ].sort(),
    );
    expect(out.sharesBefore).toBe(1_000);
    expect(out.sharesAfter).toBe(5_000);
    expect(out.reading).toEqual({
      poolStatus: "pool",
      scoreBand: "high",
      winRate: 0.61,
      isMarketMaker: false,
    });
    expectNoLeak(out, ["sizeBefore", "sizeAfter"]);
  });

  it("本站读数按小写地址查;查不到就是 none", () => {
    const out = toHoldingsMove(
      moveView({ wallet: "0xAB00000000000000000000000000000000000001" }),
      new Map([["0xab00000000000000000000000000000000000001", local()]]),
    );
    expect(out.reading.poolStatus).toBe("pool");
    expect(toHoldingsMove(moveView(), new Map()).reading.poolStatus).toBe(
      "none",
    );
  });

  it("合计逐类逐字段;上一轮统计带变动流的计数,不带 startedAt / rows / 原始报错", () => {
    const tally = (n: number) => ({ moves: n, wallets: n, usd: n * 1_000 });
    const summary = toHoldingsMovesSummary({
      open: { ...tally(1), [LEAK]: 1 } as ReturnType<typeof tally>,
      add: tally(2),
      reduce: tally(3),
      exit: tally(4),
    });
    expect(sorted(summary)).toEqual(["add", "exit", "open", "reduce"]);
    expect(summary.exit).toEqual({ moves: 4, wallets: 4, usd: 4_000 });
    expectNoLeak(summary);

    const run: SnapshotRun = {
      startedAt: 1,
      finishedAt: 2,
      pool: 300,
      skippedMm: 4,
      ok: 290,
      failed: 6,
      truncated: 1,
      rows: 5000,
      firstError: "smartPositions 429 https://data-api…",
      compared: 280,
      moves: 40,
      held: 1,
      exitsUnconfirmed: 2,
      retracted: 0,
      inconsistent: 3,
    };
    expect(toHoldingsMovesRun(run)).toEqual({
      finishedAt: 2,
      pool: 300,
      skippedMm: 4,
      ok: 290,
      failed: 6,
      truncated: 1,
      compared: 280,
      moves: 40,
      held: 1,
      exitsUnconfirmed: 2,
      retracted: 0,
      inconsistent: 3,
    });
    expect(toHoldingsMovesRun(null)).toBeNull();
  });
});

// ---------------------------------------------------------------- 组合单雷达

function comboFill(): ComboFillView {
  return {
    key: "k1",
    txHash: "0xtx",
    wallet: "0xab00000000000000000000000000000000000001",
    name: "parlay-king",
    side: "BUY",
    size: 5_000,
    price: 0.2,
    usd: 1_000,
    ts: 1_790_000_000,
    title: "Lakers AND Over 220.5",
    comboId: `0x03${"a".repeat(60)}`,
    pick: "yes",
    legs: [
      {
        index: 0,
        positionId: "L0",
        conditionId: `0x${"1".repeat(64)}`,
        marketId: "m1",
        outcomeIndex: 0,
        outcome: "Lakers",
        question: "Lakers vs. Celtics",
        slug: "nba-lal-bos",
        eventSlug: "nba-lal-bos",
        eventTitle: "Lakers vs. Celtics",
        endDate: null,
        status: "RESOLVED_WIN",
        resolvedAt: 1_790_000_500,
        price: 1,
        [LEAK]: 1,
      } as ComboFillView["legs"] extends (infer L)[] | null ? L : never,
    ],
    legsResolved: 1,
    result: "open",
    legsProduct: 0.18,
    legsAt: 1_790_000_100,
    [LEAK]: 1,
  } as ComboFillView;
}

describe("组合单雷达投影", () => {
  it("成交:键集金样;size → shares;腿不带站内的 positionId / marketId", () => {
    const out = toComboRadarFill(
      comboFill(),
      new Map([["0xab00000000000000000000000000000000000001", local()]]),
    );
    expect(sorted(out)).toEqual(
      [
        "comboId",
        "key",
        "legs",
        "legsAt",
        "legsProduct",
        "legsResolved",
        "name",
        "pick",
        "price",
        "reading",
        "result",
        "shares",
        "side",
        "title",
        "ts",
        "txHash",
        "usd",
        "wallet",
      ].sort(),
    );
    expect(out.shares).toBe(5_000);
    expect(out.reading.scoreBand).toBe("high");
    expect(sorted(out.legs![0])).toEqual(
      [
        "conditionId",
        "endDate",
        "eventSlug",
        "eventTitle",
        "index",
        "outcome",
        "outcomeIndex",
        "price",
        "question",
        "resolvedAt",
        "slug",
        "status",
      ].sort(),
    );
    expectNoLeak(out, ["size", "positionId", "marketId"]);
  });

  it("腿还没查到:legs 为 null", () => {
    const f = { ...comboFill(), legs: null };
    expect(toComboRadarFill(f, new Map()).legs).toBeNull();
  });

  it("市场、概况、上一轮统计:逐字段,不带上游原始报错", () => {
    const m = {
      key: "c1",
      conditionId: null,
      question: "Over 220.5",
      eventTitle: "Lakers vs. Celtics",
      slug: "s",
      eventSlug: "e",
      endDate: null,
      combos: 3,
      wallets: 2,
      usd: 4_000,
      topOutcome: "Over",
      topOutcomeCombos: 2,
      topPrice: 0.55,
      topStatus: "OPEN",
      [LEAK]: 1,
    } as ComboMarketView;
    expectNoLeak(toComboRadarMarket(m));
    expect(toComboRadarMarket(m).combos).toBe(3);

    const day = toComboRadarSummary({
      fills: 2,
      wallets: 1,
      usd: 3_000,
      payout: 15_000,
      biggest: { usd: 2_000, size: 10_000, wallet: "0xw", ts: 5 },
    });
    expect(day.biggest).toEqual({
      usd: 2_000,
      shares: 10_000,
      wallet: "0xw",
      ts: 5,
    });
    expectNoLeak(day, ["size"]);

    expect(
      toComboRadarRun({
        startedAt: 1,
        finishedAt: 2,
        ok: true,
        error: "comboFeed 429",
        pages: 1,
        inserted: 2,
        gap: true,
        newestTs: 3,
        lastOkAt: 2,
        detailsOk: 1,
        detailsFailed: 0,
        refreshed: 0,
        purgedAt: null,
      }),
    ).toEqual({ finishedAt: 2, lastOkAt: 2, gap: true });
    expect(toComboRadarRun(null)).toBeNull();
  });

  it("结算战绩:键集金样;子样本逐字段;没有子样本为 null", () => {
    const record = {
      groups: [
        {
          key: "all",
          combos: 40,
          hits: 20,
          days: 35,
          hitRate: 0.5,
          lo: 0.34,
          hi: 0.66,
          avgPrice: 0.8,
          verdict: "above",
          product: {
            combos: 30,
            hits: 15,
            days: 28,
            hitRate: 0.5,
            lo: 0.32,
            hi: 0.68,
            avgPrice: 0.78,
            avgProduct: 0.25,
            verdict: "thin",
            [LEAK]: 1,
          },
          [LEAK]: 1,
        },
        {
          key: "legs2",
          combos: 0,
          hits: 0,
          days: 0,
          hitRate: null,
          lo: null,
          hi: null,
          avgPrice: null,
          verdict: "thin",
          product: null,
        },
      ],
      counts: {
        counted: 40,
        partial: 1,
        pending: 2,
        overdue: 3,
        unobservable: 4,
        noYesBuy: 5,
        noLegs: 6,
        [LEAK]: 1,
      },
      [LEAK]: 1,
    } as unknown as ComboRecord;
    const out = toComboRadarRecord(record);
    expect(sorted(out)).toEqual(["counts", "groups"]);
    expect(sorted(out.groups[0])).toEqual(
      [
        "avgPrice",
        "combos",
        "days",
        "hi",
        "hitRate",
        "hits",
        "key",
        "lo",
        "product",
        "verdict",
      ].sort(),
    );
    expect(sorted(out.groups[0].product!)).toEqual(
      [
        "avgPrice",
        "avgProduct",
        "combos",
        "days",
        "hi",
        "hitRate",
        "hits",
        "lo",
        "verdict",
      ].sort(),
    );
    expect(out.counts).toEqual({
      counted: 40,
      partial: 1,
      pending: 2,
      overdue: 3,
      unobservable: 4,
      noYesBuy: 5,
      noLegs: 6,
    });
    expect(out.groups[1].product).toBeNull();
    expectNoLeak(out);
  });
});

// ---------------------------------------------------------------- 大赢家

describe("toBigWinners", () => {
  const view = {
    period: "day",
    category: "overall",
    fetchedAt: 100,
    winners: [
      {
        rank: 1,
        kind: "market",
        wallet: "0xw1",
        name: "whale",
        pnlUsd: 120_000,
        costUsd: 80_000,
        payoutUsd: 200_000,
        resolvedAt: 90,
        conditionId: `0x${"2".repeat(64)}`,
        eventSlug: "ev",
        title: "Who wins?",
        local: local({ score: 50 }),
        backtrack: {
          status: "flagged",
          outcomeIndex: 0,
          first: { source: "alert", at: 10, price: 0.41, [LEAK]: 1 },
          leadSec: 80,
          counts: { alert: 2, consensus: 1, holdings: 0, [LEAK]: 1 },
          [LEAK]: 1,
        },
        [LEAK]: 1,
      },
      {
        rank: 2,
        kind: "combo",
        wallet: "0xw3",
        name: null,
        pnlUsd: 50_000,
        costUsd: 1_000,
        payoutUsd: 51_000,
        resolvedAt: 95,
        conditionId: null,
        eventSlug: null,
        title: "A / B",
        local: local({ status: "none", score: null }),
        backtrack: null,
      },
    ],
    droppedStale: 2,
    board: {
      size: 50,
      inPool: 12,
      newFaces: [
        {
          rank: 3,
          wallet: "0xw2",
          name: null,
          pnlUsd: 9_000,
          local: local({ status: "candidate", score: null }),
        },
      ],
    },
    holdingsArchiveFrom: "2026-11-03",
    leads: {
      logged: 7,
      matured: 3,
      passed: 1,
      since: 50,
      checkDays: 30,
      [LEAK]: 1,
    },
  } as unknown as WinnersView;

  it("键集金样;local → reading", () => {
    const out = toBigWinners(view);
    expect(sorted(out)).toEqual(
      [
        "board",
        "category",
        "droppedStale",
        "fetchedAt",
        "holdingsArchiveFrom",
        "leads",
        "period",
        "winners",
      ].sort(),
    );
    expect(sorted(out.winners[0])).toEqual(
      [
        "backtrack",
        "conditionId",
        "costUsd",
        "eventSlug",
        "kind",
        "name",
        "payoutUsd",
        "pnlUsd",
        "rank",
        "reading",
        "resolvedAt",
        "title",
        "wallet",
      ].sort(),
    );
    expect(out.winners[0].backtrack).toEqual({
      status: "flagged",
      outcomeIndex: 0,
      first: { source: "alert", at: 10, price: 0.41 },
      leadSec: 80,
      counts: { alert: 2, consensus: 1, holdings: 0 },
    });
    expect(out.winners[1].backtrack).toBeNull();
    expect(out.holdingsArchiveFrom).toBe("2026-11-03");
    expect(out.leads).toEqual({
      logged: 7,
      matured: 3,
      passed: 1,
      since: 50,
      checkDays: 30,
    });
    expect(out.winners[0].reading.scoreBand).toBe("low");
    expect(out.board!.newFaces[0].reading).toEqual({
      poolStatus: "candidate",
      scoreBand: null,
      winRate: 0.61,
      isMarketMaker: false,
    });
    expectNoLeak(out);
  });

  it("榜单拿不到:board 为 null;线索读不出来:leads 为 null", () => {
    expect(toBigWinners({ ...view, board: null }).board).toBeNull();
    expect(toBigWinners({ ...view, leads: null }).leads).toBeNull();
  });
});

// ---------------------------------------------------------------- 市场卡子段

describe("toMarketHolders", () => {
  const result = {
    conditionId: `0x${"3".repeat(64)}`,
    closed: false,
    fetchedAt: 100,
    limitPerSide: 20,
    topN: 10,
    openInterestUsd: 1_000_000,
    topShareOfOi: 0.4,
    bothSidesWallets: 1,
    burnAddressExcluded: false,
    sides: [
      {
        tokenId: "123",
        outcomeIndex: 0,
        outcome: "Yes",
        capped: true,
        listedCount: 20,
        listedValueUsd: 300_000,
        smartCount: 1,
        smartValueUsd: 50_000,
        holders: [
          {
            wallet: "0xh1",
            name: null,
            rank: 1,
            shares: 100_000,
            avgPrice: 0.5,
            valueUsd: 50_000,
            unrealizedPnlUsd: 0,
            bothSides: false,
            smart: { score: 88, winRate: 0.7, isMarketMaker: false },
            [LEAK]: 1,
          },
          {
            wallet: "0xh2",
            name: "anon",
            rank: 2,
            shares: 50_000,
            avgPrice: null,
            valueUsd: null,
            unrealizedPnlUsd: null,
            bothSides: true,
            smart: null,
          },
        ],
        [LEAK]: 1,
      },
    ],
    [LEAK]: 1,
  } as unknown as HoldersResult;

  it("tokenId → asset(与 /api/signals 同义);聪明钱打标换分档", () => {
    const out = toMarketHolders(result);
    expect(out.sides[0].asset).toBe("123");
    expect(out.sides[0].holders[0].smart).toEqual({
      scoreBand: "high",
      winRate: 0.7,
      isMarketMaker: false,
    });
    expect(out.sides[0].holders[1].smart).toBeNull();
    expect(sorted(out)).toEqual(
      [
        "bothSidesWallets",
        "burnAddressExcluded",
        "closed",
        "conditionId",
        "fetchedAt",
        "limitPerSide",
        "openInterestUsd",
        "sides",
        "topN",
        "topShareOfOi",
      ].sort(),
    );
    expectNoLeak(out, ["tokenId"]);
  });
});

describe("toMarketResolution", () => {
  const state = (over: Partial<ResolutionState> = {}): ResolutionState => ({
    conditionId: `0x${"4".repeat(64)}`,
    status: "proposed",
    phase: "proposed",
    verdict: { kind: "outcome", index: 1 },
    contested: false,
    extendedReview: false,
    expectedAt: 200,
    updatedAt: 100,
    resolvedAt: null,
    wasArbitrated: null,
    ...over,
  });

  it("结果名来自本地缓存;没缓存就是 null", () => {
    expect(toMarketResolution(state(), ["Yes", "No"]).verdict).toEqual({
      kind: "outcome",
      index: 1,
      outcome: "No",
    });
    expect(toMarketResolution(state(), null).verdict).toEqual({
      kind: "outcome",
      index: 1,
      outcome: null,
    });
  });

  it("五五开与还没提议", () => {
    expect(
      toMarketResolution(state({ verdict: { kind: "split" } }), null).verdict,
    ).toEqual({ kind: "split" });
    expect(
      toMarketResolution(state({ verdict: null, phase: "pending" }), null)
        .verdict,
    ).toBeNull();
  });

  it("键集金样:不重复回显 conditionId(在外层)", () => {
    expect(sorted(toMarketResolution(state(), null))).toEqual(
      [
        "contested",
        "expectedAt",
        "extendedReview",
        "phase",
        "resolvedAt",
        "status",
        "updatedAt",
        "verdict",
        "wasArbitrated",
      ].sort(),
    );
  });
});

describe("toMarketReplay", () => {
  const body = {
    conditionId: `0x${"5".repeat(64)}`,
    outcome: "Yes",
    binary: true,
    closed: false,
    resolutionPrice: null,
    fineAvailable: true,
    view: "7d",
    fineError: null,
    bucketSec: 60,
    startTs: 1,
    endTs: 2,
    series: [{ t: 1, p: 0.5, [LEAK]: 1 }],
    seriesTruncated: false,
    markers: [
      {
        ts: 1,
        type: "large",
        side: "BUY",
        price: 0.5,
        usd: 60_000,
        outcome: "Yes",
        mappedFromOtherSide: false,
        [LEAK]: 1,
      },
    ],
    earlierMarkers: 0,
    markersCapped: false,
    trades: [
      {
        ts: 1,
        side: "SELL",
        price: 0.4,
        usd: 2_000,
        outcome: "No",
        mappedFromOtherSide: true,
        [LEAK]: 1,
      },
    ],
    tradesTruncated: false,
    tradesError: null,
    tradeFloorUsd: 2_000,
    tradeTiersUsd: [2_000, 50_000],
    overlay: { tilt: [], holdings: [], oi: [] },
    [LEAK]: 1,
  } as unknown as MarketReplayBody;

  it("与站内同名同义,逐字段;站内再长字段也不外泄", () => {
    const out = toMarketReplay(body);
    const {
      [LEAK]: _omit,
      overlay: _internal,
      ...expected
    } = body as unknown as Record<string, unknown>;
    expect(sorted(out)).toEqual(Object.keys(expected).sort());
    // 叠层(第二轮 U10)是站内专用的,对外的形状不带它。
    expect("overlay" in out).toBe(false);
    expect(out.markers[0]).toEqual({
      ts: 1,
      type: "large",
      side: "BUY",
      price: 0.5,
      usd: 60_000,
      outcome: "Yes",
      mappedFromOtherSide: false,
    });
    expectNoLeak(out);
  });

  it("全程视图:trades 为 null", () => {
    expect(toMarketReplay({ ...body, trades: null }).trades).toBeNull();
  });
});

describe("toWalletPnl", () => {
  const view = {
    wallet: "0xw",
    fetchedAt: 100,
    firstTs: 1,
    asOf: 99,
    stale: false,
    pointCount: 2,
    skipped: 0,
    series: { t: [1, 99], economic: [0, 10], trade: [0, 8] },
    latest: {
      ts: 99,
      realizedMarket: 5,
      realizedCombo: 0,
      realizedLp: 0,
      unrealized: 3,
      positionPnl: 8,
      makerRebate: 1,
      takerRebate: 0,
      rewardIncome: 1,
      yieldIncome: 0,
      referralIncome: 0,
      walletIncome: 2,
      economicPnl: 10,
      tradePnl: 8,
      feesNet: 0.5,
      feesRefunded: 0,
      deposits: 100,
      withdrawals: 0,
      [LEAK]: 1,
    },
    drawdown: null,
    peak: { ts: 99, value: 10, below: 0 },
    reading: "trading_led",
    incentiveShare: 0.2,
    profile: {
      joinDate: 1,
      biggestWin: 5,
      views: 10,
      marketsTraded: 3,
      [LEAK]: 1,
    },
    [LEAK]: 1,
  } as unknown as WalletPnlResult;

  it("站内的盈亏读法改叫 pnlReading;reading 与三张榜同形", () => {
    const out = toWalletPnl(view, local({ status: "whitelist", score: 81 }));
    expect(out.pnlReading).toBe("trading_led");
    expect(out.reading).toEqual({
      poolStatus: "whitelist",
      scoreBand: "high",
      winRate: 0.61,
      isMarketMaker: false,
    });
    expect(toWalletPnl(view, undefined).reading.poolStatus).toBe("none");
    expectNoLeak(out);
  });

  it("顶层键集金样", () => {
    expect(sorted(toWalletPnl(view, null))).toEqual(
      [
        "asOf",
        "drawdown",
        "fetchedAt",
        "firstTs",
        "incentiveShare",
        "latest",
        "peak",
        "pnlReading",
        "pointCount",
        "profile",
        "reading",
        "series",
        "skipped",
        "stale",
        "wallet",
      ].sort(),
    );
  });
});

// ---------------------------------------------------------------- 未平仓量走势

describe("toOiHistory", () => {
  it("键集金样:读数、逐日增减、三档汇总,站内私货不外漏", () => {
    const trend = {
      fromDay: "2026-11-13",
      toDay: "2026-11-19",
      firstSnapDay: "2026-11-14",
      lastSnapDay: "2026-11-20",
      oiFirst: 100,
      oiLast: 300,
      change: 200,
      changePct: 2,
      measuredDays: 6,
      upDays: 5,
      downDays: 1,
      flatDays: 0,
      streak: 3,
      streakDir: "up",
      topDay: { day: "2026-11-18", change: 60, share: 0.3, [LEAK]: 1 },
      [LEAK]: 1,
    };
    const h = {
      conditionId: `0x${"a".repeat(64)}`,
      status: "ok",
      title: "Lakers vs Celtics",
      negRisk: false,
      outcome: "Lakers",
      latestSnapDay: "2026-11-20",
      stale: false,
      firstSnapDay: "2026-11-14",
      lastSnapDay: "2026-11-20",
      points: [{ day: "2026-11-14", value: 100, readAt: 1, [LEAK]: 1 }],
      days: [
        {
          day: "2026-11-14",
          oiStart: 100,
          oiEnd: 150,
          change: 50,
          changePct: 0.5,
          direction: "up",
          windowHours: 24,
          windowOff: false,
          volumeUsd: 80,
          ratio: 0.6,
          reading: "new_money",
          priceFirst: 0.4,
          priceLast: 0.45,
          [LEAK]: 1,
        },
      ],
      ranges: [{ range: 7, ...trend }],
      [LEAK]: 1,
    } as unknown as OiHistory;
    const out = toOiHistory(h);
    expect(sorted(out)).toEqual(
      [
        "conditionId",
        "days",
        "firstSnapDay",
        "lastSnapDay",
        "latestSnapDay",
        "negRisk",
        "outcome",
        "points",
        "ranges",
        "stale",
        "status",
        "title",
      ].sort(),
    );
    expect(out.points).toEqual([{ day: "2026-11-14", value: 100, readAt: 1 }]);
    expect(sorted(out.days[0])).toEqual(
      [
        "change",
        "changePct",
        "day",
        "direction",
        "oiEnd",
        "oiStart",
        "priceFirst",
        "priceLast",
        "ratio",
        "reading",
        "volumeUsd",
        "windowHours",
        "windowOff",
      ].sort(),
    );
    expect(sorted(out.ranges[0])).toEqual(
      [
        "change",
        "changePct",
        "downDays",
        "firstSnapDay",
        "flatDays",
        "fromDay",
        "lastSnapDay",
        "measuredDays",
        "oiFirst",
        "oiLast",
        "range",
        "streak",
        "streakDir",
        "toDay",
        "topDay",
        "upDays",
      ].sort(),
    );
    expect(out.ranges[0].topDay).toEqual({
      day: "2026-11-18",
      change: 60,
      share: 0.3,
    });
    expectNoLeak(out);
  });
});

describe("toEventCard", () => {
  const W = "0xab00000000000000000000000000000000000001";
  const CA = `0x${"a".repeat(64)}`;
  const CB = `0x${"b".repeat(64)}`;
  const outcome = (netUsd: number) => ({
    outcome: "Yes",
    outcomeIndex: 0,
    fills: 1,
    buyUsd: Math.max(netUsd, 0),
    sellUsd: Math.max(-netUsd, 0),
    netUsd,
    [LEAK]: 1,
  });
  const market = (conditionId: string, closed: boolean) => ({
    conditionId,
    question: `${conditionId.slice(2, 3)}?`,
    label: conditionId.slice(2, 3),
    slug: null,
    active: !closed,
    closed,
    outcomes: ["Yes", "No"],
    prices: [0.4, 0.6],
    bestBid: 0.39,
    bestAsk: 0.41,
    lastTradePrice: 0.4,
    dayChange: 0.01,
    volume24hUsd: 5,
    volumeUsd: 6,
    liquidityUsd: 7,
    endDate: null,
    [LEAK]: 1,
  });
  const view = (): EventView =>
    ({
      slug: "who-wins",
      event: {
        id: "7",
        slug: "who-wins",
        title: "Who wins?",
        negRisk: true,
        active: true,
        closed: false,
        endDate: null,
        volume24hUsd: 1,
        volumeUsd: 2,
        liquidityUsd: 3,
        openInterestUsd: 4,
        category: "Politics",
        subcategory: null,
        markets: [market(CA, false), market(CB, true)],
        placeholders: 1,
        overflow: 0,
        [LEAK]: 1,
      },
      priceSum: {
        applicable: true,
        markets: 2,
        mid: 0.98,
        ask: 1.01,
        bid: 0.95,
        missingQuotes: 0,
        [LEAK]: 1,
      },
      flow: {
        fills: 3,
        buyUsd: 30,
        sellUsd: 10,
        walletCount: 1,
        byMarket: new Map([
          [CA, { fills: 3, buyUsd: 30, sellUsd: 10, outcomes: [outcome(20)] }],
        ]),
        wallets: [
          {
            wallet: W,
            fills: 3,
            markets: 2,
            buyUsd: 30,
            sellUsd: 10,
            netUsd: 20,
            lastTs: 100,
            legs: [
              { ...outcome(15), conditionId: CA, lastTs: 100 },
              { ...outcome(10), conditionId: CB, lastTs: 90 },
              { ...outcome(-5), conditionId: CA, lastTs: 80 },
            ],
            [LEAK]: 1,
          },
        ],
        hours: 24,
        minUsd: 10_000,
        coveredFrom: 50,
        truncated: false,
      },
      flowError: null,
      holdings: {
        snapshotAt: 90,
        stale: false,
        walletCount: 1,
        valueUsd: 100,
        byMarket: new Map([
          [
            CA,
            {
              sides: [
                {
                  outcomeIndex: 0,
                  outcome: "Yes",
                  walletCount: 1,
                  valueUsd: 100,
                  avgPrice: 0.3,
                  curPrice: 0.4,
                  unrealizedUsd: 25,
                  wallets: [
                    { wallet: W, name: "alpha", valueUsd: 100, avgPrice: 0.3 },
                  ],
                  [LEAK]: 1,
                },
              ],
              hedgedWallets: 0,
            },
          ],
        ]),
      },
      oi: {
        latestSnapDay: "2026-11-05",
        byMarket: new Map([
          [
            CA,
            {
              snapDay: "2026-11-05",
              valueUsd: 1000,
              readAt: 1,
              changeUsd: 10,
              [LEAK]: 1,
            },
          ],
        ]),
      },
      alerts: {
        days: 30,
        total: 1,
        byType: { large: 1 },
        byMarket: new Map([[CA, 1]]),
        recent: [
          {
            id: 1,
            type: "large",
            createdAt: 1,
            conditionId: CA,
            title: "A",
            outcome: "Yes",
            side: "BUY",
            usd: 20_000,
            price: 0.4,
            wallet: W,
            walletCount: null,
            [LEAK]: 1,
          },
        ],
      },
      locals: new Map([[W, local({ status: "whitelist" })]]),
    }) as unknown as EventView;

  it("键集金样;每个子市场把五块拼在一起;站内的 byMarket / locals 不外露", () => {
    const out = toEventCard(view(), { flowWallets: 20, walletLegs: 2 });
    expect(sorted(out)).toEqual(
      [
        "alerts",
        "event",
        "flow",
        "flowError",
        "holdings",
        "markets",
        "openInterest",
        "priceSum",
        "slug",
      ].sort(),
    );
    expect(sorted(out.event)).toEqual(
      [
        "category",
        "closed",
        "endDate",
        "id",
        "liquidityUsd",
        "marketCount",
        "negRisk",
        "openInterestUsd",
        "openMarketCount",
        "overflowCount",
        "placeholderCount",
        "subcategory",
        "title",
        "volume24hUsd",
        "volumeUsd",
      ].sort(),
    );
    expect(out.event).toMatchObject({
      marketCount: 2,
      openMarketCount: 1,
      placeholderCount: 1,
      overflowCount: 0,
    });
    expect(sorted(out.markets[0])).toEqual(
      [
        "alerts30d",
        "bestAsk",
        "bestBid",
        "closed",
        "conditionId",
        "dayChange",
        "endDate",
        "flow",
        "holdings",
        "label",
        "lastTradePrice",
        "liquidityUsd",
        "openInterest",
        "outcomes",
        "prices",
        "question",
        "slug",
        "volume24hUsd",
        "volumeUsd",
      ].sort(),
    );
    expect(out.markets[0].flow?.outcomes[0]).toEqual({
      outcome: "Yes",
      outcomeIndex: 0,
      fills: 1,
      buyUsd: 20,
      sellUsd: 0,
      netUsd: 20,
    });
    expect(out.markets[0].holdings?.sides[0].wallets[0].reading).toMatchObject({
      poolStatus: "whitelist",
    });
    expect(out.markets[0].openInterest).toEqual({
      snapDay: "2026-11-05",
      valueUsd: 1000,
      readAt: 1,
      changeUsd: 10,
    });
    expect(out.markets[0].alerts30d).toBe(1);
    // 窗口取到了、这个市场没有大额成交:flow 是 0,不是 null。
    expect(out.markets[1]).toMatchObject({
      flow: { fills: 0, buyUsd: 0, sellUsd: 0, outcomes: [] },
      holdings: null,
      openInterest: null,
      alerts30d: 0,
    });
    expect(sorted(out.flow!.wallets[0])).toEqual(
      [
        "buyUsd",
        "fills",
        "lastTs",
        "legCount",
        "legs",
        "markets",
        "netUsd",
        "reading",
        "sellUsd",
        "wallet",
      ].sort(),
    );
    expectNoLeak(out, ["byMarket", "locals", "active"]);
  });

  it("钱包截到 flowWallets 个、腿截到 walletLegs 条,legCount 仍是全部", () => {
    const out = toEventCard(view(), { flowWallets: 1, walletLegs: 2 });
    const w = out.flow!.wallets[0];
    expect(w.legCount).toBe(3);
    expect(w.legs.map((l) => [l.conditionId, l.netUsd])).toEqual([
      [CA, 15],
      [CB, 10],
    ]);
    expect(w.reading.poolStatus).toBe("whitelist");
    expect(
      toEventCard(view(), { flowWallets: 0, walletLegs: 2 }).flow!.wallets,
    ).toEqual([]);
  });

  it("窗口没取到:flow 为 null,每个子市场的 flow 也是 null", () => {
    const v = view();
    v.flow = null;
    v.flowError = "large-fill window unavailable — retry shortly";
    const out = toEventCard(v, { flowWallets: 20, walletLegs: 6 });
    expect(out.flow).toBeNull();
    expect(out.flowError).toBe(v.flowError);
    expect(out.markets.every((m) => m.flow === null)).toBe(true);
  });
});

describe("toStreamItem", () => {
  const feedItem = (over: Partial<FeedItem> = {}): FeedItem => ({
    key: "trade:abc",
    kind: "trade",
    ts: 1_794_463_211,
    usd: 41_250,
    wallet: "0xab00000000000000000000000000000000000001",
    name: "whale",
    status: "pool",
    title: "Will it rain?",
    outcome: "Yes",
    conditionId: "0x" + "1".repeat(64),
    eventSlug: "rain",
    side: "BUY",
    price: 0.55,
    smart: true,
    move: null,
    wallets: null,
    cohort: false,
    tierUsd: null,
    ...over,
  });

  it("键集金样:站内的 status 换成 reading,多了 seenAt 和 category", () => {
    const out = toStreamItem({ ...feedItem(), [LEAK]: 1 } as FeedItem, {
      seenAt: 1_794_463_215,
      category: "Weather",
      local: local(),
    });
    expect(sorted(out)).toEqual(
      [
        "key",
        "kind",
        "ts",
        "seenAt",
        "usd",
        "wallet",
        "name",
        "reading",
        "title",
        "outcome",
        "conditionId",
        "eventSlug",
        "category",
        "side",
        "price",
        "smart",
        "move",
        "wallets",
        "cohort",
        "tierUsd",
      ].sort(),
    );
    expect(out).toMatchObject({ seenAt: 1_794_463_215, category: "Weather" });
    expect(out.reading).toEqual({
      poolStatus: "pool",
      scoreBand: "high",
      winRate: 0.61,
      isMarketMaker: false,
    });
    expectNoLeak(out, ["status"]);
  });

  it("没有钱包(共识)reading 是 null;有钱包但本站没读数是 none", () => {
    const consensus = toStreamItem(
      feedItem({ kind: "consensus", wallet: null, status: null, wallets: 3 }),
      { seenAt: 1, category: null, local: null },
    );
    expect(consensus.reading).toBeNull();
    expect(
      toStreamItem(feedItem(), { seenAt: 1, category: null, local: undefined })
        .reading?.poolStatus,
    ).toBe("none");
  });
});

describe("合单状态查询投影(§25)", () => {
  const row = (over: Partial<OrderStateRow> = {}): OrderStateRow => ({
    id: 3,
    root_id: 1,
    role: "exit",
    flip_of: null,
    wallet: "0xab00000000000000000000000000000000000001",
    asset: "61",
    condition_id: "0x" + "1".repeat(64),
    outcome: "Yes",
    outcome_index: 0,
    title: "Will it rain?",
    slug: "rain-dec",
    event_slug: "rain",
    first_ts: 1_802_700_900,
    last_ts: 1_802_700_900,
    fills: 1,
    usd: 90_000,
    shares: 150_000,
    vwap: 0.6,
    small_only: 0,
    state: "closed",
    closed_at: 1_802_701_200,
    fired_at: 1_802_700_906,
    mode: "shadow",
    rule_version: 1,
    chain_side: "BUY",
    chain_orders: 2,
    chain_fills: 3,
    chain_usd: 140_000,
    chain_shares: 280_000,
    chain_vwap: 0.5,
    chain_exit_usd: 90_000,
    chain_exit_shares: 150_000,
    chain_first_ts: 1_802_700_000,
    chain_last_ts: 1_802_700_400,
    ...over,
  });

  it("一张合单:键集金样;market、chain、order 和合单事件同形;方向是链的方向", () => {
    const out = toOrderView({ ...row(), [LEAK]: 1 } as OrderStateRow);
    expect(sorted(out)).toEqual(
      [
        "id",
        "rootId",
        "role",
        "firedAt",
        "closedAt",
        "mode",
        "ruleVersion",
        "wallet",
        "side",
        "market",
        "chain",
        "order",
        "flipOf",
      ].sort(),
    );
    expect(out).toEqual({
      id: 3,
      rootId: 1,
      role: "exit",
      firedAt: 1_802_700_906,
      closedAt: 1_802_701_200,
      mode: "shadow",
      ruleVersion: 1,
      wallet: "0xab00000000000000000000000000000000000001",
      side: "BUY",
      market: {
        conditionId: "0x" + "1".repeat(64),
        title: "Will it rain?",
        slug: "rain-dec",
        eventSlug: "rain",
        outcome: "Yes",
        outcomeIndex: 0,
        asset: "61",
      },
      chain: {
        usd: 140_000,
        shares: 280_000,
        vwap: 0.5,
        orders: 2,
        fills: 3,
        exitUsd: 90_000,
        exitShares: 150_000,
        firstTs: 1_802_700_000,
        lastTs: 1_802_700_400,
      },
      order: {
        usd: 90_000,
        shares: 150_000,
        vwap: 0.6,
        fills: 1,
        firstTs: 1_802_700_900,
        lastTs: 1_802_700_900,
        role: "exit",
        state: "closed",
        smallOnly: false,
      },
      flipOf: null,
    });
    expectNoLeak(out, ["chain_side", "small_only", "anchored", "rev", "smart"]);
    expect(toOrderView(row({ small_only: 1 })).order.smallOnly).toBe(true);
  });

  it("一笔成交:键集金样;size → shares,taker、counted 换成布尔", () => {
    const fill: OrderFillRow = {
      ts: 1_802_700_000,
      usd: 50_000,
      size: 100_000,
      price: 0.5,
      tx: "0xfa4e" + "0".repeat(60),
      taker: 1,
      counted: 1,
      source: "feed",
    };
    const out = toOrderFill({ ...fill, [LEAK]: 1 } as OrderFillRow);
    expect(out).toEqual({
      ts: 1_802_700_000,
      usd: 50_000,
      shares: 100_000,
      price: 0.5,
      tx: "0xfa4e" + "0".repeat(60),
      taker: true,
      counted: true,
      source: "feed",
    });
    expectNoLeak(out, ["size", "dedup_key", "caught_at", "anchored"]);
    expect(
      toOrderFill({ ...fill, taker: 0, counted: 0, source: "reread" }),
    ).toMatchObject({ taker: false, counted: false, source: "reread" });
  });

  it("一次盘口读数:键集金样;对应的事件写种类和序号,stale 换成布尔", () => {
    const quote: OrderQuoteRow = {
      kind: "post",
      status: "ok",
      at: 1_802_700_007,
      last_fill_ts: 1_802_700_000,
      vwap: 0.5,
      best_ask: 0.56,
      best_bid: 0.54,
      ask_100: 0.565,
      retention: 0.7857,
      stale: 1,
      event_kind: "open",
      event_seq: 0,
    };
    const out = toOrderQuote({ ...quote, [LEAK]: 1 } as OrderQuoteRow);
    expect(out).toEqual({
      event: "open",
      seq: 0,
      kind: "post",
      status: "ok",
      at: 1_802_700_007,
      lastFillTs: 1_802_700_000,
      vwap: 0.5,
      bestAsk: 0.56,
      bestBid: 0.54,
      ask100: 0.565,
      retention: 0.7857,
      stale: true,
    });
    expectNoLeak(out, ["event_id", "root_id", "order_id", "event_kind"]);
  });
});
