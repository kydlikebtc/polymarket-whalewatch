import { describe, expect, it } from "vitest";
import { DEFAULT_CONDITIONS } from "../alertConditions";
import { runAlertCycle } from "../alertEngine";
import { openDb, type DB } from "../db";
import type { Trade } from "../types";
import {
  DEFAULT_ORDER_ENGINE,
  ORDER_ENGINE_SINCE_KEY,
  readOrderEngineSince,
  setOrderEngineConfig,
} from "./config";
import { OrderEngine } from "./engine";
import { DEC03_ENGINE_FEED } from "./fixtures/cases";
import { loadGapStatsReport } from "./gapStats";
import {
  coveredFillKeys,
  lagReading,
  loadOrderEngineStatus,
  readOrderLag,
  shadowDeclarations,
  type CoverageChain,
  type CoverageFill,
} from "./shadow";
import { DEFAULT_TIERS_USD } from "./tiers";

// 合单引擎的影子期读数（拆单聚合 S10）：通知覆盖率的重放、每天的读数、闸门 A 第 2 条、抓取延迟。

const RULES = { tiers: DEFAULT_TIERS_USD, followMinGapSec: 60 };
const DAY = 86_400;

const f = (
  key: string,
  caughtAt: number,
  usd: number,
  anchored = true,
  orderId = 1,
): CoverageFill => ({
  key,
  orderId,
  ts: caughtAt - 5,
  usd,
  anchored,
  caughtAt,
});

const chain = (
  fills: CoverageFill[],
  over: Partial<CoverageChain> = {},
): CoverageChain => ({
  rootId: 1,
  firedAt: fills[0].caughtAt,
  held: false,
  trackingUntil: 1e12,
  closedAt: new Map(),
  fills,
  ...over,
});

const keys = (s: Set<string>) => [...s].sort();

describe("coveredFillKeys", () => {
  it("案例 A 的形状：首条写到触发那一轮的累计，之后跨档的那一轮再通知一次，四笔全覆盖", () => {
    const c = chain([
      f("a1", 100, 10_312),
      f("a2", 100, 137_621),
      f("a3", 130, 13_053),
      f("a4", 142, 98_321),
    ]);
    expect(keys(coveredFillKeys(c, RULES, 200))).toEqual([
      "a1",
      "a2",
      "a3",
      "a4",
    ]);
  });

  it("案例 C 的形状：小的那一笔没跨档不通知，26 分钟后那一笔跨档，链上全覆盖", () => {
    const c = chain([
      f("c1", 100, 58_500),
      f("c2", 300, 9_000),
      f("c3", 1_700, 143_640),
    ]);
    expect(keys(coveredFillKeys(c, RULES, 1_800))).toEqual(["c1", "c2", "c3"]);
    // 读数在第三笔之前：第二笔还没被通知写到。
    const early = chain([f("c1", 100, 58_500), f("c2", 300, 9_000)]);
    expect(keys(coveredFillKeys(early, RULES, 400))).toEqual(["c1"]);
  });

  it("触发之后才进来、没让累计跨档的成交不算覆盖", () => {
    const c = chain([f("x1", 100, 30_000), f("x2", 200, 5_000)]);
    expect(keys(coveredFillKeys(c, RULES, 300))).toEqual(["x1"]);
  });

  it("两次「加码」之间至少隔 60 秒：被压住的那次到点才补发，读数时刻还没到点的不算", () => {
    // 首条 $30k；第一次加码立刻发（$60k 跨档）；20 秒后又跨档（$110k），压到首次加码后 60 秒。
    const fills = [
      f("y1", 100, 30_000),
      f("y2", 130, 30_000),
      f("y3", 150, 50_000),
    ];
    expect(keys(coveredFillKeys(chain(fills), RULES, 170))).toEqual([
      "y1",
      "y2",
    ]);
    expect(keys(coveredFillKeys(chain(fills), RULES, 190))).toEqual([
      "y1",
      "y2",
      "y3",
    ]);
    // 合单先收单：收单那一刻补发。
    const closed = chain(fills, { closedAt: new Map([[1, 160]]) });
    expect(keys(coveredFillKeys(closed, RULES, 165))).toEqual([
      "y1",
      "y2",
      "y3",
    ]);
    // 到点时链已经结束：不补。
    const ended = chain(fills, { trackingUntil: 180 });
    expect(keys(coveredFillKeys(ended, RULES, 500))).toEqual(["y1", "y2"]);
    // 到点之后又进来一笔：补发写的是那一笔之前的累计。
    const later = chain([...fills, f("y4", 400, 1_000)]);
    expect(keys(coveredFillKeys(later, RULES, 500))).toEqual([
      "y1",
      "y2",
      "y3",
    ]);
  });

  it("全小单推送关着：开头那张不算通知，链上第一次进来认可过的成交时才开口", () => {
    const fills = [
      f("s1", 100, 4_000, false),
      f("s2", 100, 7_000, false),
      f("s3", 400, 20_000, true),
    ];
    expect(
      keys(coveredFillKeys(chain(fills, { held: true }), RULES, 500)),
    ).toEqual(["s1", "s2", "s3"]);
    expect(
      keys(
        coveredFillKeys(chain(fills.slice(0, 2), { held: true }), RULES, 500),
      ),
    ).toEqual([]);
    // 全小单推送开着：开头那张就是首条。
    expect(keys(coveredFillKeys(chain(fills.slice(0, 2)), RULES, 500))).toEqual(
      ["s1", "s2"],
    );
  });

  it("触发时刻还没到读数时刻：什么都不算", () => {
    expect(
      coveredFillKeys(
        chain([f("z1", 100, 30_000)], { firedAt: 100 }),
        RULES,
        99,
      ).size,
    ).toBe(0);
  });
});

