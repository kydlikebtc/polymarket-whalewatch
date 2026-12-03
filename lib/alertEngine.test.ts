import {
  afterEach,
  beforeEach,
  describe,
  it,
  expect,
  vi,
  type Mock,
} from "vitest";
import { openDb } from "./db";
import {
  MAX_AGE_LOOKUP_CYCLES,
  SEND_MIN_GAP_MS,
  runAlertCycle,
} from "./alertEngine";
import { DEFAULT_CONDITIONS, type AlertConditions } from "./alertConditions";
import { dedupKey } from "./trades";
import { markSeen } from "./seen";
import { TelegramPermanentError } from "./telegram";
import type { MarketMeta } from "./gamma";
import type { Trade } from "./types";

// Trade factory. size*price = notional; defaults clear the 10k default minUsd.
const mk = (over: Partial<Trade> = {}): Trade =>
  ({
    transactionHash: "0xtx",
    asset: "asset1",
    proxyWallet: "0xWALLET",
    side: "BUY",
    size: 100000,
    price: 0.5,
    timestamp: 1000,
    title: "Market",
    slug: "slug",
    eventSlug: "event",
    outcome: "Yes",
    outcomeIndex: 0,
    conditionId: "0xc",
    ...over,
  }) as Trade;

const cond = (over: Partial<AlertConditions> = {}): AlertConditions => ({
  ...DEFAULT_CONDITIONS,
  ...over,
});

const countAlerts = (db: ReturnType<typeof openDb>) =>
  (db.prepare("SELECT COUNT(*) AS c FROM alerts").get() as { c: number }).c;

const noAges = async () => ({});

// A recording Telegram send, as the tests below pass it to runAlertCycle.
type SendMock = Mock<(html: string) => Promise<void>>;

