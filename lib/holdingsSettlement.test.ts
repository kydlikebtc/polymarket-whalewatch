import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { openDb, type DB } from "./db";
import {
  SETTLE_MAX_PER_ROUND,
  SETTLE_QUIET_RECHECK_MIN,
  SETTLE_TICK_MIN,
  SETTLE_TOP_MARKETS,
} from "./holdingsRules";
import {
  isSettlementChange,
  isSettling,
  loadSettlementStates,
  marketDue,
  nextCheckAt,
  planSettlementRound,
  readSettlementRun,
  runSettlementWatch,
  settlementView,
  toStoredSettlement,
  trackedMarkets,
  verdictCode,
  verdictFromCode,
  type StoredSettlement,
  type TrackedMarket,
} from "./holdingsSettlement";
import { __resetResolutionCache, type ResolutionState } from "./resolutions";
import type { CachedMarketBits } from "./settlementRadar";
import type { HoldingMarket } from "./smartPositions";

const NOW = 1_800_000_000;
const TICK = SETTLE_TICK_MIN * 60;
const QUIET = SETTLE_QUIET_RECHECK_MIN * 60;
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const iso = (sec: number) => new Date(sec * 1000).toISOString();

const tracked = (n: number, over: Partial<TrackedMarket> = {}): TrackedMarket => ({
  conditionId: cid(n),
  title: `Market ${n}`,
  endDate: iso(NOW + 30 * 86_400),
  rank: n,
  ...over,
});

const stored = (
  n: number,
  over: Partial<StoredSettlement> = {},
): StoredSettlement => ({
  conditionId: cid(n),
  phase: "pending",
  status: "posed",
  verdict: null,
  contested: false,
  extendedReview: false,
  expectedAt: null,
  updatedAt: null,
  resolvedAt: null,
  wasArbitrated: null,
  phaseSince: NOW - 7200,
  checkedAt: NOW - 3600,
  nextCheckAt: NOW,
  ...over,
});

const state = (n: number, over: Partial<ResolutionState> = {}): ResolutionState => ({
  conditionId: cid(n),
  status: "posed",
  phase: "pending",
  verdict: null,
  contested: false,
  extendedReview: false,
  expectedAt: null,
  updatedAt: null,
  resolvedAt: null,
  wasArbitrated: null,
  ...over,
});

describe("trackedMarkets / marketDue", () => {
  it("取持仓榜的前 N 个,保持名次,condition id 转小写", () => {
    const markets = [1, 2, 3].map(
      (n) =>
        ({
          conditionId: cid(n).toUpperCase().replace("0X", "0x"),
          title: `M${n}`,
          endDate: null,
        }) as HoldingMarket,
    );
    const out = trackedMarkets(markets, 2);
    expect(out.map((m) => [m.conditionId, m.rank])).toEqual([
      [cid(1), 0],
      [cid(2), 1],
    ]);
    expect(trackedMarkets(markets).length).toBe(3);
  });

  it("已关、已有 UMA 动静、已过结束时间算到点;缓存的结束时间优先于持仓行带的", () => {
    const bits = (b: Partial<CachedMarketBits>): CachedMarketBits => ({
      outcomes: null,
      endDate: null,
      closed: false,
      umaActive: false,
      ...b,
    });
    const future = tracked(1);
    const past = tracked(2, { endDate: iso(NOW - 60) });
    expect(marketDue(future, undefined, NOW)).toBe(false);
    expect(marketDue(past, undefined, NOW)).toBe(true);
    expect(marketDue(future, bits({ closed: true }), NOW)).toBe(true);
    expect(marketDue(future, bits({ umaActive: true }), NOW)).toBe(true);
    expect(marketDue(future, bits({ endDate: iso(NOW - 1) }), NOW)).toBe(true);
    expect(marketDue(past, bits({ endDate: iso(NOW + 60) }), NOW)).toBe(false);
    expect(marketDue(tracked(3, { endDate: null }), undefined, NOW)).toBe(false);
  });
});