describe("lagReading", () => {
  it("最近秩分位数、超过 15 秒的占比；没有成交全是 null", () => {
    expect(lagReading([])).toEqual({
      n: 0,
      p50: null,
      p90: null,
      max: null,
      over: 0,
      overShare: null,
      warnSec: 15,
    });
    const r = lagReading([3, 5, 7, 9, 11, 13, 15, 17, 30, 60]);
    expect(r).toEqual({
      n: 10,
      p50: 11,
      p90: 30,
      max: 60,
      over: 3,
      overShare: 0.3,
      warnSec: 15,
    });
    expect(lagReading([-2, 4]).p50).toBe(0);
  });
});

// ------------------------------------------------------------------ 整份夹具

const LAG = 5;
const STEP = 4;
const visible = (feed: readonly Trade[], nowSec: number): Trade[] =>
  feed
    .filter((t) => t.timestamp + LAG <= nowSec && t.timestamp >= nowSec - 3600)
    .sort((a, b) => b.timestamp - a.timestamp);

const FIRST = DEC03_ENGINE_FEED[0].timestamp;
const LAST = DEC03_ENGINE_FEED[DEC03_ENGINE_FEED.length - 1].timestamp;
const START = FIRST - 10;
const END = LAST + 300;
const dayStartOf = (sec: number) => Math.floor(sec / DAY) * DAY;
const FIXTURE_DAY = new Date(FIRST * 1000).toISOString().slice(0, 10);

/** 引擎从 START 跑到 END：逐笔规则写 alerts（不推送），每写一行告诉引擎。 */
async function runFixture(db: DB): Promise<void> {
  const engine = new OrderEngine({ db });
  engine.start(START, DEFAULT_ORDER_ENGINE.maxSpanSec, START);
  for (let now = START; now <= END; now += STEP) {
    const trades = visible(DEC03_ENGINE_FEED, now);
    await runAlertCycle({
      db,
      fetchTrades: async () => [...trades],
      conditions: DEFAULT_CONDITIONS,
      getAges: async () => ({}),
      minTimestamp: START,
      nowSec: now,
      onMatched: engine.noteMatched,
    });
    await engine.runRound({
      trades,
      conditions: DEFAULT_CONDITIONS,
      config: DEFAULT_ORDER_ENGINE,
      nowSec: now,
    });
  }
}

const setSince = (db: DB, sec: number) =>
  db
    .prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)")
    .run(ORDER_ENGINE_SINCE_KEY, String(sec));

