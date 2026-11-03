import { describe, expect, it } from "vitest";
import { openDb } from "./db";
import type { PendingPublishedSignal } from "./recordFeed";
import type { ResolutionState } from "./resolutions";
import {
  composeSettlementRadar,
  groupPendingByMarket,
  pickMarketsToCheck,
  RADAR_MAX_MARKETS,
  readCachedMarketBits,
  type CachedMarketBits,
} from "./settlementRadar";

const NOW = 1_793_700_000; // 2026-11-03 ~10:40Z
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

const sig = (
  over: Partial<PendingPublishedSignal> & { conditionId: string },
): PendingPublishedSignal => ({
  id: 1,
  strategy: "巨鲸",
  title: `T-${over.conditionId.slice(-2)}`,
  outcome: "Yes",
  outcomeIndex: 0,
  emittedAt: NOW - 3600,
  ...over,
});

const state = (
  conditionId: string,
  over: Partial<ResolutionState> = {},
): ResolutionState => ({
  conditionId,
  status: "proposed",
  phase: "proposed",
  verdict: { kind: "outcome", index: 1 },
  contested: false,
  extendedReview: false,
  expectedAt: NOW + 7200,
  updatedAt: NOW - 600,
  resolvedAt: null,
  wasArbitrated: null,
  ...over,
});

const bitsOf = (
  entries: [string, Partial<CachedMarketBits>][],
): Map<string, CachedMarketBits> =>
  new Map(
    entries.map(([k, b]) => [
      k,
      {
        outcomes: ["Yes", "No"],
        endDate: null,
        closed: false,
        umaActive: false,
        ...b,
      },
    ]),
  );

describe("readCachedMarketBits", () => {
  it("只读 market_meta 缓存:结果名、结束时间、是否已关、gamma 有无 UMA 动静;坏行与缺行跳过", () => {
    const db = openDb(":memory:");
    const ins = db.prepare(
      "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
    );
    ins.run(
      cid(1),
      JSON.stringify({
        outcomes: ["Over", "Under"],
        endDate: "2026-11-03T07:45:00Z",
        closed: false,
        umaDisputed: false,
      }),
      1,
    );
    ins.run(
      cid(2),
      JSON.stringify({ outcomes: ["Yes"], closed: true, umaDisputed: null }),
      1,
    );
    ins.run(cid(3), "{not json", 1);
    const bits = readCachedMarketBits(db, [cid(1), cid(2), cid(3), cid(4)]);
    expect(bits.get(cid(1))).toEqual({
      outcomes: ["Over", "Under"],
      endDate: "2026-11-03T07:45:00Z",
      closed: false,
      umaActive: true,
    });
    expect(bits.get(cid(2))).toEqual({
      outcomes: null,
      endDate: null,
      closed: true,
      umaActive: false,
    });
    expect(bits.has(cid(3))).toBe(false);
    expect(bits.has(cid(4))).toBe(false);
    db.close();
  });
});

describe("groupPendingByMarket", () => {
  it("按市场归并(id 大小写不敏感),按最早发出排序", () => {
    const a = cid(10);
    const b = cid(11);
    const markets = groupPendingByMarket([
      sig({ id: 1, conditionId: b, emittedAt: NOW - 100 }),
      sig({
        id: 2,
        conditionId: a.toUpperCase().replace("0X", "0x"),
        emittedAt: NOW - 50,
        title: "",
      }),
      sig({
        id: 3,
        conditionId: a,
        emittedAt: NOW - 500,
        strategy: "超级巨鲸",
      }),
    ]);
    expect(markets.map((m) => [m.conditionId, m.firstEmittedAt])).toEqual([
      [a, NOW - 500],
      [b, NOW - 100],
    ]);
    expect(markets[0].signals.map((s) => s.id)).toEqual([2, 3]);
    expect(markets[0].title).toBe(`T-${a.slice(-2)}`);
  });
});

describe("pickMarketsToCheck", () => {
  it("没超上限时全查,原顺序", () => {
    const markets = groupPendingByMarket([
      sig({ conditionId: cid(1), emittedAt: NOW - 30 }),
      sig({ conditionId: cid(2), emittedAt: NOW - 20 }),
    ]);
    expect(
      pickMarketsToCheck(markets, new Map(), NOW).map((m) => m.conditionId),
    ).toEqual([cid(1), cid(2)]);
  });

  it("超上限时先查已过结束时间、已关、或 gamma 已有 UMA 动静的", () => {
    const markets = groupPendingByMarket(
      [1, 2, 3, 4, 5].map((n) =>
        sig({ conditionId: cid(n), emittedAt: NOW - 1000 + n }),
      ),
    );
    const bits = bitsOf([
      [cid(2), { endDate: "2027-01-01T00:00:00Z" }], // 远期、无动静:不优先
      [cid(3), { endDate: "2026-11-01T00:00:00Z" }], // 已过结束时间
      [cid(4), { umaActive: true }],
      [cid(5), { closed: true }],
    ]);
    expect(
      pickMarketsToCheck(markets, bits, NOW, 3).map((m) => m.conditionId),
    ).toEqual([cid(3), cid(4), cid(5)]);
    expect(RADAR_MAX_MARKETS).toBeGreaterThan(0);
  });
});