describe("planSettlementRound", () => {
  it("先查挑战期 / 争议中,再查没查过的,再查已过结束时间的,最后是其余到点的;同档按名次", () => {
    const list = [1, 2, 3, 4, 5, 6, 7].map((n) => tracked(n));
    list[4].endDate = iso(NOW - 60); // 5:已过结束时间
    const s = new Map<string, StoredSettlement>([
      [cid(1), stored(1)], // 到点的普通市场
      [cid(2), stored(2, { phase: "challenged", status: "challenged" })],
      [cid(4), stored(4, { phase: "proposed", status: "proposed" })],
      [cid(5), stored(5)],
      [cid(6), stored(6, { nextCheckAt: NOW + QUIET })], // 还没到点
      [cid(7), stored(7, { phase: "resolved", nextCheckAt: null })], // 不再查
    ]);
    const plan = planSettlementRound(list, s, new Map(), NOW);
    expect(plan.due.map((m) => m.rank)).toEqual([2, 4, 3, 5, 1]);
    expect(plan.check).toEqual(plan.due);
  });

  it("每轮最多查 max 个,其余留在 due 里", () => {
    const list = Array.from({ length: 45 }, (_, i) => tracked(i + 1));
    const plan = planSettlementRound(list, new Map(), new Map(), NOW);
    expect(plan.due.length).toBe(45);
    expect(plan.check.length).toBe(SETTLE_MAX_PER_ROUND);
    expect(plan.check[0].rank).toBe(1);
  });

  it("下次查询在一分钟以内的也算到点(时钟抖动)", () => {
    const s = new Map([[cid(1), stored(1, { nextCheckAt: NOW + 30 })]]);
    expect(planSettlementRound([tracked(1)], s, new Map(), NOW).due).toHaveLength(1);
    s.set(cid(1), stored(1, { nextCheckAt: NOW + 120 }));
    expect(planSettlementRound([tracked(1)], s, new Map(), NOW).due).toHaveLength(0);
  });
});