describe("loadOrderEngineStatus（12 月 3 日整份夹具）", () => {
  it("引擎第一次启动时写下影子期起点，重启不动它", async () => {
    const db = openDb(":memory:");
    expect(readOrderEngineSince(db)).toBeNull();
    new OrderEngine({ db }).start(START, 600, START + 3);
    expect(readOrderEngineSince(db)).toBe(START + 3);
    new OrderEngine({ db }).start(START + 50, 600, START + 60);
    expect(readOrderEngineSince(db)).toBe(START + 3);
    db.close();
  });

  it("当天：合单数、首发数、账本金额、覆盖率、延迟；还不满 7 天，第 2 条数据不足", async () => {
    const db = openDb(":memory:");
    await runFixture(db);
    expect(readOrderEngineSince(db)).toBe(START);
    const s = loadOrderEngineStatus(db, END);
    expect(s.since).toBe(START);
    expect(s.days).toHaveLength(8);
    const today = s.days[7];
    expect(today.day).toBe(FIXTURE_DAY);
    expect(today).toMatchObject({
      full: false,
      inPeriod: true,
      ledgerRows: 35,
    });
    const orders = db
      .prepare(
        "SELECT COUNT(*) AS n, SUM(role = 'root') AS roots, SUM(small_only) AS so FROM orders",
      )
      .get() as {
      n: number;
      roots: number;
      so: number;
    };
    expect([today.orders, today.opens, today.smallOnly]).toEqual([
      orders.n,
      orders.roots,
      orders.so,
    ]);
    // 账本是 35 笔可提醒成交；合单规则下 23 条首发，通知写到了其中 95.8% 的金额，和 P4 的账本
    // 回放一致（同一份样本，回放也是 23 条首发、95.8%）。
    expect(today.opens).toBe(23);
    expect(today.coverage).toBeCloseTo(0.958, 3);
    // 夹具里每一笔都在成交 5 秒后才看得到，4 秒一轮：延迟在 5 到 8 秒之间。
    expect(today.lag.n).toBe(
      db.prepare("SELECT COUNT(*) AS n FROM order_fills").pluck().get(),
    );
    expect(today.lag.p50).toBeGreaterThanOrEqual(5);
    expect(today.lag.max).toBeLessThanOrEqual(8);
    expect(today.lag.over).toBe(0);
    for (const d of s.days.slice(0, 7)) {
      expect(d).toMatchObject({
        full: false,
        inPeriod: false,
        orders: 0,
        coverage: null,
      });
    }
    expect(s.gate).toMatchObject({
      window: "partial",
      days: [FIXTURE_DAY],
      fullDays: 0,
      verdict: "insufficient",
    });
    expect(s.gate.coverage).toBeCloseTo(today.coverage!, 12);
    expect(s.live).toEqual({
      openOrders: 0,
      activeChains: db
        .prepare("SELECT COUNT(*) AS n FROM order_chains")
        .pluck()
        .get(),
    });
    expect(s.lastBeat).toBeNull();
    expect(s.declarations).toEqual(shadowDeclarations(s.rules));
    db.close();
  });

  it("今天之前 7 个整天都在影子期里：第 2 条按这 7 天下结论；「合单校准」的闸门 A 卡读到同一份", async () => {
    const db = openDb(":memory:");
    await runFixture(db);
    // 读数时刻放到夹具那天的第二天，影子期起点放到 7 天以前。
    const now = dayStartOf(FIRST) + DAY + 3_600;
    setSince(db, dayStartOf(FIRST) - 6 * DAY);
    const s = loadOrderEngineStatus(db, now);
    expect(s.days.slice(0, 7).every((d) => d.full)).toBe(true);
    expect(s.gate.window).toBe("full");
    expect(s.gate.fullDays).toBe(7);
    expect(s.gate.days).toHaveLength(7);
    expect(s.gate.days[6]).toBe(FIXTURE_DAY);
    expect(s.gate.verdict).toBe("pass");
    expect(s.gate.coverage!).toBeGreaterThanOrEqual(0.9);
    expect(loadGapStatsReport(db, now).gateA.c2).toEqual(s.gate);
    db.close();
  });

  it("引擎关着（没有影子期起点）：覆盖率不算，第 2 条数据不足；合单数和延迟照常读", async () => {
    const db = openDb(":memory:");
    await runFixture(db);
    setOrderEngineConfig(db, { ...DEFAULT_ORDER_ENGINE, enabled: false }, END);
    expect(readOrderEngineSince(db)).toBeNull();
    const s = loadOrderEngineStatus(db, END);
    const today = s.days[7];
    expect(today.orders).toBeGreaterThan(0);
    expect(today).toMatchObject({
      inPeriod: false,
      ledgerRows: 0,
      coverage: null,
    });
    expect(today.lag.n).toBeGreaterThan(0);
    expect(s.gate).toMatchObject({
      window: "empty",
      coverage: null,
      verdict: "insufficient",
    });
    // 再打开：起点是打开的那一刻。
    setOrderEngineConfig(db, DEFAULT_ORDER_ENGINE, END + 60);
    expect(readOrderEngineSince(db)).toBe(END + 60);
    db.close();
  });

  it("起点在当天中间：起点之前的账本行不进覆盖率", async () => {
    const db = openDb(":memory:");
    await runFixture(db);
    const mid =
      DEC03_ENGINE_FEED[Math.floor(DEC03_ENGINE_FEED.length / 2)].timestamp;
    setSince(db, mid);
    const s = loadOrderEngineStatus(db, END);
    const rows = db
      .prepare(
        "SELECT COUNT(*) AS n FROM alerts WHERE created_at >= ? AND type IN ('large', 'smart')",
      )
      .pluck()
      .get(mid) as number;
    expect(s.days[7].ledgerRows).toBe(rows);
    expect(s.days[7].ledgerRows).toBeLessThan(35);
    db.close();
  });

  it("健康页的延迟：近 24 小时的合单成交", async () => {
    const db = openDb(":memory:");
    await runFixture(db);
    const r = readOrderLag(db, END);
    expect(r.n).toBe(
      db.prepare("SELECT COUNT(*) AS n FROM order_fills").pluck().get(),
    );
    expect(readOrderLag(db, END + 2 * DAY).n).toBe(0);
    db.close();
  });
});