describe("runAlertCycle", () => {
  it("(a) only trades passing ALL conditions are sent + recorded", async () => {
    const db = openDb(":memory:");
    const pass = mk({ transactionHash: "0xpass", size: 100000, price: 0.5 }); // $50k
    const tooSmall = mk({ transactionHash: "0xsmall", size: 100, price: 0.5 }); // $50
    const send = vi.fn().mockResolvedValue(undefined);

    const fired = await runAlertCycle({
      db,
      fetchTrades: async () => [pass, tooSmall],
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      send,
      minTimestamp: 0,
    });

    expect(fired).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(countAlerts(db)).toBe(1);
    // both fresh trades were marked seen (so neither re-fires next cycle)
    const seen = db.prepare("SELECT COUNT(*) AS c FROM seen_trades").get() as {
      c: number;
    };
    expect(seen.c).toBe(2);
  });

  it("(a2) 落库 payload 冻结当轮生效参数（P0.3 参数快照）", async () => {
    // 调参会改变告警产出分布——不冻结当时参数，历史命中率就没法按
    // "规则版本"分桶归因，每次调参都在不可逆地污染统计。
    const db = openDb(":memory:");
    const conditions = cond({ minUsd: 12345, maxPrice: 0.9 });
    await runAlertCycle({
      db,
      fetchTrades: async () => [mk()],
      conditions,
      getAges: noAges,
      send: vi.fn().mockResolvedValue(undefined),
      minTimestamp: 0,
    });
    const row = db.prepare("SELECT payload FROM alerts").get() as {
      payload: string;
    };
    const payload = JSON.parse(row.payload);
    expect(payload.params).toEqual(conditions);
  });

  it("(a3) 推送尾部内嵌该钱包 30d 信号命中率（P0.14）", async () => {
    const db = openDb(":memory:");
    // 该钱包既往 5 条已判定信号（3 中 2 负），全部成交在 0.5——推送应带战绩行。
    // 成交价是评分基准（市场同价位预期 2.5 中），无价的行不计分。
    for (let i = 0; i < 5; i++) {
      const r = db
        .prepare(
          "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)",
        )
        .run(
          `hist${i}`,
          JSON.stringify({ proxyWallet: "0xWALLET", price: 0.5 }),
          1000 - 10 - i,
        );
      db.prepare(
        "INSERT INTO alert_outcomes (alert_id, resolved, won, checked_at) VALUES (?, 1, ?, 900)",
      ).run(Number(r.lastInsertRowid), i < 3 ? 1 : 0);
    }
    const send = vi.fn().mockResolvedValue(undefined);
    await runAlertCycle({
      db,
      fetchTrades: async () => [mk()],
      conditions: cond(),
      getAges: noAges,
      send,
      minTimestamp: 0,
      nowSec: 1000,
    });
    const msg = send.mock.calls[0][0] as string;
    expect(msg).toContain("📐 该钱包 30d 信号:3/5 中");
    // 命中数旁边必须同时印出市场基准，否则 3/5 无从解读。
    expect(msg).toContain("市场同价位预期 2.5 中");
  });

  it("(b) side filter keeps only the matching side", async () => {
    const db = openDb(":memory:");
    const buy = mk({ transactionHash: "0xbuy", side: "BUY" });
    const sell = mk({ transactionHash: "0xsell", side: "SELL" });
    const send = vi.fn().mockResolvedValue(undefined);

    const fired = await runAlertCycle({
      db,
      fetchTrades: async () => [buy, sell],
      conditions: cond({ side: "SELL", minUsd: 10000 }),
      getAges: noAges,
      send,
      minTimestamp: 0,
    });

    expect(fired).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("(c) price-band filter drops out-of-band trades", async () => {
    const db = openDb(":memory:");
    const inBand = mk({ transactionHash: "0xin", price: 0.5, size: 100000 });
    const tooLow = mk({ transactionHash: "0xlow", price: 0.1, size: 1000000 });
    const tooHigh = mk({
      transactionHash: "0xhigh",
      price: 0.95,
      size: 1000000,
    });
    const send = vi.fn().mockResolvedValue(undefined);

    const fired = await runAlertCycle({
      db,
      fetchTrades: async () => [inBand, tooLow, tooHigh],
      conditions: cond({ minPrice: 0.3, maxPrice: 0.8, minUsd: 10000 }),
      getAges: noAges,
      send,
      minTimestamp: 0,
    });

    expect(fired).toBe(1);
  });

  it("(d) age filter drops too-old and verified-empty (null) wallets deterministically", async () => {
    const db = openDb(":memory:");
    const young = mk({ transactionHash: "0xy", proxyWallet: "0xYOUNG" });
    const old = mk({ transactionHash: "0xo", proxyWallet: "0xOLD" });
    // null = the /activity probe VERIFIED there is no history — a settled
    // verdict, dropped for good (unlike a FAILED lookup, see test (s)).
    const empty = mk({ transactionHash: "0xu", proxyWallet: "0xEMPTY" });
    const send = vi.fn().mockResolvedValue(undefined);

    const getAges = vi.fn(
      async (_wallets: string[]): Promise<Record<string, number | null>> => ({
        "0xyoung": 3,
        "0xold": 99,
        "0xempty": null,
      }),
    );

    const fired = await runAlertCycle({
      db,
      fetchTrades: async () => [young, old, empty],
      conditions: cond({ maxAgeDays: 7, minUsd: 10000 }),
      getAges,
      send,
      minTimestamp: 0,
    });

    expect(fired).toBe(1); // only the young wallet
    expect(send).toHaveBeenCalledTimes(1);
    // getAges asked for the distinct lowercased survivor wallets
    expect(getAges).toHaveBeenCalledTimes(1);
    const asked = getAges.mock.calls[0][0];
    expect(new Set(asked)).toEqual(new Set(["0xyoung", "0xold", "0xempty"]));
    // Deterministic drops ARE swept as seen — they never re-evaluate.
    const seen = db.prepare("SELECT COUNT(*) AS c FROM seen_trades").get() as {
      c: number;
    };
    expect(seen.c).toBe(3);
  });

  it("(s) a FAILED age lookup (wallet absent) defers the trade to the next cycle instead of swallowing it", async () => {
    const db = openDb(":memory:");
    const t = mk({ transactionHash: "0xagedefer", proxyWallet: "0xNEW" });
    const send = vi.fn().mockResolvedValue(undefined);
    const ageRetries = new Map<string, number>();
    const base = {
      db,
      fetchTrades: async () => [t],
      conditions: cond({ minUsd: 10000, maxAgeDays: 7 }),
      send,
      minTimestamp: 0,
      ageRetries,
    };

    // Cycle 1: /activity down → wallet ABSENT from ages → no fire, NOT seen.
    expect(await runAlertCycle({ ...base, getAges: async () => ({}) })).toBe(0);
    expect(
      db
        .prepare("SELECT 1 FROM seen_trades WHERE dedup_key = ?")
        .get(dedupKey(t)),
    ).toBeUndefined();
    expect(ageRetries.get(dedupKey(t))).toBe(1);

    // Cycle 2: lookup recovered → the same trade fires normally, ledger clear.
    expect(
      await runAlertCycle({ ...base, getAges: async () => ({ "0xnew": 3 }) }),
    ).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(ageRetries.size).toBe(0);
  });

  it("(t) gives up (marks seen + warns) after MAX_AGE_LOOKUP_CYCLES consecutive failed age lookups", async () => {
    const db = openDb(":memory:");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = mk({ transactionHash: "0xageforever", proxyWallet: "0xNEW" });
    const send = vi.fn().mockResolvedValue(undefined);
    const ageRetries = new Map<string, number>();
    const base = {
      db,
      fetchTrades: async () => [t],
      conditions: cond({ minUsd: 10000, maxAgeDays: 7 }),
      getAges: async () => ({}), // permanently failing lookup
      send,
      minTimestamp: 0,
      ageRetries,
    };

    // Cycles 1..N-1: deferred (never marked seen, never fired).
    for (let i = 1; i < MAX_AGE_LOOKUP_CYCLES; i++) {
      expect(await runAlertCycle(base)).toBe(0);
      expect(
        db
          .prepare("SELECT 1 FROM seen_trades WHERE dedup_key = ?")
          .get(dedupKey(t)),
      ).toBeUndefined();
      expect(ageRetries.get(dedupKey(t))).toBe(i);
    }
    // Cycle N: give up — swept as seen with a warn, ledger entry removed.
    expect(await runAlertCycle(base)).toBe(0);
    expect(
      db
        .prepare("SELECT 1 FROM seen_trades WHERE dedup_key = ?")
        .get(dedupKey(t)),
    ).toBeDefined();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("giving up"));
    expect(ageRetries.size).toBe(0);
    // Even a later lookup recovery cannot resurrect it (already seen).
    expect(
      await runAlertCycle({ ...base, getAges: async () => ({ "0xnew": 3 }) }),
    ).toBe(0);
    expect(send).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it("(e) timestamp gate: pre-window trades never fire but are seeded seen once", async () => {
    const db = openDb(":memory:");
    const fresh = mk({ transactionHash: "0xfresh", timestamp: 2000 });
    const stale = mk({ transactionHash: "0xstale", timestamp: 500 });
    const send = vi.fn().mockResolvedValue(undefined);
    const deps = {
      db,
      fetchTrades: async () => [fresh, stale],
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      send,
      minTimestamp: 1000,
    };

    expect(await runAlertCycle(deps)).toBe(1);
    expect(send).toHaveBeenCalledTimes(1); // only the fresh trade
    // The stale trade IS marked seen (backlog seed, with its own ts) so the
    // same historical row isn't re-fetched-and-re-checked every cycle…
    const staleSeen = db
      .prepare("SELECT ts FROM seen_trades WHERE dedup_key = ?")
      .get(dedupKey(stale)) as { ts: number } | undefined;
    expect(staleSeen?.ts).toBe(500);
    // …and it still never fires on a later cycle.
    expect(await runAlertCycle(deps)).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("(f) disabled conditions fire nothing", async () => {
    const db = openDb(":memory:");
    const send = vi.fn().mockResolvedValue(undefined);
    const fetchTrades = vi.fn(async () => [mk()]);

    const fired = await runAlertCycle({
      db,
      fetchTrades,
      conditions: cond({ enabled: false }),
      getAges: noAges,
      send,
      minTimestamp: 0,
    });

    expect(fired).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it("(g) a second cycle with the same feed fires nothing (seen dedup)", async () => {
    const db = openDb(":memory:");
    const t = mk();
    const send = vi.fn().mockResolvedValue(undefined);
    const deps = {
      db,
      fetchTrades: async () => [t],
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      send,
      minTimestamp: 0,
    };

    expect(await runAlertCycle(deps)).toBe(1);
    expect(await runAlertCycle(deps)).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("(i) smart-wallet trades get the 🏆 tag and type='smart'", async () => {
    const db = openDb(":memory:");
    const smartTrade = mk({ transactionHash: "0xs", proxyWallet: "0xSMART" });
    const plainTrade = mk({ transactionHash: "0xp", proxyWallet: "0xPLAIN" });
    const send = vi.fn().mockResolvedValue(undefined);
    const getSmart = vi.fn((_wallets: string[]) => ({
      "0xsmart": { score: 82, winRate: 0.68, netPnl: 1_200_000 },
    }));

    const fired = await runAlertCycle({
      db,
      fetchTrades: async () => [smartTrade, plainTrade],
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      getSmart,
      send,
      minTimestamp: 0,
      sendMinGapMs: 0, // multi-push test: skip the real 3.2s throttle gap
    });

    expect(fired).toBe(2);
    const sent = send.mock.calls.map((c) => c[0] as string);
    // The full credential label (score · win rate · realized pnl) flows from
    // getSmart into the pushed message as its own credentials line.
    expect(
      sent.some((m) => m.includes("🏆 聪明钱 82分 · 胜率68% · 盈$1.2M")),
    ).toBe(true);
    const types = db
      .prepare("SELECT type, dedup_key FROM alerts ORDER BY id")
      .all() as { type: string; dedup_key: string }[];
    expect(new Set(types.map((r) => r.type))).toEqual(
      new Set(["smart", "large"]),
    );
    expect(types.find((r) => r.dedup_key === dedupKey(smartTrade))?.type).toBe(
      "smart",
    );
  });

  it("(j) smartOnly keeps only smart-wallet trades (and matches nothing without getSmart)", async () => {
    const db = openDb(":memory:");
    const smartTrade = mk({ transactionHash: "0xs", proxyWallet: "0xSMART" });
    const plainTrade = mk({ transactionHash: "0xp", proxyWallet: "0xPLAIN" });
    const send = vi.fn().mockResolvedValue(undefined);

    const fired = await runAlertCycle({
      db,
      fetchTrades: async () => [smartTrade, plainTrade],
      conditions: cond({ minUsd: 10000, smartOnly: true }),
      getAges: noAges,
      getSmart: () => ({ "0xsmart": { score: null } }),
      send,
      minTimestamp: 0,
    });
    expect(fired).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0] as string).toContain("🏆 聪明钱");

    // Without a getSmart dep there is no whitelist — smartOnly matches nothing.
    const db2 = openDb(":memory:");
    const fired2 = await runAlertCycle({
      db: db2,
      fetchTrades: async () => [mk()],
      conditions: cond({ minUsd: 10000, smartOnly: true }),
      getAges: noAges,
      send,
      minTimestamp: 0,
    });
    expect(fired2).toBe(0);
  });

  it("(j2) smartOnly logs its hit ratio whenever candidates were evaluated", async () => {
    const db = openDb(":memory:");
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const smartTrade = mk({ transactionHash: "0xs", proxyWallet: "0xSMART" });
    const plainTrade = mk({ transactionHash: "0xp", proxyWallet: "0xPLAIN" });
    const send = vi.fn().mockResolvedValue(undefined);

    await runAlertCycle({
      db,
      fetchTrades: async () => [smartTrade, plainTrade],
      conditions: cond({ minUsd: 10000, smartOnly: true }),
      getAges: noAges,
      getSmart: () => ({ "0xsmart": { score: 82 } }),
      send,
      minTimestamp: 0,
    });
    // 1 of the 2 candidates hit the whitelist — SILENCE must be tellable
    // apart from "filter eats everything" straight from the engine logs.
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining("smartOnly: 1/2 candidate trade(s)"),
    );

    // A cycle with zero candidates (nothing cleared the cheap filters) stays
    // quiet — no per-cycle log spam at the 4s cadence.
    logSpy.mockClear();
    await runAlertCycle({
      db,
      fetchTrades: async () => [
        mk({ transactionHash: "0xtiny", size: 10, price: 0.5 }), // $5
      ],
      conditions: cond({ minUsd: 10000, smartOnly: true }),
      getAges: noAges,
      getSmart: () => ({}),
      send,
      minTimestamp: 0,
    });
    const smartLogs = logSpy.mock.calls.filter((c) =>
      String(c[0]).includes("smartOnly:"),
    );
    expect(smartLogs).toHaveLength(0);
    logSpy.mockRestore();
  });

  it("(k) maxHoursToEnd keeps only pre-settlement trades and enriches the alert", async () => {
    const db = openDb(":memory:");
    const NOW = Math.floor(Date.parse("2026-07-01T00:00:00Z") / 1000);
    const soon = mk({ transactionHash: "0xsoon", conditionId: "0xsoon" });
    const far = mk({ transactionHash: "0xfar", conditionId: "0xfar" });
    const unknown = mk({ transactionHash: "0xunk", conditionId: "0xunk" });
    const send = vi.fn().mockResolvedValue(undefined);
    const metaFor = (cid: string, endDate: string) => ({
      conditionId: cid,
      volume24hr: 100_000,
      liquidity: 50_000,
      endDate,
      closed: false,
      category: null,
      feesEnabled: false,
      feeType: null,
      feeSchedule: null,
      umaDisputed: false,
      gameStartTime: null,
      eventStartTime: null,
      outcomes: ["Yes", "No"],
      clobTokenIds: ["tok-a", "tok-b"],
      outcomePrices: [0.5, 0.5],
    });

    const fired = await runAlertCycle({
      db,
      fetchTrades: async () => [soon, far, unknown],
      conditions: cond({ minUsd: 10000, maxHoursToEnd: 6 }),
      getAges: noAges,
      getMarketMeta: async () => ({
        "0xsoon": metaFor("0xsoon", "2026-07-01T05:00:00Z"), // 5h out
        "0xfar": metaFor("0xfar", "2026-07-05T00:00:00Z"), // 96h out
        // 0xunk missing → dropped
      }),
      send,
      minTimestamp: 0,
      nowSec: NOW,
    });

    expect(fired).toBe(1);
    const msg = send.mock.calls[0][0] as string;
    expect(msg).toContain("距结算 5h");
    expect(msg).toContain("占24h量 50%"); // $50k trade / $100k 24h volume
    // The recorded payload carries the market context for later analysis.
    const row = db.prepare("SELECT payload FROM alerts").get() as {
      payload: string;
    };
    const payload = JSON.parse(row.payload);
    expect(payload.marketCtx.hoursToEnd).toBeCloseTo(5);
  });

  it("(l) missing meta under maxHoursToEnd defers the trade to the next cycle instead of swallowing it", async () => {
    const db = openDb(":memory:");
    const NOW = Math.floor(Date.parse("2026-07-01T00:00:00Z") / 1000);
    const t = mk({ transactionHash: "0xdefer", conditionId: "0xdefer" });
    const send = vi.fn().mockResolvedValue(undefined);
    const metaFor = {
      conditionId: "0xdefer",
      volume24hr: 100_000,
      liquidity: 50_000,
      endDate: "2026-07-01T05:00:00Z",
      closed: false,
      category: null,
      feesEnabled: false,
      feeType: null,
      feeSchedule: null,
      umaDisputed: false,
      gameStartTime: null,
      eventStartTime: null,
      outcomes: ["Yes", "No"],
      clobTokenIds: ["tok-a", "tok-b"],
      outcomePrices: [0.5, 0.5],
    };
    const base = {
      db,
      fetchTrades: async () => [t],
      conditions: cond({ minUsd: 10000, maxHoursToEnd: 6 }),
      getAges: noAges,
      send,
      minTimestamp: 0,
      nowSec: NOW,
    };

    // Cycle 1: gamma is down → meta missing → no fire, and NOT marked seen.
    expect(
      await runAlertCycle({ ...base, getMarketMeta: async () => ({}) }),
    ).toBe(0);
    expect(
      db
        .prepare("SELECT 1 FROM seen_trades WHERE dedup_key = ?")
        .get(dedupKey(t)),
    ).toBeUndefined();

    // Cycle 2: gamma recovered → the same trade fires normally.
    expect(
      await runAlertCycle({
        ...base,
        getMarketMeta: async () => ({ "0xdefer": metaFor }),
      }),
    ).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("(h) Telegram-less (send undefined) still records to alerts", async () => {
    const db = openDb(":memory:");
    const t = mk();

    const fired = await runAlertCycle({
      db,
      fetchTrades: async () => [t],
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      // send omitted
      minTimestamp: 0,
    });

    expect(fired).toBe(1);
    expect(countAlerts(db)).toBe(1);
  });

  it("(m) claim lock: a trade claimed by another process mid-cycle is not double-pushed", async () => {
    const db = openDb(":memory:");
    const t = mk({ transactionHash: "0xrace", proxyWallet: "0xRACE" });
    const send = vi.fn().mockResolvedValue(undefined);
    // Simulate the second process winning the race INSIDE our cycle: the age
    // lookup runs after our batched seen check but before our markSeen claim,
    // so marking the trade seen here lands exactly in the contested window.
    const getAges = async (): Promise<Record<string, number | null>> => {
      markSeen(db, dedupKey(t), t.timestamp);
      return { "0xrace": 1 };
    };

    const fired = await runAlertCycle({
      db,
      fetchTrades: async () => [t],
      conditions: cond({ minUsd: 10000, maxAgeDays: 7 }),
      getAges,
      send,
      minTimestamp: 0,
    });

    expect(fired).toBe(0);
    expect(send).not.toHaveBeenCalled();
    // The claiming process records the alert row, not us.
    expect(countAlerts(db)).toBe(0);
  });

  it("(o) cooldown: a same-cycle burst on one outcome pushes ONE grouped message (S1), all recorded", async () => {
    const db = openDb(":memory:");
    const t1 = mk({ transactionHash: "0xb1", timestamp: 1000 });
    const t2 = mk({ transactionHash: "0xb2", timestamp: 1001 });
    const send = vi.fn().mockResolvedValue(undefined);

    const fired = await runAlertCycle({
      db,
      fetchTrades: async () => [t1, t2],
      conditions: cond({ minUsd: 10000, cooldownMinutes: 30 }),
      getAges: noAges,
      send,
      minTimestamp: 0,
      nowSec: 1001,
    });

    // Both matches are real alerts (recorded); one message carries both.
    expect(fired).toBe(2);
    expect(countAlerts(db)).toBe(2);
    expect(send).toHaveBeenCalledTimes(1);
    const msg = send.mock.calls[0][0] as string;
    expect(msg.split("\n")[0]).toBe(
      "🐳 🟢买入 <b>$100,000</b> · Yes 均价 50¢ · 2 笔",
    );
    // No fill outside the group → no cooldown note.
    expect(msg).not.toContain("⏳");
  });

  it("(p) cooldown: a later cycle inside the window records without pushing; past the window it pushes again", async () => {
    const db = openDb(":memory:");
    const send = vi.fn().mockResolvedValue(undefined);
    const base = {
      db,
      conditions: cond({ minUsd: 10000, cooldownMinutes: 30 }),
      getAges: noAges,
      send,
      minTimestamp: 0,
    };

    // Cycle 1: pushes (no burst → no summary suffix).
    await runAlertCycle({
      ...base,
      fetchTrades: async () => [
        mk({ transactionHash: "0xc1", timestamp: 1000 }),
      ],
      nowSec: 1000,
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0] as string).not.toContain("共 1 笔");

    // Cycle 2, 10 min later: same wallet+market → record-only. ($15k on top
    // of the $50k pushed crosses no tier, so no 加码 either — S2.)
    const fired2 = await runAlertCycle({
      ...base,
      fetchTrades: async () => [
        mk({ transactionHash: "0xc2", size: 30000, timestamp: 1600 }),
      ],
      nowSec: 1600,
    });
    expect(fired2).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(countAlerts(db)).toBe(2);

    // Cycle 3, past the 30-min window (measured from the LAST recorded alert):
    // pushes again.
    await runAlertCycle({
      ...base,
      fetchTrades: async () => [
        mk({ transactionHash: "0xc3", timestamp: 1600 + 1801 }),
      ],
      nowSec: 1600 + 1801,
    });
    expect(send).toHaveBeenCalledTimes(2);
    expect(countAlerts(db)).toBe(3);
  });

  it("(q) cooldown scopes by (wallet,market): other wallets / markets still push", async () => {
    const db = openDb(":memory:");
    const send = vi.fn().mockResolvedValue(undefined);
    const t1 = mk({ transactionHash: "0xq1", timestamp: 1000 });
    const otherWallet = mk({
      transactionHash: "0xq2",
      proxyWallet: "0xOTHER",
      timestamp: 1001,
    });
    const otherMarket = mk({
      transactionHash: "0xq3",
      conditionId: "0xc2",
      timestamp: 1002,
    });

    await runAlertCycle({
      db,
      fetchTrades: async () => [t1, otherWallet, otherMarket],
      conditions: cond({ minUsd: 10000, cooldownMinutes: 30 }),
      getAges: noAges,
      send,
      minTimestamp: 0,
      nowSec: 1002,
      sendMinGapMs: 0, // multi-push test: skip the real 3.2s throttle gap
    });
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("(r) cooldownMinutes=0 disables suppression entirely", async () => {
    const db = openDb(":memory:");
    const send = vi.fn().mockResolvedValue(undefined);
    // Same wallet + market, the other outcome: a separate group (S1), so
    // without a cooldown both push.
    const t1 = mk({ transactionHash: "0xz1", timestamp: 1000 });
    const t2 = mk({
      transactionHash: "0xz2",
      asset: "asset2",
      outcome: "No",
      outcomeIndex: 1,
      timestamp: 1001,
    });

    await runAlertCycle({
      db,
      fetchTrades: async () => [t1, t2],
      conditions: cond({ minUsd: 10000, cooldownMinutes: 0 }),
      getAges: noAges,
      send,
      minTimestamp: 0,
      nowSec: 1001,
      sendMinGapMs: 0, // multi-push test: skip the real 3.2s throttle gap
    });
    expect(send).toHaveBeenCalledTimes(2);
    const sent = send.mock.calls.map((c) => c[0] as string);
    expect(sent.some((m) => m.includes("⏳"))).toBe(false);
  });

  it("(n) send failure rolls the claim back so the trade retries next cycle", async () => {
    const db = openDb(":memory:");
    const t = mk({ transactionHash: "0xretry" });
    const failingSend = vi.fn().mockRejectedValue(new Error("telegram 500"));
    const base = {
      db,
      fetchTrades: async () => [t],
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      minTimestamp: 0,
    };

    await expect(runAlertCycle({ ...base, send: failingSend })).rejects.toThrow(
      "telegram 500",
    );
    // Claim rolled back: not seen, no alert row.
    expect(
      db
        .prepare("SELECT 1 FROM seen_trades WHERE dedup_key = ?")
        .get(dedupKey(t)),
    ).toBeUndefined();
    expect(countAlerts(db)).toBe(0);

    // Next cycle with a healthy send delivers exactly once.
    const send = vi.fn().mockResolvedValue(undefined);
    expect(await runAlertCycle({ ...base, send })).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(countAlerts(db)).toBe(1);
  });

  it("(u) a PERMANENT send failure keeps the claim (marked seen + recorded) and does not throw", async () => {
    const db = openDb(":memory:");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const poison = mk({ transactionHash: "0xpoison", timestamp: 1000 });
    const healthy = mk({
      transactionHash: "0xok",
      proxyWallet: "0xOTHER",
      conditionId: "0xc2",
      timestamp: 1001,
    });
    // Poison message: first send perma-fails (post-downgrade 4xx), the next
    // one succeeds — the pipeline must keep moving past the poison head.
    const send = vi
      .fn()
      .mockRejectedValueOnce(new TelegramPermanentError("tg 400"))
      .mockResolvedValue(undefined);
    const base = {
      db,
      fetchTrades: async () => [poison, healthy],
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      send,
      minTimestamp: 0,
      sendMinGapMs: 0,
    };

    // No throw; BOTH matches recorded; the healthy one still pushed.
    expect(await runAlertCycle(base)).toBe(2);
    expect(send).toHaveBeenCalledTimes(2);
    expect(countAlerts(db)).toBe(2);
    // The poison trade stays claimed — it can never re-fire.
    expect(
      db
        .prepare("SELECT 1 FROM seen_trades WHERE dedup_key = ?")
        .get(dedupKey(poison)),
    ).toBeDefined();
    expect(errSpy).toHaveBeenCalledWith(
      expect.stringContaining("permanent send failure"),
      expect.anything(),
    );
    // Next cycle: nothing re-fires (unlike the transient rollback path).
    expect(await runAlertCycle(base)).toBe(0);
    expect(send).toHaveBeenCalledTimes(2);
    errSpy.mockRestore();
  });

  it("(v) throttle: consecutive pushes in one cycle are spaced by ~SEND_MIN_GAP_MS", async () => {
    const db = openDb(":memory:");
    const t1 = mk({ transactionHash: "0xv1", timestamp: 1000 });
    const t2 = mk({
      transactionHash: "0xv2",
      proxyWallet: "0xOTHER",
      timestamp: 1001,
    });
    const send = vi.fn().mockResolvedValue(undefined);
    const sleep = vi.fn(async (_ms: number) => {});

    await runAlertCycle({
      db,
      fetchTrades: async () => [t1, t2],
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      send,
      minTimestamp: 0,
      sleep,
    });

    expect(send).toHaveBeenCalledTimes(2);
    // First push goes immediately; the second waits out the remaining gap.
    expect(sleep).toHaveBeenCalledTimes(1);
    const waited = sleep.mock.calls[0][0];
    expect(waited).toBeGreaterThan(SEND_MIN_GAP_MS - 200);
    expect(waited).toBeLessThanOrEqual(SEND_MIN_GAP_MS);
  });

  it("(w) push cap: over-cap matches fold into ONE summary message, all recorded", async () => {
    const db = openDb(":memory:");
    // 4 pushable matches (distinct wallet+market so cooldown never bites),
    // cap of 2 → 2 individual pushes + 1 summary.
    const trades = [10_500, 11_000, 52_000, 12_000].map((notional, i) =>
      mk({
        transactionHash: `0xw${i}`,
        proxyWallet: `0xW${i}`,
        conditionId: `0xc${i}`,
        title: `Market ${i}`,
        size: notional * 2, // price 0.5 → notionalUsd = notional
        timestamp: 1000 + i,
      }),
    );
    const send = vi.fn().mockResolvedValue(undefined);

    const fired = await runAlertCycle({
      db,
      fetchTrades: async () => trades,
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      send,
      minTimestamp: 0,
      sendMinGapMs: 0,
      maxPushesPerCycle: 2,
    });

    // Every match is a real alert (recorded + seen), only pushes are capped.
    expect(fired).toBe(4);
    expect(countAlerts(db)).toBe(4);
    expect(send).toHaveBeenCalledTimes(3);
    const summary = send.mock.calls[2][0] as string;
    expect(summary).toContain("本轮另有 2 笔");
    expect(summary).toContain("≥$10,000");
    // Max of the two folded trades ($52k, "Market 2") — not of the pushed ones.
    expect(summary).toContain("$52,000");
    expect(summary).toContain("Market 2");
  });

  it("(x) a failed summary send is best-effort: logged, nothing rolled back, no throw", async () => {
    const db = openDb(":memory:");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const trades = [0, 1, 2].map((i) =>
      mk({
        transactionHash: `0xx${i}`,
        proxyWallet: `0xX${i}`,
        conditionId: `0xc${i}`,
        timestamp: 1000 + i,
      }),
    );
    // Individual push succeeds, the summary (2nd call) blows up transiently.
    const send = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("telegram 500"));

    const fired = await runAlertCycle({
      db,
      fetchTrades: async () => trades,
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      send,
      minTimestamp: 0,
      sendMinGapMs: 0,
      maxPushesPerCycle: 1,
    });

    expect(fired).toBe(3);
    expect(countAlerts(db)).toBe(3); // details all recorded — nothing lost
    expect(errSpy).toHaveBeenCalledWith(
      expect.stringContaining("overflow summary send failed"),
      expect.anything(),
    );
    // All three stay seen: the failed summary must not resurrect anything.
    for (const t of trades) {
      expect(
        db
          .prepare("SELECT 1 FROM seen_trades WHERE dedup_key = ?")
          .get(dedupKey(t)),
      ).toBeDefined();
    }
    errSpy.mockRestore();
  });
});

describe("体育相位(U13)", () => {
  const metaFor = (cid: string, gameStartTime: string | null) => ({
    conditionId: cid,
    volume24hr: 100_000,
    liquidity: 50_000,
    endDate: null,
    closed: false,
    category: null,
    feesEnabled: false,
    feeType: null,
    feeSchedule: null,
    umaDisputed: false,
    gameStartTime,
    eventStartTime: null,
    outcomes: ["Yes", "No"],
    clobTokenIds: ["tok-a", "tok-b"],
    outcomePrices: [0.5, 0.5],
  });

  it("体育市场的卡上多一行「赛前 / 赛中」,载荷的 marketCtx 存下同一个判定;非体育不标", async () => {
    const db = openDb(":memory:");
    const putCat = db.prepare(
      "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, ?, 1)",
    );
    putCat.run("nba-game", "Sports", "NBA");
    putCat.run("btc-window", "Crypto", "Bitcoin");
    // 开赛 1970-01-01 00:20 UTC = 1200 秒;成交在 1000 秒,赛前 3 分钟。
    const game = mk({
      transactionHash: "0xgame",
      conditionId: "0xgame",
      eventSlug: "nba-game",
    });
    const win = mk({
      transactionHash: "0xwin",
      conditionId: "0xwin",
      eventSlug: "btc-window",
      proxyWallet: "0xOTHER",
    });
    const send = vi.fn().mockResolvedValue(undefined);
    await runAlertCycle({
      db,
      fetchTrades: async () => [game, win],
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      getMarketMeta: async () => ({
        "0xgame": metaFor("0xgame", "1970-01-01 00:20:00+00"),
        "0xwin": metaFor("0xwin", "1970-01-01 00:20:00+00"),
      }),
      send,
      minTimestamp: 0,
      nowSec: 1010,
    });

    const msgs = send.mock.calls.map((c) => c[0] as string);
    const gameMsg = msgs.find((m) => m.includes("/event/nba-game"))!;
    const winMsg = msgs.find((m) => m.includes("/event/btc-window"))!;
    expect(gameMsg).toContain("🏟 赛前 3 分钟 · 开赛 01-01 00:20 UTC");
    expect(winMsg).not.toContain("🏟");

    const payloads = (
      db.prepare("SELECT payload FROM alerts ORDER BY id").all() as {
        payload: string;
      }[]
    ).map((r) => JSON.parse(r.payload));
    const byCid = Object.fromEntries(payloads.map((p) => [p.conditionId, p]));
    expect(byCid["0xgame"].marketCtx.gamePhase).toEqual({
      phase: "pregame",
      startTs: 1200,
    });
    expect(byCid["0xwin"].marketCtx.gamePhase).toBeNull();
    db.close();
  });

  it("市场资料没拿到(上游失败)时照常告警,只是没有相位行", async () => {
    const db = openDb(":memory:");
    const send = vi.fn().mockResolvedValue(undefined);
    const fired = await runAlertCycle({
      db,
      fetchTrades: async () => [mk()],
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      getMarketMeta: async () => {
        throw new Error("gamma down");
      },
      send,
      minTimestamp: 0,
    });
    expect(fired).toBe(1);
    expect(send.mock.calls[0][0]).not.toContain("🏟");
    db.close();
  });
});

describe("S1 同轮合计、S2 冷却期内的加码（P1）", () => {
  const yes = (over: Partial<Trade> = {}) => mk(over);
  const no = (over: Partial<Trade> = {}) =>
    mk({ asset: "asset2", outcome: "No", outcomeIndex: 1, ...over });
  const usdFill = (usd: number, over: Partial<Trade> = {}) =>
    mk({ size: usd * 2, price: 0.5, ...over }); // price 0.5 → notional = usd
  const sentTexts = (send: SendMock) =>
    send.mock.calls.map((c) => c[0] as string);
  const seenCount = (db: ReturnType<typeof openDb>) =>
    (db.prepare("SELECT COUNT(*) AS c FROM seen_trades").get() as { c: number })
      .c;

  it("验收 1：一轮里同钱包同代币同方向的两笔只推一条，写合计、均价和笔数；两笔各自入库、各自标成已见", async () => {
    const db = openDb(":memory:");
    const send = vi.fn().mockResolvedValue(undefined);
    const t1 = mk({ transactionHash: "0xg1", size: 100_000, price: 0.56 }); // $56,000
    const t2 = mk({
      transactionHash: "0xg2",
      size: 160_000,
      price: 0.575, // $92,000
      timestamp: 1002,
    });
    const fired = await runAlertCycle({
      db,
      fetchTrades: async () => [t1, t2],
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      send,
      minTimestamp: 0,
      nowSec: 1002,
      publicUrl: "https://ww.example",
    });
    expect(fired).toBe(2);
    expect(send).toHaveBeenCalledTimes(1);
    // 均价 = 合计金额 ÷ 合计份额 = 148,000 / 260,000 = 56.9¢；tx 指向首笔。
    // 回报行（P2）按整组算，这一轮没有市场资料，所以行尾写「未计手续费」。
    expect(send.mock.calls[0][0]).toBe(
      "🐳 🟢买入 <b>$148,000</b> · Yes 均价 56.9¢ · 2 笔\n<b>Market</b>\n" +
        "投入 $148,000 → 若中净赚 $112,000（+76%）· 未计手续费\n\n" +
        '🔗 <a href="https://ww.example/market/0xc">🎯 信号卡</a> · ' +
        '<a href="https://ww.example/wallet/0xwallet">0xWALL…LLET</a> · ' +
        '<a href="https://polymarket.com/event/event">市场</a> · ' +
        '<a href="https://polygonscan.com/tx/0xg1">tx</a>',
    );
    const rows = db
      .prepare("SELECT dedup_key, payload, created_at FROM alerts ORDER BY id")
      .all() as { dedup_key: string; payload: string; created_at: number }[];
    expect(rows.map((r) => r.dedup_key)).toEqual([dedupKey(t1), dedupKey(t2)]);
    // 载荷的形状不变：每行还是自己那一笔。
    expect(JSON.parse(rows[1].payload).size).toBe(160_000);
    expect(rows[1].created_at).toBe(1002);
    expect(seenCount(db)).toBe(2);
  });

  it("验收 2：三笔里有一笔在对立结果上，推一条两笔的合计，另一笔只入库，备注行写组外的 1 笔", async () => {
    const db = openDb(":memory:");
    const send = vi.fn().mockResolvedValue(undefined);
    const fills = [
      yes({ transactionHash: "0xa1", timestamp: 1000 }),
      no({ transactionHash: "0xa2", timestamp: 1001 }),
      yes({ transactionHash: "0xa3", timestamp: 1002 }),
    ];
    const fired = await runAlertCycle({
      db,
      fetchTrades: async () => fills,
      conditions: cond({ minUsd: 10000, cooldownMinutes: 30 }),
      getAges: noAges,
      send,
      minTimestamp: 0,
      nowSec: 1002,
    });
    expect(fired).toBe(3);
    expect(countAlerts(db)).toBe(3);
    // 对立结果那一笔同键近 6 小时没有账本行，所以也不补「加码」。
    expect(send).toHaveBeenCalledTimes(1);
    const msg = send.mock.calls[0][0] as string;
    expect(msg.split("\n")[0]).toBe(
      "🐳 🟢买入 <b>$100,000</b> · Yes 均价 50¢ · 2 笔",
    );
    expect(msg).toContain(
      "⏳ 该钱包本轮在此市场另有 1 笔，冷却 30 分钟内仅入库",
    );
  });

  it("单笔的组旁边有对立结果的成交：备注行同样只数组外的笔数", async () => {
    const db = openDb(":memory:");
    const send = vi.fn().mockResolvedValue(undefined);
    await runAlertCycle({
      db,
      fetchTrades: async () => [
        yes({ transactionHash: "0xs1", timestamp: 1000 }),
        no({ transactionHash: "0xs2", timestamp: 1001 }),
      ],
      conditions: cond({ minUsd: 10000, cooldownMinutes: 30 }),
      getAges: noAges,
      send,
      minTimestamp: 0,
      nowSec: 1001,
    });
    expect(send).toHaveBeenCalledTimes(1);
    const msg = send.mock.calls[0][0] as string;
    expect(msg.split("\n")[0]).toBe("🐳 🟢买入 <b>$50,000</b> · Yes @ 50¢");
    expect(msg).toContain(
      "⏳ 该钱包本轮在此市场另有 1 笔，冷却 30 分钟内仅入库",
    );
  });

  it("验收 3：每笔都不到 5 万、合计超过 5 万，图标是 🐳", async () => {
    const db = openDb(":memory:");
    const send = vi.fn().mockResolvedValue(undefined);
    await runAlertCycle({
      db,
      fetchTrades: async () => [
        usdFill(30_000, { transactionHash: "0xw1" }),
        usdFill(25_000, { transactionHash: "0xw2", timestamp: 1001 }),
      ],
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      send,
      minTimestamp: 0,
    });
    expect((send.mock.calls[0][0] as string).split("\n")[0]).toBe(
      "🐳 🟢买入 <b>$55,000</b> · Yes 均价 50¢ · 2 笔",
    );
  });

  it("多笔的组：占 24h 量按合计算，赛前赛中按首笔判，各行载荷仍按各自那一笔", async () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, ?, 1)",
    ).run("nba-game", "Sports", "NBA");
    const meta = {
      conditionId: "0xgame",
      volume24hr: 100_000,
      liquidity: 50_000,
      endDate: null,
      closed: false,
      category: null,
      feesEnabled: false,
      feeType: null,
      feeSchedule: null,
      umaDisputed: false,
      // 开赛 1970-01-01 00:20 UTC = 1200 秒：首笔在赛前，第二笔在赛中。
      gameStartTime: "1970-01-01 00:20:00+00",
      eventStartTime: null,
      outcomes: ["Yes", "No"],
      clobTokenIds: ["tok-a", "tok-b"],
      outcomePrices: [0.5, 0.5],
    };
    const send = vi.fn().mockResolvedValue(undefined);
    await runAlertCycle({
      db,
      fetchTrades: async () => [
        usdFill(30_000, {
          transactionHash: "0xp1",
          conditionId: "0xgame",
          eventSlug: "nba-game",
          timestamp: 1000,
        }),
        usdFill(20_000, {
          transactionHash: "0xp2",
          conditionId: "0xgame",
          eventSlug: "nba-game",
          timestamp: 1300,
        }),
      ],
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      getMarketMeta: async () => ({ "0xgame": meta }),
      send,
      minTimestamp: 0,
      nowSec: 1310,
    });
    const msg = send.mock.calls[0][0] as string;
    expect(msg).toContain("🏟 赛前 3 分钟 · 开赛 01-01 00:20 UTC");
    expect(msg).toContain("占24h量 50%"); // ($30k + $20k) / $100k
    expect(msg).toContain("polygonscan.com/tx/0xp1");
    const ctxs = (
      db.prepare("SELECT payload FROM alerts ORDER BY id").all() as {
        payload: string;
      }[]
    ).map((r) => JSON.parse(r.payload).marketCtx);
    expect(ctxs.map((c) => c.impact24h)).toEqual([0.3, 0.2]);
    expect(ctxs.map((c) => c.gamePhase.phase)).toEqual(["pregame", "inplay"]);
  });

  it("验收 4：瞬时失败时整组的抢占一起回滚并抛错，下一轮重试只推一条", async () => {
    const db = openDb(":memory:");
    const fills = [
      mk({ transactionHash: "0xr1" }),
      mk({ transactionHash: "0xr2", timestamp: 1001 }),
    ];
    const base = {
      db,
      fetchTrades: async () => fills,
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      minTimestamp: 0,
    };
    await expect(
      runAlertCycle({
        ...base,
        send: vi.fn().mockRejectedValue(new Error("telegram 500")),
      }),
    ).rejects.toThrow("telegram 500");
    expect(seenCount(db)).toBe(0);
    expect(countAlerts(db)).toBe(0);

    const send = vi.fn().mockResolvedValue(undefined);
    expect(await runAlertCycle({ ...base, send })).toBe(2);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0] as string).toContain("· 2 笔");
    expect(countAlerts(db)).toBe(2);
  });

  it("验收 4：永久失败时抢占保留，整组入库，不推，下一轮也不再推", async () => {
    const db = openDb(":memory:");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const fills = [
      mk({ transactionHash: "0xq1" }),
      mk({ transactionHash: "0xq2", timestamp: 1001 }),
    ];
    const send = vi
      .fn()
      .mockRejectedValueOnce(new TelegramPermanentError("tg 400"))
      .mockResolvedValue(undefined);
    const base = {
      db,
      fetchTrades: async () => fills,
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      send,
      minTimestamp: 0,
    };
    expect(await runAlertCycle(base)).toBe(2);
    expect(send).toHaveBeenCalledTimes(1);
    expect(countAlerts(db)).toBe(2);
    expect(seenCount(db)).toBe(2);
    expect(await runAlertCycle(base)).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
    errSpy.mockRestore();
  });

  it("组里有一笔被另一个进程抢走：只推自己抢到的那一笔，那一笔留给对方入库", async () => {
    const db = openDb(":memory:");
    const t1 = mk({ transactionHash: "0xc1", proxyWallet: "0xRACE" });
    const t2 = mk({
      transactionHash: "0xc2",
      proxyWallet: "0xRACE",
      timestamp: 1001,
    });
    const send = vi.fn().mockResolvedValue(undefined);
    const fired = await runAlertCycle({
      db,
      fetchTrades: async () => [t1, t2],
      conditions: cond({ minUsd: 10000, maxAgeDays: 7 }),
      getAges: async () => {
        markSeen(db, dedupKey(t2), t2.timestamp); // 另一个进程先抢到 t2
        return { "0xrace": 1 };
      },
      send,
      minTimestamp: 0,
    });
    expect(fired).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect((send.mock.calls[0][0] as string).split("\n")[0]).toBe(
      "🐳 🟢买入 <b>$50,000</b> · Yes @ 50¢",
    );
    expect(countAlerts(db)).toBe(1);
  });

  it("冷却关着时同轮的一组也只推一条", async () => {
    const db = openDb(":memory:");
    const send = vi.fn().mockResolvedValue(undefined);
    await runAlertCycle({
      db,
      fetchTrades: async () => [
        mk({ transactionHash: "0xn1" }),
        mk({ transactionHash: "0xn2", timestamp: 1001 }),
      ],
      conditions: cond({ minUsd: 10000, cooldownMinutes: 0 }),
      getAges: noAges,
      send,
      minTimestamp: 0,
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0] as string).toContain("· 2 笔");
  });

  it("推送上限按条数算：一组算一条，折叠汇总写成交笔数和组的合计", async () => {
    const db = openDb(":memory:");
    const send = vi.fn().mockResolvedValue(undefined);
    const fills = [
      usdFill(10_500, {
        transactionHash: "0xk1",
        proxyWallet: "0xK1",
        conditionId: "0xk1",
        title: "Market 1",
        timestamp: 1000,
      }),
      usdFill(30_000, {
        transactionHash: "0xk2",
        proxyWallet: "0xK2",
        conditionId: "0xk2",
        title: "Market 2",
        timestamp: 1001,
      }),
      usdFill(30_000, {
        transactionHash: "0xk3",
        proxyWallet: "0xK2",
        conditionId: "0xk2",
        title: "Market 2",
        timestamp: 1002,
      }),
      usdFill(52_000, {
        transactionHash: "0xk4",
        proxyWallet: "0xK3",
        conditionId: "0xk3",
        title: "Market 3",
        timestamp: 1003,
      }),
    ];
    const fired = await runAlertCycle({
      db,
      fetchTrades: async () => fills,
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      send,
      minTimestamp: 0,
      sendMinGapMs: 0,
      maxPushesPerCycle: 2,
    });
    expect(fired).toBe(4);
    expect(countAlerts(db)).toBe(4);
    const sent = sentTexts(send);
    // 第一组 1 笔、第二组 2 笔各占一条，第三组折进汇总。
    expect(sent).toHaveLength(3);
    expect(sent[1].split("\n")[0]).toBe(
      "🐳 🟢买入 <b>$60,000</b> · Yes 均价 50¢ · 2 笔",
    );
    expect(sent[2]).toBe(
      "📦 本轮另有 1 笔 ≥$10,000 成交，最大 $52,000（Market 3），明细已全部入库",
    );
  });

  it("折叠汇总里的笔数按成交笔数写，最大金额按组的合计写", async () => {
    const db = openDb(":memory:");
    const send = vi.fn().mockResolvedValue(undefined);
    const fills = [
      usdFill(10_500, {
        transactionHash: "0xf1",
        proxyWallet: "0xF1",
        conditionId: "0xf1",
        title: "Market 1",
      }),
      usdFill(30_000, {
        transactionHash: "0xf2",
        proxyWallet: "0xF2",
        conditionId: "0xf2",
        title: "Market 2",
        timestamp: 1001,
      }),
      usdFill(30_000, {
        transactionHash: "0xf3",
        proxyWallet: "0xF2",
        conditionId: "0xf2",
        title: "Market 2",
        timestamp: 1002,
      }),
      usdFill(52_000, {
        transactionHash: "0xf4",
        proxyWallet: "0xF3",
        conditionId: "0xf3",
        title: "Market 3",
        timestamp: 1003,
      }),
    ];
    await runAlertCycle({
      db,
      fetchTrades: async () => fills,
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      send,
      minTimestamp: 0,
      sendMinGapMs: 0,
      maxPushesPerCycle: 1,
    });
    const sent = sentTexts(send);
    expect(sent).toHaveLength(2);
    // 折进去的是 2 笔的一组（$60,000）和 1 笔的一组（$52,000）：共 3 笔，最大按组的合计。
    expect(sent[1]).toBe(
      "📦 本轮另有 3 笔 ≥$10,000 成交，最大 $60,000（Market 2），明细已全部入库",
    );
  });

  describe("S2 冷却期内的加码", () => {
    // 第 1 轮推一笔，第 2 轮（10 分钟后）同键的一组被冷却压住。
    const twoCycles = async (
      first: Trade[],
      second: Trade[],
      over: Partial<AlertConditions> = {},
      extra: {
        maxPushesPerCycle?: number;
        send?: SendMock;
      } = {},
    ) => {
      const db = openDb(":memory:");
      const send = extra.send ?? vi.fn().mockResolvedValue(undefined);
      const base = {
        db,
        conditions: cond({ minUsd: 10000, cooldownMinutes: 30, ...over }),
        getAges: noAges,
        send,
        minTimestamp: 0,
        sendMinGapMs: 0,
        maxPushesPerCycle: extra.maxPushesPerCycle,
      };
      await runAlertCycle({
        ...base,
        fetchTrades: async () => first,
        nowSec: 1000,
      });
      const fired = await runAlertCycle({
        ...base,
        fetchTrades: async () => second,
        nowSec: 1600,
      });
      return { db, send, fired };
    };

    it("验收 5：累计从 1.2 万到 2.7 万，推一条「加码」，加号后面是 1.5 万，累计写 2.7 万", async () => {
      const { db, send, fired } = await twoCycles(
        [usdFill(12_000, { transactionHash: "0xd1", timestamp: 1000 })],
        [usdFill(15_000, { transactionHash: "0xd2", timestamp: 1600 })],
      );
      expect(fired).toBe(1);
      expect(countAlerts(db)).toBe(2);
      expect(send).toHaveBeenCalledTimes(2);
      expect(send.mock.calls[1][0]).toBe(
        "💰 🟢加码 <b>+$15,000</b> · 近 6 小时累计 $27,000\n" +
          "<b>Market</b> · Yes 均价 50¢\n" +
          "距上一笔 10 分钟\n\n" +
          '🔗 <a href="https://polymarket.com/profile/0xWALLET">0xWALL…LLET</a> · ' +
          '<a href="https://polymarket.com/event/event">市场</a> · ' +
          '<a href="https://polygonscan.com/tx/0xd2">tx</a>',
      );
    });

    it("「加码」的均价和图标按累计算，聪明钱带 🏆，多笔的组加号后面是组的合计", async () => {
      const db = openDb(":memory:");
      const send = vi.fn().mockResolvedValue(undefined);
      const base = {
        db,
        conditions: cond({ minUsd: 10000, cooldownMinutes: 30 }),
        getAges: noAges,
        getSmart: () => ({ "0xwallet": { score: 70 } }),
        send,
        minTimestamp: 0,
        sendMinGapMs: 0,
        publicUrl: "https://ww.example",
      };
      // 第 1 轮：$58,500（117,000 份 @ 50¢）。
      await runAlertCycle({
        ...base,
        fetchTrades: async () => [
          mk({ transactionHash: "0xe1", size: 117_000, price: 0.5 }),
        ],
        nowSec: 1000,
      });
      // 第 2 轮，26 分钟后：两笔共 $143,640（189,000 份）。
      await runAlertCycle({
        ...base,
        fetchTrades: async () => [
          mk({
            transactionHash: "0xe2",
            size: 100_000,
            price: 0.76,
            timestamp: 2560,
          }),
          mk({
            transactionHash: "0xe3",
            size: 89_000,
            price: 0.76,
            timestamp: 2561,
          }),
        ],
        nowSec: 2561,
      });
      expect(send).toHaveBeenCalledTimes(2);
      // 累计 $202,140 / 306,000 份 = 66.1¢。
      expect(send.mock.calls[1][0]).toBe(
        "🐳 🏆 🟢加码 <b>+$143,640</b> · 近 6 小时累计 $202,140\n" +
          "<b>Market</b> · Yes 均价 66.1¢\n" +
          "距上一笔 26 分钟\n\n" +
          '🔗 <a href="https://ww.example/market/0xc">🎯 信号卡</a> · ' +
          '<a href="https://ww.example/wallet/0xwallet">0xWALL…LLET</a> · ' +
          '<a href="https://polymarket.com/event/event">市场</a> · ' +
          '<a href="https://polygonscan.com/tx/0xe2">tx</a>',
      );
    });

    it("验收 5：累计从 2.4 万到 2.6 万，不推", async () => {
      const { send, fired } = await twoCycles(
        [usdFill(24_000, { transactionHash: "0xh1", timestamp: 1000 })],
        [usdFill(2_000, { transactionHash: "0xh2", timestamp: 1600 })],
        { minUsd: 1000 },
      );
      expect(fired).toBe(1);
      expect(send).toHaveBeenCalledTimes(1);
    });

    it("验收 5：同键近 6 小时没有账本行，不推（冷却是对立结果触发的）", async () => {
      const { db, send } = await twoCycles(
        [usdFill(12_000, { transactionHash: "0xi1", timestamp: 1000 })],
        [
          no({
            transactionHash: "0xi2",
            size: 80_000,
            price: 0.5,
            timestamp: 1600,
          }),
        ],
      );
      expect(countAlerts(db)).toBe(2);
      expect(send).toHaveBeenCalledTimes(1);
    });

    it("同键的账本行超过 6 小时就不算：只有更早的行时，不推", async () => {
      const db = openDb(":memory:");
      const send = vi.fn().mockResolvedValue(undefined);
      // 6 小时零 1 秒之前的一行，加上冷却里的一行（不同结果，只为触发冷却）。
      recordRow(db, usdFill(12_000, { transactionHash: "0xold" }), 1000);
      recordRow(
        db,
        no({ transactionHash: "0xcool", size: 24_000 }),
        1000 + 6 * 3600 - 60,
      );
      await runAlertCycle({
        db,
        fetchTrades: async () => [
          usdFill(15_000, {
            transactionHash: "0xnew",
            timestamp: 1001 + 6 * 3600,
          }),
        ],
        conditions: cond({ minUsd: 10000, cooldownMinutes: 30 }),
        getAges: noAges,
        send,
        minTimestamp: 0,
        nowSec: 1001 + 6 * 3600,
      });
      expect(countAlerts(db)).toBe(3);
      expect(send).not.toHaveBeenCalled();
    });

    it("验收 6：冷却关闭时不会出现「加码」", async () => {
      const { send } = await twoCycles(
        [usdFill(12_000, { transactionHash: "0xj1", timestamp: 1000 })],
        [usdFill(15_000, { transactionHash: "0xj2", timestamp: 1600 })],
        { cooldownMinutes: 0 },
      );
      const sent = sentTexts(send);
      expect(sent).toHaveLength(2);
      expect(sent.some((m) => m.includes("加码"))).toBe(false);
      expect(sent[1].split("\n")[0]).toBe(
        "💰 🟢买入 <b>$15,000</b> · Yes @ 50¢",
      );
    });

    it("验收 6：没有推送函数时只入库，也没有「加码」", async () => {
      const db = openDb(":memory:");
      const base = {
        db,
        conditions: cond({ minUsd: 10000, cooldownMinutes: 30 }),
        getAges: noAges,
        minTimestamp: 0,
      };
      await runAlertCycle({
        ...base,
        fetchTrades: async () => [usdFill(12_000, { transactionHash: "0xu1" })],
        nowSec: 1000,
      });
      expect(
        await runAlertCycle({
          ...base,
          fetchTrades: async () => [
            usdFill(15_000, { transactionHash: "0xu2", timestamp: 1600 }),
          ],
          nowSec: 1600,
        }),
      ).toBe(1);
      expect(countAlerts(db)).toBe(2);
    });

    it("验收 8：账本里同一秒的 6 万和 3 万按一步重放，之后被压住的 1.2 万不推「加码」", async () => {
      const { db, send } = await twoCycles(
        [
          usdFill(60_000, { transactionHash: "0xm1", timestamp: 1000 }),
          usdFill(30_000, { transactionHash: "0xm2", timestamp: 1000 }),
        ],
        [usdFill(12_000, { transactionHash: "0xm3", timestamp: 1600 })],
      );
      expect(countAlerts(db)).toBe(3);
      expect(send).toHaveBeenCalledTimes(1); // 只有第 1 轮那一条
    });

    it("账本里的 6 万和 3 万不在同一秒：按两步重放，已知停在 6 万，1.2 万之后补一条「加码」", async () => {
      // 推算的已知金额偏小时会多补一条，这是规格里写明的取舍；消息里的金额仍然取自账本。
      const { send } = await twoCycles(
        [
          usdFill(60_000, { transactionHash: "0xm1", timestamp: 1000 }),
          usdFill(30_000, { transactionHash: "0xm2", timestamp: 1001 }),
        ],
        [usdFill(12_000, { transactionHash: "0xm3", timestamp: 1600 })],
      );
      expect(send).toHaveBeenCalledTimes(2);
      expect((send.mock.calls[1][0] as string).split("\n")[0]).toBe(
        "🐳 🟢加码 <b>+$12,000</b> · 近 6 小时累计 $102,000",
      );
    });

    it("验收 8：卖出的组补发时写「继续卖出」", async () => {
      const { send } = await twoCycles(
        [
          usdFill(12_000, {
            transactionHash: "0xv1",
            side: "SELL",
            timestamp: 1000,
          }),
        ],
        [
          usdFill(15_000, {
            transactionHash: "0xv2",
            side: "SELL",
            timestamp: 1600,
          }),
        ],
      );
      expect(send).toHaveBeenCalledTimes(2);
      expect((send.mock.calls[1][0] as string).split("\n")[0]).toBe(
        "💰 🔴继续卖出 <b>+$15,000</b> · 近 6 小时累计 $27,000",
      );
    });

    it("买入和卖出各算各的键：之前的买入不会让卖出补「加码」", async () => {
      const { send } = await twoCycles(
        [usdFill(12_000, { transactionHash: "0xx1", timestamp: 1000 })],
        [
          usdFill(15_000, {
            transactionHash: "0xx2",
            side: "SELL",
            timestamp: 1600,
          }),
        ],
      );
      expect(send).toHaveBeenCalledTimes(1);
    });

    it("「加码」占推送条数：条数用完时不发，也不进折叠汇总", async () => {
      const send = vi.fn().mockResolvedValue(undefined);
      const { db } = await twoCycles(
        [usdFill(12_000, { transactionHash: "0xy1", timestamp: 1000 })],
        [
          // 另一个钱包先占掉这一轮唯一的一条
          usdFill(20_000, {
            transactionHash: "0xy0",
            proxyWallet: "0xOTHER",
            conditionId: "0xother",
            timestamp: 1599,
          }),
          usdFill(15_000, { transactionHash: "0xy2", timestamp: 1600 }),
        ],
        {},
        { maxPushesPerCycle: 1, send },
      );
      const sent = sentTexts(send);
      expect(sent).toHaveLength(2); // 第 1 轮一条，第 2 轮另一个钱包一条
      expect(sent.some((m) => m.includes("加码"))).toBe(false);
      expect(sent.some((m) => m.includes("📦"))).toBe(false);
      expect(countAlerts(db)).toBe(3);
    });

    it("「加码」占一条推送：之后的组按剩下的条数推，超出的折叠", async () => {
      const send = vi.fn().mockResolvedValue(undefined);
      await twoCycles(
        [usdFill(12_000, { transactionHash: "0xz1", timestamp: 1000 })],
        [
          usdFill(15_000, { transactionHash: "0xz2", timestamp: 1600 }),
          usdFill(20_000, {
            transactionHash: "0xz3",
            proxyWallet: "0xB",
            conditionId: "0xb",
            title: "Market B",
            timestamp: 1601,
          }),
          usdFill(21_000, {
            transactionHash: "0xz4",
            proxyWallet: "0xC",
            conditionId: "0xc3",
            title: "Market C",
            timestamp: 1602,
          }),
        ],
        {},
        { maxPushesPerCycle: 2, send },
      );
      const sent = sentTexts(send).slice(1); // 去掉第 1 轮
      expect(sent.map((m) => m.split("\n")[0])).toEqual([
        "💰 🟢加码 <b>+$15,000</b> · 近 6 小时累计 $27,000",
        "💰 🟢买入 <b>$20,000</b> · Yes @ 50¢",
        "📦 本轮另有 1 笔 ≥$10,000 成交，最大 $21,000（Market C），明细已全部入库",
      ]);
    });

    it("加码判定读账本出错：只记日志，这一组照常入库、标成已见，不抛错", async () => {
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const db = openDb(":memory:");
      const send = vi.fn().mockResolvedValue(undefined);
      const base = {
        db,
        conditions: cond({ minUsd: 10000, cooldownMinutes: 30 }),
        getAges: noAges,
        send,
        minTimestamp: 0,
        sendMinGapMs: 0,
      };
      await runAlertCycle({
        ...base,
        fetchTrades: async () => [
          usdFill(12_000, { transactionHash: "0xb1", timestamp: 1000 }),
        ],
        nowSec: 1000,
      });
      // 第 2 轮：只让加码那条账本查询抛错，其余语句照常。
      const realPrepare = db.prepare.bind(db);
      const spy = vi.spyOn(db, "prepare").mockImplementation(((sql: string) =>
        sql.includes("'$.asset'")
          ? ({
              all: () => {
                throw new Error("SQLITE_IOERR");
              },
            } as unknown as ReturnType<typeof realPrepare>)
          : realPrepare(sql)) as typeof db.prepare);
      const second = [
        usdFill(15_000, { transactionHash: "0xb2", timestamp: 1600 }),
        usdFill(16_000, { transactionHash: "0xb3", timestamp: 1601 }),
      ];
      const fired = await runAlertCycle({
        ...base,
        fetchTrades: async () => second,
        nowSec: 1601,
      });
      spy.mockRestore();
      expect(fired).toBe(2);
      expect(countAlerts(db)).toBe(3);
      expect(seenCount(db)).toBe(3);
      expect(send).toHaveBeenCalledTimes(1); // 只有第 1 轮那一条
      expect(errSpy).toHaveBeenCalledWith(
        expect.stringContaining("加码 check failed"),
        expect.anything(),
      );
      errSpy.mockRestore();
    });

    it("「加码」发送失败只记日志：不抛错，不回滚入库和已见", async () => {
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const send = vi
        .fn()
        .mockResolvedValueOnce(undefined) // 第 1 轮的首推
        .mockRejectedValueOnce(new Error("telegram 500")); // 加码
      const { db, fired } = await twoCycles(
        [usdFill(12_000, { transactionHash: "0xt1", timestamp: 1000 })],
        [usdFill(15_000, { transactionHash: "0xt2", timestamp: 1600 })],
        {},
        { send },
      );
      expect(fired).toBe(1);
      expect(countAlerts(db)).toBe(2);
      expect(seenCount(db)).toBe(2);
      expect(errSpy).toHaveBeenCalledWith(
        expect.stringContaining("加码 send failed"),
        expect.anything(),
      );
      errSpy.mockRestore();
    });
  });

  it("验收 7：一轮只有单笔成交时，推送文案和改动前逐字相同（P2 起市场标题下多一行回报行）", async () => {
    // 期望值是改动前的主干（1b17307 之后的 main）对同一输入的输出，P2 在市场
    // 标题下加了回报行（这个市场不收手续费），其余逐字不变。
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, ?, 1)",
    ).run("nba-game", "Sports", "NBA");
    const send = vi.fn().mockResolvedValue(undefined);
    await runAlertCycle({
      db,
      fetchTrades: async () => [
        mk({
          eventSlug: "nba-game",
          conditionId: "0xgame",
          size: 60000,
          price: 0.55,
        }),
      ],
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      getSmart: () => ({
        "0xwallet": { score: 82, winRate: 0.68, netPnl: 1_200_000 },
      }),
      getMarketMeta: async () => ({
        "0xgame": {
          conditionId: "0xgame",
          volume24hr: 400_000,
          liquidity: 50_000,
          endDate: null,
          closed: false,
          category: null,
          feesEnabled: false,
          feeType: null,
          feeSchedule: null,
          umaDisputed: false,
          gameStartTime: "1970-01-01 00:20:00+00",
          eventStartTime: null,
          outcomes: ["Yes", "No"],
          clobTokenIds: ["tok-a", "tok-b"],
          outcomePrices: [0.5, 0.5],
        },
      }),
      send,
      minTimestamp: 0,
      nowSec: 1010,
      publicUrl: "https://ww.example",
    });
    expect(send.mock.calls[0][0]).toBe(
      "💰 🏆 🟢买入 <b>$33,000</b> · Yes @ 55¢\n<b>Market</b>\n" +
        "投入 $33,000 → 若中净赚 $27,000（+82%）\n\n" +
        "🏆 聪明钱 82分 · 胜率68% · 盈$1.2M\n\n" +
        "🏟 赛前 3 分钟 · 开赛 01-01 00:20 UTC\n" +
        "占24h量 8.3% · 流动性 $50K\n\n" +
        '🔗 <a href="https://ww.example/market/0xgame">🎯 信号卡</a> · ' +
        '<a href="https://ww.example/wallet/0xwallet">0xWALL…LLET</a> · ' +
        '<a href="https://polymarket.com/event/nba-game">市场</a> · ' +
        '<a href="https://polygonscan.com/tx/0xtx">tx</a>',
    );
  });
});

describe("S3 回报换算和成交距今（P2）", () => {
  // 推送时刻 = nowSec 加上这一轮开始后真实过去的秒数。冻住 Date，让它只在
  // 测试显式推进（限速等待）时才走。
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const meta = (over: Partial<MarketMeta> = {}): MarketMeta => ({
    conditionId: "0xc",
    volume24hr: null,
    liquidity: null,
    endDate: null,
    closed: false,
    category: null,
    outcomes: ["Yes", "No"],
    outcomePrices: [0.5, 0.5],
    clobTokenIds: ["asset1", "asset2"],
    feesEnabled: false,
    feeType: null,
    feeSchedule: null,
    umaDisputed: false,
    gameStartTime: null,
    eventStartTime: null,
    ...over,
  });
  const sched = { exponent: 1, rate: 0.05, takerOnly: true, rebateRate: 0.2 };

  // 跑一轮，返回推出去的文本。meta：undefined = 不配市场资料，null = 查不到。
  async function pushes(
    trades: Trade[],
    opts: {
      nowSec: number;
      meta?: MarketMeta | null;
      getMarketMeta?: (cids: string[]) => Promise<Record<string, MarketMeta>>;
      sendMinGapMs?: number;
      sleep?: (ms: number) => Promise<void>;
    },
  ): Promise<string[]> {
    const db = openDb(":memory:");
    const send = vi.fn().mockResolvedValue(undefined);
    const m = opts.meta;
    await runAlertCycle({
      db,
      fetchTrades: async () => trades,
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      getMarketMeta:
        opts.getMarketMeta ??
        (m === undefined
          ? undefined
          : async (): Promise<Record<string, MarketMeta>> =>
              m ? { "0xc": m } : {}),
      send,
      minTimestamp: 0,
      nowSec: opts.nowSec,
      sendMinGapMs: opts.sendMinGapMs ?? 0,
      sleep: opts.sleep,
    });
    return send.mock.calls.map((c) => c[0] as string);
  }
  const lines = (html: string) => html.split("\n");

  it("验收 1：57¢ 买入 $147,933、不收手续费的市场，回报行紧跟市场标题", async () => {
    const [html] = await pushes([mk({ size: 259_531, price: 0.57 })], {
      nowSec: 1000,
      meta: meta(),
    });
    expect(lines(html).slice(0, 3)).toEqual([
      "🐳 🟢买入 <b>$147,933</b> · Yes @ 57¢",
      "<b>Market</b>",
      "投入 $147,933 → 若中净赚 $111,598（+75%）",
    ]);
  });

  it("验收 2：收手续费且费率表已知，同轮合计的手续费按每笔的价格算再相加", async () => {
    // 40¢ 买 $20,000、60¢ 买 $30,000：手续费 20,000 × 0.05 × 0.6 = 600，
    // 30,000 × 0.05 × 0.4 = 600。净赚 = 100,000 份 − 50,000 − 1,200。
    const [html] = await pushes(
      [
        mk({ transactionHash: "0xf1", size: 50_000, price: 0.4 }),
        mk({ transactionHash: "0xf2", size: 50_000, price: 0.6 }),
      ],
      { nowSec: 1000, meta: meta({ feesEnabled: true, feeSchedule: sched }) },
    );
    expect(lines(html).slice(0, 3)).toEqual([
      "🐳 🟢买入 <b>$50,000</b> · Yes 均价 50¢ · 2 笔",
      "<b>Market</b>",
      "投入 $50,000 → 若中净赚 $48,800（+98%）",
    ]);
  });

  it("验收 3：费率资料缺失时照写，行尾有「未计手续费」", async () => {
    const fill = [mk({ size: 100_000, price: 0.5 })];
    const want = "投入 $50,000 → 若中净赚 $50,000（+100%）· 未计手续费";
    // 收手续费但费率表取不到。
    const [a] = await pushes(fill, {
      nowSec: 1000,
      meta: meta({ feesEnabled: true, feeSchedule: null }),
    });
    expect(lines(a)[2]).toBe(want);
    // 市场资料没查到。
    const [b] = await pushes(fill, { nowSec: 1000, meta: null });
    expect(lines(b)[2]).toBe(want);
    // 市场资料查询出错（这一轮照常推）。
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const [c] = await pushes(fill, {
      nowSec: 1000,
      getMarketMeta: async () => {
        throw new Error("gamma down");
      },
    });
    warn.mockRestore();
    expect(lines(c)[2]).toBe(want);
    // 没有配市场资料。
    const [d] = await pushes(fill, { nowSec: 1000 });
    expect(lines(d)[2]).toBe(want);
  });

  it("验收 4：卖出没有回报行；95¢ 买入的回报率写一位小数", async () => {
    const [sell] = await pushes([mk({ side: "SELL" })], {
      nowSec: 1000,
      meta: meta(),
    });
    expect(sell).not.toContain("投入");
    expect(sell).not.toContain("若中净赚");
    const [buy] = await pushes([mk({ size: 20_000, price: 0.95 })], {
      nowSec: 1000,
      meta: meta(),
    });
    expect(lines(buy)[2]).toBe("投入 $19,000 → 若中净赚 $1,000（+5.3%）");
  });

  it("验收 5：推送离成交 3 分钟写「成交于 3 分钟前」，单独成段；不超过 60 秒不写", async () => {
    const late = await pushes([mk({ timestamp: 1000 })], {
      nowSec: 1180,
      meta: meta(),
    });
    const blocks = late[0].split("\n\n");
    // 第一段（标题、回报行），成交距今，链接。
    expect(blocks).toHaveLength(3);
    expect(blocks[1]).toBe("成交于 3 分钟前");
    expect(blocks[2].startsWith("🔗 ")).toBe(true);

    const onTime = await pushes([mk({ timestamp: 1000 })], {
      nowSec: 1060,
      meta: meta(),
    });
    expect(onTime[0]).not.toContain("成交于");
  });

  it("同轮合计按末笔成交算成交距今", async () => {
    // 首笔 10 分钟前、末笔 3 分钟前：写 3 分钟。
    const [html] = await pushes(
      [
        mk({ transactionHash: "0xl1", timestamp: 1000 }),
        mk({ transactionHash: "0xl2", timestamp: 1420 }),
      ],
      { nowSec: 1600, meta: meta() },
    );
    expect(html).toContain("· 2 笔");
    expect(html).toContain("\n\n成交于 3 分钟前\n\n");
    expect(html).not.toContain("10 分钟");
  });

  it("限速排队的等待也算进成交距今：消息在等完之后才写", async () => {
    // 两个钱包各一笔，都在 30 秒前成交；两条推送之间要等 45 秒。
    const sleep = vi.fn(async (ms: number) => {
      vi.setSystemTime(Date.now() + ms);
    });
    const sent = await pushes(
      [
        mk({ transactionHash: "0xq1", proxyWallet: "0xA", timestamp: 1000 }),
        mk({ transactionHash: "0xq2", proxyWallet: "0xB", timestamp: 1000 }),
      ],
      { nowSec: 1030, meta: meta(), sendMinGapMs: 45_000, sleep },
    );
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(2);
    expect(sent[0]).not.toContain("成交于"); // 30 秒
    expect(sent[1]).toContain("\n\n成交于 1 分钟前\n\n"); // 30 + 45 = 75 秒
  });
});

describe("S4 胜率带场数、S5 新钱包（P3）", () => {
  const smartOf = () => ({
    "0xwallet": { score: 82, winRate: 0.68, netPnl: 1_200_000 },
  });
  const statsRow = (
    db: ReturnType<typeof openDb>,
    r: {
      win_rate: number | null;
      settled_count: number;
      truncated?: number;
      markets_traded?: number | null;
    },
  ) =>
    db
      .prepare(
        "INSERT INTO wallet_stats (wallet, win_rate, settled_count, truncated, markets_traded, fetched_at) VALUES ('0xwallet', ?, ?, ?, ?, 1)",
      )
      .run(
        r.win_rate,
        r.settled_count,
        r.truncated ?? 0,
        r.markets_traded ?? null,
      );
  // 资质段（第二段）的文本。
  const cred = (html: string) => html.split("\n\n")[1];
  const flush = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };

  it.each([
    [
      "41 场",
      { win_rate: 0.68, settled_count: 41 },
      "🏆 聪明钱 82分 · 胜率68%（41 场）· 盈$1.2M",
    ],
    [
      "3 场",
      { win_rate: 0.67, settled_count: 3 },
      "🏆 聪明钱 82分 · 胜率样本不足（3 场）· 盈$1.2M",
    ],
    [
      "截断",
      { win_rate: null, settled_count: 1000, truncated: 1 },
      "🏆 聪明钱 82分 · 已结算 1,000+ 场 · 盈$1.2M",
    ],
    ["没有这一行", null, "🏆 聪明钱 82分 · 胜率68% · 盈$1.2M"],
  ])("验收 1：%s", async (_name, row, want) => {
    const db = openDb(":memory:");
    if (row) statsRow(db, row);
    const send = vi.fn().mockResolvedValue(undefined);
    await runAlertCycle({
      db,
      fetchTrades: async () => [mk()],
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      getSmart: smartOf,
      send,
      minTimestamp: 0,
      nowSec: 1000,
    });
    expect(cred(send.mock.calls[0][0])).toBe(want);
  });

  it("读 wallet_stats 出错：标签和改动前一样，照常推送", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = openDb(":memory:");
    statsRow(db, { win_rate: 0.68, settled_count: 41 });
    const realPrepare = db.prepare.bind(db);
    const spy = vi.spyOn(db, "prepare").mockImplementation(((sql: string) => {
      if (sql.includes("FROM wallet_stats")) throw new Error("SQLITE_IOERR");
      return realPrepare(sql);
    }) as typeof db.prepare);
    const send = vi.fn().mockResolvedValue(undefined);
    const fired = await runAlertCycle({
      db,
      fetchTrades: async () => [mk()],
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      getSmart: smartOf,
      send,
      minTimestamp: 0,
      nowSec: 1000,
    });
    spy.mockRestore();
    warn.mockRestore();
    expect(fired).toBe(1);
    expect(cred(send.mock.calls[0][0])).toBe(
      "🏆 聪明钱 82分 · 胜率68% · 盈$1.2M",
    );
  });

  it("验收 2：年龄 3 天写新钱包行，31 天不写", async () => {
    const run = async (days: number) => {
      const db = openDb(":memory:");
      const send = vi.fn().mockResolvedValue(undefined);
      await runAlertCycle({
        db,
        fetchTrades: async () => [mk()],
        conditions: cond({ minUsd: 10000 }),
        getAges: async (ws) => ({ [ws[0]]: days }),
        send,
        minTimestamp: 0,
        nowSec: 1000,
      });
      return send.mock.calls[0][0] as string;
    };
    expect(cred(await run(3))).toBe("🆕 新钱包 · 首笔成交 3 天前");
    expect(await run(31)).not.toContain("🆕");
  });

  describe("验收 2：查询超时", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("年龄查询一直不返回：推送只等 1.5 秒，不带新钱包行", async () => {
      const db = openDb(":memory:");
      const send = vi.fn().mockResolvedValue(undefined);
      const getAges = vi.fn(
        () => new Promise<Record<string, number | null>>(() => {}),
      );
      const run = runAlertCycle({
        db,
        fetchTrades: async () => [mk()],
        conditions: cond({ minUsd: 10000 }),
        getAges,
        send,
        minTimestamp: 0,
        nowSec: 1000,
      });
      await flush();
      expect(getAges).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1499);
      expect(send).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(await run).toBe(1);
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0][0]).not.toContain("🆕");
    });
  });

  it("年龄查询出错：不带新钱包行，照常推送", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = openDb(":memory:");
    const send = vi.fn().mockResolvedValue(undefined);
    const fired = await runAlertCycle({
      db,
      fetchTrades: async () => [mk()],
      conditions: cond({ minUsd: 10000 }),
      getAges: async () => {
        throw new Error("activity 503");
      },
      send,
      minTimestamp: 0,
      nowSec: 1000,
    });
    expect(fired).toBe(1);
    expect(send.mock.calls[0][0]).not.toContain("🆕");
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("age lookup for the 🆕 line failed"),
      expect.anything(),
    );
    warn.mockRestore();
  });

  it("验收 3：没有年龄条件时，只查本轮要推送的钱包，每个钱包一轮只查一次", async () => {
    const db = openDb(":memory:");
    // B 在冷却期内推过 $250k：这一轮的 $50k 只入库，不推（也不够补「加码」），
    // 不查年龄。
    recordRow(
      db,
      mk({
        transactionHash: "0xold",
        proxyWallet: "0xBBB",
        size: 500_000,
        timestamp: 900,
      }),
      900,
    );
    const send = vi.fn().mockResolvedValue(undefined);
    const getAges = vi.fn(
      async (ws: string[]): Promise<Record<string, number | null>> =>
        Object.fromEntries(ws.map((w) => [w, 100])),
    );
    await runAlertCycle({
      db,
      fetchTrades: async () => [
        mk({ transactionHash: "0xa", proxyWallet: "0xAAA" }),
        mk({ transactionHash: "0xb", proxyWallet: "0xBBB" }),
        // C 在两个市场各推一条。
        mk({ transactionHash: "0xc1", proxyWallet: "0xCCC" }),
        mk({
          transactionHash: "0xc2",
          proxyWallet: "0xCCC",
          conditionId: "0xd",
          asset: "asset9",
        }),
      ],
      conditions: cond({ minUsd: 10000, cooldownMinutes: 30 }),
      getAges,
      send,
      minTimestamp: 0,
      nowSec: 1000,
      sendMinGapMs: 0,
    });
    expect(send).toHaveBeenCalledTimes(3);
    const asked = getAges.mock.calls.flatMap((c) => c[0]);
    expect(asked).toEqual(["0xaaa", "0xccc"]);
  });

  it("设了年龄条件时直接用条件查到的年龄，不再查第二次", async () => {
    const db = openDb(":memory:");
    const send = vi.fn().mockResolvedValue(undefined);
    const getAges = vi.fn(
      async (): Promise<Record<string, number | null>> => ({ "0xwallet": 3 }),
    );
    await runAlertCycle({
      db,
      fetchTrades: async () => [mk()],
      conditions: cond({ minUsd: 10000, maxAgeDays: 7 }),
      getAges,
      send,
      minTimestamp: 0,
      nowSec: 1000,
    });
    expect(getAges).toHaveBeenCalledTimes(1);
    expect(cred(send.mock.calls[0][0])).toBe("🆕 新钱包 · 首笔成交 3 天前");
  });

  it("被冷却压住的组和超过推送上限折叠的组都不查年龄", async () => {
    const db = openDb(":memory:");
    const send = vi.fn().mockResolvedValue(undefined);
    const getAges = vi.fn(
      async (ws: string[]): Promise<Record<string, number | null>> =>
        Object.fromEntries(ws.map((w) => [w, 100])),
    );
    await runAlertCycle({
      db,
      fetchTrades: async () => [
        mk({ transactionHash: "0x1", proxyWallet: "0xW1" }),
        mk({ transactionHash: "0x2", proxyWallet: "0xW2" }),
        mk({ transactionHash: "0x3", proxyWallet: "0xW3" }),
      ],
      conditions: cond({ minUsd: 10000 }),
      getAges,
      send,
      minTimestamp: 0,
      nowSec: 1000,
      maxPushesPerCycle: 1,
      sendMinGapMs: 0,
    });
    // 一条推送加一条折叠汇总；只查了推出去的那个钱包。
    expect(send).toHaveBeenCalledTimes(2);
    expect(getAges.mock.calls.flatMap((c) => c[0])).toEqual(["0xw1"]);
  });
});