describe("nextCheckAt / 变化判定", () => {
  it("挑战期、争议中、没见过的状态和到点的待提议每轮查;其余隔一小时;已结算不再查", () => {
    expect(nextCheckAt("proposed", false, NOW)).toBe(NOW + TICK);
    expect(nextCheckAt("challenged", false, NOW)).toBe(NOW + TICK);
    expect(nextCheckAt("disputed", false, NOW)).toBe(NOW + TICK);
    expect(nextCheckAt("unknown", false, NOW)).toBe(NOW + TICK);
    expect(nextCheckAt("pending", true, NOW)).toBe(NOW + TICK);
    expect(nextCheckAt("pending", false, NOW)).toBe(NOW + QUIET);
    expect(nextCheckAt("missing", false, NOW)).toBe(NOW + QUIET);
    expect(nextCheckAt("resolved", true, NOW)).toBeNull();
  });

  it("提议的存法来回一致", () => {
    for (const v of [
      null,
      { kind: "split" as const },
      { kind: "outcome" as const, index: 0 as const },
      { kind: "outcome" as const, index: 1 as const },
    ]) {
      expect(verdictFromCode(verdictCode(v))).toEqual(v);
    }
    expect(verdictFromCode("2")).toBeNull();
  });

  it("第一次看到:只有已在结算流程里的才记;之后阶段、提议、是否被质疑过任一变了就记", () => {
    const pending = { phase: "pending" as const, verdict: null, contested: false };
    expect(isSettlementChange(undefined, pending)).toBe(false);
    expect(isSettlementChange(undefined, { ...pending, phase: "missing" })).toBe(
      false,
    );
    const proposed = {
      phase: "proposed" as const,
      verdict: { kind: "outcome" as const, index: 0 as const },
      contested: false,
    };
    expect(isSettlementChange(undefined, proposed)).toBe(true);
    expect(isSettlementChange(proposed, { ...proposed })).toBe(false);
    expect(isSettlementChange(pending, proposed)).toBe(true);
    // 挑战期里被质疑、又被重新提议成另一边,两次之间没赶上看到 challenged
    expect(
      isSettlementChange(proposed, {
        ...proposed,
        verdict: { kind: "outcome", index: 1 },
        contested: true,
      }),
    ).toBe(true);
    expect(isSettlementChange(proposed, { ...proposed, contested: true })).toBe(
      true,
    );
  });

  it("状态没变就沿用上一次的 phaseSince;变了从这一轮算起;上游没有记录存成 missing", () => {
    const prev = stored(1, { phase: "proposed", status: "proposed", phaseSince: NOW - 900 });
    const same = toStoredSettlement(
      cid(1),
      state(1, { phase: "proposed", status: "proposed", expectedAt: NOW + 60 }),
      prev,
      NOW,
      false,
    );
    expect(same).toMatchObject({
      phaseSince: NOW - 900,
      checkedAt: NOW,
      expectedAt: NOW + 60,
      nextCheckAt: NOW + TICK,
    });
    const moved = toStoredSettlement(
      cid(1),
      state(1, { phase: "challenged", status: "challenged", contested: true }),
      prev,
      NOW,
      false,
    );
    expect(moved.phaseSince).toBe(NOW);
    // 新版市场(W4):挑战期截止只在挑战期里存,别的阶段是 null。
    const umaRound = {
      state: "proposed",
      cycle: 1,
      requestedAt: NOW - 600,
      proposalCount: 1,
      disputeCount: 0,
      proposed: { kind: "outcome" as const, index: 0 as const },
      proposer: null,
      proposedAt: NOW - 300,
      challengeEndsAt: NOW + 7200,
      disputer: null,
      disputedAt: null,
      settled: null,
    };
    expect(
      toStoredSettlement(
        cid(1),
        state(1, { phase: "proposed", status: "active", uma: umaRound }),
        prev,
        NOW,
        false,
      ).challengeEndsAt,
    ).toBe(NOW + 7200);
    expect(
      toStoredSettlement(
        cid(1),
        state(1, { phase: "challenged", status: "active", uma: { ...umaRound, state: "disputed" } }),
        prev,
        NOW,
        false,
      ).challengeEndsAt,
    ).toBeNull();
    expect(same.challengeEndsAt).toBeNull();
    const missing = toStoredSettlement(cid(1), null, undefined, NOW, false);
    expect(missing).toMatchObject({
      phase: "missing",
      status: null,
      verdict: null,
      phaseSince: NOW,
      nextCheckAt: NOW + QUIET,
    });
  });
});

// ---------------------------------------------------------------- 真库