describe("composeSettlementRadar", () => {
  it("挑战期进「即将结算」按预计时间排;被质疑与投票进「争议中」,投票在前;其余只计数", () => {
    const ids = [1, 2, 3, 4, 5, 6, 7, 8].map(cid);
    const markets = groupPendingByMarket(
      ids.map((c, i) => sig({ conditionId: c, emittedAt: NOW - 100 + i })),
    );
    const states = new Map<string, ResolutionState | null>([
      [ids[0], state(ids[0], { expectedAt: NOW + 7200 })],
      [ids[1], state(ids[1], { expectedAt: NOW + 600 })],
      [
        ids[2],
        state(ids[2], {
          phase: "challenged",
          status: "challenged",
          contested: true,
          updatedAt: NOW - 86_400 * 200,
          expectedAt: null,
        }),
      ],
      [
        ids[3],
        state(ids[3], {
          phase: "disputed",
          status: "disputed",
          contested: true,
          updatedAt: NOW - 86_400 * 300,
          expectedAt: null,
        }),
      ],
      [
        ids[4],
        state(ids[4], { phase: "pending", status: "posed", verdict: null }),
      ],
      [ids[5], state(ids[5], { phase: "resolved", status: "resolved" })],
      [ids[6], null],
    ]);
    const radar = composeSettlementRadar({
      pendingMarkets: 9,
      checked: markets,
      batch: { states, failed: [ids[7]] },
      bits: new Map(),
      nowSec: NOW,
    });
    expect(radar.upcoming.map((r) => r.conditionId)).toEqual([ids[1], ids[0]]);
    expect(radar.contested.map((r) => [r.conditionId, r.phase])).toEqual([
      [ids[3], "disputed"],
      [ids[2], "challenged"],
    ]);
    expect(radar.counts).toEqual({
      pending: 1,
      proposed: 2,
      challenged: 1,
      disputed: 1,
      resolved: 1,
      unknown: 0,
      missing: 1,
      failed: 1,
    });
    expect(radar).toMatchObject({
      updatedAt: NOW,
      pendingMarkets: 9,
      checkedMarkets: 8,
    });
  });

  it("提议的结果名与同向/反向:有缓存用缓存的结果名;没有就借信号自己的结果名", () => {
    const withBits = cid(21);
    const noBits = cid(22);
    const mixed = cid(23);
    const markets = groupPendingByMarket([
      sig({
        conditionId: withBits,
        outcome: "Under",
        outcomeIndex: null,
        strategy: "巨鲸",
      }),
      sig({
        conditionId: withBits,
        outcome: "Under",
        outcomeIndex: null,
        strategy: "超级巨鲸",
      }),
      sig({ conditionId: noBits, outcome: "No", outcomeIndex: 1 }),
      sig({ conditionId: mixed, outcome: "Yes", outcomeIndex: 0 }),
      sig({
        conditionId: mixed,
        outcome: "No",
        outcomeIndex: 1,
        strategy: "独狼",
      }),
    ]);
    const radar = composeSettlementRadar({
      pendingMarkets: 3,
      checked: markets,
      batch: {
        states: new Map([
          [withBits, state(withBits)],
          [noBits, state(noBits, { verdict: { kind: "outcome", index: 0 } })],
          [mixed, state(mixed)],
        ]),
        failed: [],
      },
      bits: bitsOf([[withBits, { outcomes: ["Over", "Under"] }]]),
      nowSec: NOW,
    });
    const by = new Map(radar.upcoming.map((r) => [r.conditionId, r]));
    expect(by.get(withBits)).toMatchObject({
      verdictIndex: 1,
      verdictLabel: "Under",
      alignment: "with",
      signals: [{ outcome: "Under", strategies: ["巨鲸", "超级巨鲸"] }],
    });
    // 同序的对外档位码:本路由进了对外契约,认档用 code 不用名字(§8.3)。
    expect(by.get(withBits)!.signals[0].codes).toEqual([
      "whale_follow",
      "mega_whale",
    ]);
    // 无缓存:提议落在第一个结果,本站信号押的是第二个 —— 名字借不到,下标仍可比。
    expect(by.get(noBits)).toMatchObject({
      verdictIndex: 0,
      verdictLabel: null,
      alignment: "against",
    });
    expect(by.get(mixed)).toMatchObject({
      verdictLabel: "No",
      alignment: "mixed",
    });
  });

  it("五五开与读不出的提议", () => {
    const split = cid(31);
    const unread = cid(32);
    const markets = groupPendingByMarket([
      sig({ conditionId: split }),
      sig({ conditionId: unread }),
    ]);
    const radar = composeSettlementRadar({
      pendingMarkets: 2,
      checked: markets,
      batch: {
        states: new Map([
          [split, state(split, { verdict: { kind: "split" } })],
          [unread, state(unread, { verdict: null, expectedAt: null })],
        ]),
        failed: [],
      },
      bits: new Map(),
      nowSec: NOW,
    });
    expect(radar.upcoming.map((r) => r.conditionId)).toEqual([split, unread]);
    expect(radar.upcoming[0]).toMatchObject({
      verdictSplit: true,
      verdictIndex: null,
      alignment: "split",
    });
    expect(radar.upcoming[1]).toMatchObject({
      verdictSplit: false,
      verdictIndex: null,
      verdictLabel: null,
      alignment: null,
    });
  });
});