// A ledger row exactly as runAlertCycle writes it (type large, trade time as
// created_at), for tests that need rows outside the cycle under test.
function recordRow(db: ReturnType<typeof openDb>, t: Trade, createdAt: number) {
  db.prepare(
    "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)",
  ).run(dedupKey(t), JSON.stringify({ ...t, params: cond() }), createdAt);
}

describe("S14 名单外钱包的质量行（P12，逐笔路径只读库）", () => {
  const statsRow = (
    db: ReturnType<typeof openDb>,
    r: {
      win_rate: number | null;
      settled_count: number;
      truncated?: number;
      markets_traded?: number | null;
      realized_pnl?: number | null;
    },
  ) =>
    db
      .prepare(
        "INSERT INTO wallet_stats (wallet, win_rate, settled_count, truncated, markets_traded, realized_pnl, fetched_at) VALUES ('0xwallet', ?, ?, ?, ?, ?, 1)",
      )
      .run(
        r.win_rate,
        r.settled_count,
        r.truncated ?? 0,
        r.markets_traded ?? null,
        r.realized_pnl ?? null,
      );
  const pushOne = async (
    db: ReturnType<typeof openDb>,
    getSmart?: (ws: string[]) => Record<string, { score: number }>,
  ) => {
    const send = vi.fn().mockResolvedValue(undefined);
    await runAlertCycle({
      db,
      fetchTrades: async () => [mk()],
      conditions: cond({ minUsd: 10000 }),
      getAges: noAges,
      getSmart,
      send,
      minTimestamp: 0,
      nowSec: 1000,
    });
    expect(send).toHaveBeenCalledTimes(1);
    return send.mock.calls[0][0] as string;
  };
  const cred = (html: string) => html.split("\n\n")[1];

  it("验收 1：库里有战绩的名单外钱包，推送就带「钱包战绩 · …」", async () => {
    const db = openDb(":memory:");
    statsRow(db, { win_rate: 0.64, settled_count: 36, realized_pnl: 32_700 });
    expect(cred(await pushOne(db))).toBe(
      "钱包战绩 · 胜率 64%（36 场）· 盈 $32.7K",
    );
  });

  it("验收 4：名单内的钱包不出现这一行；做过 1,240 个市场的钱包出现做市嫌疑行（名单内外都有）", async () => {
    const db = openDb(":memory:");
    statsRow(db, { win_rate: 0.64, settled_count: 36, realized_pnl: 32_700 });
    const smart = () => ({ "0xwallet": { score: 82 } });
    expect(cred(await pushOne(db, smart))).toBe(
      "🏆 聪明钱 82分 · 胜率64%（36 场）",
    );

    // 同一笔成交在一个库里只推一次，名单内外各用一个库。
    const mmDb = () => {
      const d = openDb(":memory:");
      statsRow(d, {
        win_rate: null,
        settled_count: 0,
        markets_traded: 1240,
        realized_pnl: -5_100,
      });
      return d;
    };
    expect(cred(await pushOne(mmDb()))).toBe(
      "钱包战绩 · 亏 $5.1K\n做过 1,240 个市场，疑似做市",
    );
    expect(cred(await pushOne(mmDb(), smart))).toBe(
      "🏆 聪明钱 82分\n做过 1,240 个市场，疑似做市",
    );
  });

  it("库里没有这一行：不写，也不去上游查（逐笔路径只读库）", async () => {
    const db = openDb(":memory:");
    const html = await pushOne(db);
    expect(html).not.toContain("钱包战绩");
    expect(html).not.toContain("未知");
    // 资质段整段没有：第二段直接是链接段。
    expect(cred(html)).toMatch(/^🔗/);
  });

  it("读 wallet_stats 出错：不写这两行，照常推送", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = openDb(":memory:");
    statsRow(db, { win_rate: 0.64, settled_count: 36, realized_pnl: 32_700 });
    const realPrepare = db.prepare.bind(db);
    const spy = vi.spyOn(db, "prepare").mockImplementation(((sql: string) => {
      if (sql.includes("FROM wallet_stats")) throw new Error("SQLITE_IOERR");
      return realPrepare(sql);
    }) as typeof db.prepare);
    const html = await pushOne(db);
    spy.mockRestore();
    warn.mockRestore();
    expect(html).not.toContain("钱包战绩");
  });
});