let dir: string;
let db: DB;
beforeEach(() => {
  __resetResolutionCache();
  dir = mkdtempSync(join(tmpdir(), "holdings-settlement-"));
  db = openDb(join(dir, "t.sqlite"));
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const W = (n: number) => `0xcc${n.toString(16).padStart(38, "0")}`;

/** 一个市场 k 个钱包都押第一边(各 $5k),人越多名次越靠前。 */
function seedMarket(n: number, wallets: number, endDate: string | null = null) {
  const ins = db.prepare(
    `INSERT INTO smart_positions (wallet, condition_id, outcome_index, outcome, title, slug, end_date, size, cost_usd, cur_price, value_usd, fetched_at)
     VALUES (?, ?, 0, 'Yes', ?, ?, ?, 10000, 4000, 0.5, 5000, ?)`,
  );
  for (let i = 0; i < wallets; i++) {
    ins.run(W(n * 100 + i), cid(n), `Market ${n}`, `m-${n}`, endDate, NOW - 600);
  }
}

const changes = () =>
  db
    .prepare(
      "SELECT condition_id, from_phase, to_phase, verdict, contested, title FROM settlement_changes ORDER BY id",
    )
    .all() as Record<string, unknown>[];

describe("runSettlementWatch", () => {
  it("第一轮查全部前列市场,存状态;已在挑战期的记一条变化,待提议的不记", async () => {
    seedMarket(1, 3);
    seedMarket(2, 2, iso(NOW - 3600)); // 已过结束时间
    const asked: string[] = [];
    const run = await runSettlementWatch(db, {
      clock: () => NOW,
      fetcher: async (c) => {
        asked.push(c);
        return c === cid(1)
          ? state(1, {
              phase: "proposed",
              status: "proposed",
              verdict: { kind: "outcome", index: 0 },
              expectedAt: NOW + 7200,
              uma: {
                state: "proposed",
                cycle: 1,
                requestedAt: NOW - 600,
                proposalCount: 1,
                disputeCount: 0,
                proposed: { kind: "outcome", index: 0 },
                proposer: null,
                proposedAt: NOW - 300,
                challengeEndsAt: NOW + 7000,
                disputer: null,
                disputedAt: null,
                settled: null,
              },
            })
          : state(2);
      },
    });
    expect(asked).toEqual([cid(1), cid(2)]);
    expect(run).toMatchObject({
      tracked: 2,
      due: 2,
      checked: 2,
      failed: 0,
      changes: 1,
      lastOkAt: NOW,
      firstError: null,
    });
    expect(readSettlementRun(db)).toEqual(run);
    const s = loadSettlementStates(db);
    expect(s.get(cid(1))).toMatchObject({
      phase: "proposed",
      verdict: { kind: "outcome", index: 0 },
      expectedAt: NOW + 7200,
      challengeEndsAt: NOW + 7000,
      nextCheckAt: NOW + TICK,
    });
    expect(s.get(cid(2))?.challengeEndsAt).toBeNull();
    // 已过结束时间的待提议:每轮查
    expect(s.get(cid(2))).toMatchObject({ phase: "pending", nextCheckAt: NOW + TICK });
    expect(changes()).toEqual([
      {
        condition_id: cid(1),
        from_phase: null,
        to_phase: "proposed",
        verdict: "0",
        contested: 0,
        title: "Market 1",
      },
    ]);
  });

  it("没到点的不查;状态变了记一条;查失败的不动它的那一行、下一轮还是到点的", async () => {
    seedMarket(1, 3);
    seedMarket(2, 2);
    await runSettlementWatch(db, {
      clock: () => NOW,
      fetcher: async (c) => (c === cid(1) ? state(1, { phase: "proposed", status: "proposed", verdict: { kind: "outcome", index: 1 } }) : state(2)),
    });
    __resetResolutionCache();
    const later = NOW + TICK + 5;
    const asked: string[] = [];
    const run = await runSettlementWatch(db, {
      clock: () => later,
      fetcher: async (c) => {
        asked.push(c);
        throw new Error("fetchResolution 503");
      },
    });
    // 2 号还没到结束时间、也没人提议:一小时后才再查
    expect(asked).toEqual([cid(1)]);
    expect(run).toMatchObject({
      checked: 1,
      failed: 1,
      changes: 0,
      lastOkAt: NOW,
      firstError: "fetchResolution 503",
    });
    expect(loadSettlementStates(db).get(cid(1))?.checkedAt).toBe(NOW);

    __resetResolutionCache();
    const third = later + TICK + 5;
    const r3 = await runSettlementWatch(db, {
      clock: () => third,
      fetcher: async () =>
        state(1, {
          phase: "challenged",
          status: "challenged",
          verdict: { kind: "outcome", index: 1 },
          contested: true,
        }),
    });
    expect(r3).toMatchObject({ checked: 1, failed: 0, changes: 1, lastOkAt: third });
    expect(changes().at(-1)).toMatchObject({
      from_phase: "proposed",
      to_phase: "challenged",
      verdict: "1",
      contested: 1,
    });
    expect(loadSettlementStates(db).get(cid(1))).toMatchObject({
      phase: "challenged",
      phaseSince: third,
    });
  });

  it("已结算的不再查;变化记录 90 天、状态行 30 天没再查的删掉", async () => {
    seedMarket(1, 2);
    await runSettlementWatch(db, {
      clock: () => NOW,
      fetcher: async () =>
        state(1, { phase: "resolved", status: "resolved", verdict: { kind: "outcome", index: 0 } }),
    });
    expect(loadSettlementStates(db).get(cid(1))?.nextCheckAt).toBeNull();
    __resetResolutionCache();
    const asked: string[] = [];
    const r = await runSettlementWatch(db, {
      clock: () => NOW + 5 * TICK,
      fetcher: async (c) => {
        asked.push(c);
        return null;
      },
    });
    expect(asked).toEqual([]);
    expect(r).toMatchObject({ checked: 0, due: 0, lastOkAt: NOW + 5 * TICK });
    expect(changes()).toHaveLength(1);
    await runSettlementWatch(db, {
      clock: () => NOW + 91 * 86_400,
      fetcher: async () => null,
    });
    expect(changes()).toHaveLength(0);
    expect(loadSettlementStates(db).size).toBe(0);
  });

  it("持仓榜是空的:什么都不查,这一轮也算成了", async () => {
    const run = await runSettlementWatch(db, {
      clock: () => NOW,
      fetcher: async () => {
        throw new Error("should not be called");
      },
    });
    expect(run).toMatchObject({ tracked: 0, checked: 0, lastOkAt: NOW });
  });
});

describe("settlementView", () => {
  it("只给前列市场;提议那边的名字先看持仓榜两边,再看本地 gamma 缓存;总览按前列市场计数", async () => {
    for (let n = 1; n <= SETTLE_TOP_MARKETS + 1; n++) {
      // 人数从多到少:1 号排第一,最后一个掉出前列
      seedMarket(n, SETTLE_TOP_MARKETS + 2 - n);
    }
    const ins = db.prepare(
      `INSERT INTO settlement_watch (condition_id, phase, status, verdict, contested, extended_review, expected_at, updated_at, resolved_at, was_arbitrated, phase_since, checked_at, next_check_at)
       VALUES (?, ?, ?, ?, 0, 0, NULL, NULL, NULL, NULL, ?, ?, ?)`,
    );
    ins.run(cid(1), "proposed", "proposed", "0", NOW - 900, NOW - 300, NOW + 300);
    ins.run(cid(2), "disputed", "disputed", "1", NOW - 900, NOW - 300, NOW + 300);
    ins.run(cid(3), "pending", "posed", null, NOW - 900, NOW - 300, NOW + 3300);
    const last = SETTLE_TOP_MARKETS + 1;
    ins.run(cid(last), "proposed", "proposed", "0", NOW - 900, NOW - 300, NOW + 300);
    db.prepare(
      "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
    ).run(cid(2), JSON.stringify({ outcomes: ["Yes", "No"] }), NOW);
    db.prepare(
      "INSERT OR REPLACE INTO config (key, value) VALUES ('settlement_watch_run', ?)",
    ).run(JSON.stringify({ startedAt: NOW - 310, finishedAt: NOW - 300, lastOkAt: NOW - 300 }));

    const { loadHoldingsAggregate } = await import("./smartPositions");
    const markets = loadHoldingsAggregate(db).markets;
    expect(markets[0].conditionId).toBe(cid(1));
    const v = settlementView(db, markets, NOW);
    expect(v.byMarket.get(cid(1))).toMatchObject({
      phase: "proposed",
      verdictOutcome: "Yes",
      phaseSince: NOW - 900,
      checkedAt: NOW - 300,
    });
    expect(v.byMarket.get(cid(2))?.verdictOutcome).toBe("No");
    expect(v.byMarket.has(cid(last))).toBe(false);
    expect(v.overview).toMatchObject({
      checkedAt: NOW - 300,
      stale: false,
      topMarkets: SETTLE_TOP_MARKETS,
    });
    expect(v.overview.counts).toMatchObject({
      proposed: 1,
      disputed: 1,
      pending: 1,
      unchecked: SETTLE_TOP_MARKETS - 3,
    });
    expect(isSettling(v.byMarket.get(cid(1)))).toBe(true);
    expect(isSettling(v.byMarket.get(cid(3)))).toBe(false);
    expect(isSettling(null)).toBe(false);
    // 最近一轮成功的查询超过 30 分钟:标旧
    expect(settlementView(db, markets, NOW + 31 * 60).overview.stale).toBe(true);
  });
});
