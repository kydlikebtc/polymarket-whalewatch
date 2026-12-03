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
  type OrderEngineConfig,
} from "./config";
import { OrderEngine } from "./engine";
import { DEC03_ENGINE_FEED } from "./fixtures/cases";
import { loadGapStatsReport } from "./gapStats";
import {
  coveredFillKeys,
  lagReading,
  loadOrderEngineStatus,
  readOrderLag,
  readOrderPushStats,
  shadowDeclarations,
  type CoverageChain,
  type CoverageFill,
} from "./shadow";
import { appendRereadFills, type EngineFill } from "./store";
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
async function runFixture(
  db: DB,
  config: OrderEngineConfig = DEFAULT_ORDER_ENGINE,
): Promise<void> {
  await runFeed(db, DEC03_ENGINE_FEED, START, END, config);
}

async function runFeed(
  db: DB,
  feed: readonly Trade[],
  start: number,
  end: number,
  config: OrderEngineConfig = DEFAULT_ORDER_ENGINE,
): Promise<void> {
  const engine = new OrderEngine({ db });
  engine.start(start, DEFAULT_ORDER_ENGINE.maxSpanSec, start);
  for (let now = start; now <= end; now += STEP) {
    const trades = visible(feed, now);
    await runAlertCycle({
      db,
      fetchTrades: async () => [...trades],
      conditions: DEFAULT_CONDITIONS,
      getAges: async () => ({}),
      minTimestamp: start,
      nowSec: now,
      onMatched: engine.noteMatched,
    });
    await engine.runRound({
      trades,
      conditions: DEFAULT_CONDITIONS,
      config,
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

describe("P10 验收 8 · 整份夹具按跟进规则重放", () => {
  // 引擎写下的通知（首发、反手、加码事件）各自写到的锚点金额，每条链取最后一条，合起来除以账本。
  const eventCoverage = (db: DB): number => {
    const told = db
      .prepare(
        `SELECT SUM(m) AS usd FROM (
           SELECT MAX(anchored_usd) AS m FROM order_events
            WHERE kind IN ('open', 'flip', 'add') GROUP BY root_id)`,
      )
      .get() as { usd: number };
    const ledger = db
      .prepare(
        `SELECT SUM(json_extract(payload, '$.size') * json_extract(payload, '$.price')) AS usd
           FROM alerts WHERE type IN ('large', 'smart')`,
      )
      .get() as { usd: number };
    return told.usd / ledger.usd;
  };

  it("影子：23 条首发、几条加码，引擎写下的通知覆盖账本的 95.8%，和 P4 的回放一致", async () => {
    const push = "off" as const;
    const db = openDb(":memory:");
    await runFixture(db, { ...DEFAULT_ORDER_ENGINE, push });
    const kinds = Object.fromEntries(
      (
        db
          .prepare("SELECT kind, COUNT(*) AS n FROM order_events GROUP BY kind")
          .all() as { kind: string; n: number }[]
      ).map((r) => [r.kind, r.n]),
    );
    expect(kinds.open).toBe(23);
    expect(kinds.add).toBeGreaterThan(0);
    // 夹具里没有买入链上的卖出、也没有反手。
    expect(kinds.exit ?? 0).toBe(0);
    expect(kinds.flip ?? 0).toBe(0);
    expect(eventCoverage(db)).toBeCloseTo(0.958, 3);
    expect(loadOrderEngineStatus(db, END).days[7].coverage).toBeCloseTo(
      0.958,
      3,
    );
    db.close();
  });
});

describe("买入链上的卖出（S12）在通知覆盖率里", () => {
  const T = Date.parse("2026-12-05T10:00:00Z") / 1000;
  const fill = (o: {
    w: number;
    n: number;
    ts: number;
    usd: number;
    price: number;
    side?: "BUY" | "SELL";
  }): Trade => ({
    proxyWallet: `0x${String(o.w).padStart(40, "0")}`,
    side: o.side ?? "BUY",
    asset: `90${o.w}`,
    conditionId: `0xc${o.w}`,
    size: o.usd / o.price,
    price: o.price,
    timestamp: o.ts,
    title: `Market ${o.w}`,
    slug: `m-${o.w}`,
    eventSlug: `e-${o.w}`,
    outcome: "Yes",
    outcomeIndex: 0,
    transactionHash: `0x${String(9100 + o.n).padStart(64, "0")}`,
  });

  it("撤退或清仓回复之前抓到的卖出算覆盖；之后的、链上没卖到一半的不算", async () => {
    const feed = [
      // 钱包 61：100,000 份里先卖 57,000 份（撤退），再卖 22,000 份（到 79%，没有新回复）。
      fill({ w: 61, n: 1, ts: T, usd: 50_000, price: 0.5 }),
      fill({ w: 61, n: 2, ts: T + 60, usd: 34_200, price: 0.6, side: "SELL" }),
      fill({ w: 61, n: 3, ts: T + 400, usd: 13_200, price: 0.6, side: "SELL" }),
      // 钱包 62：80,000 份里只卖 20,000 份（25%），没有撤退回复。
      fill({ w: 62, n: 4, ts: T + 30, usd: 40_000, price: 0.5 }),
      fill({ w: 62, n: 5, ts: T + 90, usd: 12_000, price: 0.6, side: "SELL" }),
    ];
    const db = openDb(":memory:");
    await runFeed(db, feed, T - 10, T + 1_200);
    const kinds = db
      .prepare(
        "SELECT o.wallet, e.kind FROM order_events e JOIN orders o ON o.id = e.order_id WHERE e.kind IN ('open', 'exit') ORDER BY e.id",
      )
      .all() as { wallet: string; kind: string }[];
    expect(kinds.map((k) => [k.wallet.slice(-2), k.kind])).toEqual([
      ["61", "open"],
      ["62", "open"],
      ["61", "exit"],
    ]);
    const day = loadOrderEngineStatus(db, T + 1_200).days[7];
    // 五笔都进了账本：$149,400。覆盖 = 两条首发 $90,000 + 撤退之前的卖出 $34,200。
    expect(day.ledgerUsd).toBeCloseTo(149_400, 6);
    expect(day.coveredUsd).toBeCloseTo(124_200, 6);
    db.close();
  });
});

describe("点名补读（S15）写进来的行在影子读数里", () => {
  interface RootRow {
    id: number;
    wallet: string;
    asset: string;
    side: "BUY" | "SELL";
    conditionId: string;
    firstTs: number;
    lastTs: number;
  }
  const roots = (db: DB): RootRow[] =>
    db
      .prepare(
        `SELECT id, wallet, asset, side, condition_id AS conditionId, first_ts AS firstTs,
                last_ts AS lastTs
           FROM orders WHERE role = 'root' ORDER BY id`,
      )
      .all() as RootRow[];
  // 每条链的根合单补一笔 $10M：计入的话每条链都会跨档再通知一次，之前没覆盖到的成交也覆盖了。
  const big = (r: RootRow, tag: string): EngineFill => ({
    key: `${tag}:${r.id}`,
    wallet: r.wallet,
    asset: r.asset,
    side: r.side,
    conditionId: r.conditionId,
    outcome: "Yes",
    outcomeIndex: 0,
    title: "t",
    slug: "s",
    eventSlug: "e",
    ts: r.firstTs + 1,
    size: 20_000_000,
    price: 0.5,
    usd: 10_000_000,
    tx: `0x${tag}${r.id}`,
    caughtAt: null,
    anchored: false,
  });
  // 补读在链上最后一次抓到成交之后落库（抓到的时刻比成交晚得多）：计入的话这一步跨档，通知写到链上
  // 全部成交。
  const reread = (db: DB, tag: "rr" | "mk") => {
    for (const r of roots(db)) {
      const f = [big(r, tag)];
      const last = db
        .prepare("SELECT MAX(caught_at) FROM order_fills WHERE root_id = ?")
        .pluck()
        .get(r.id) as number;
      appendRereadFills(
        db,
        r.id,
        tag === "rr" ? f : [],
        tag === "mk" ? f : [],
        Math.min(last + 1, END),
      );
    }
  };

  it("挂单成交（不计入）不进覆盖率重放；计入的照样进，抓取延迟两种都不算", async () => {
    const db = openDb(":memory:");
    await runFixture(db);
    const before = loadOrderEngineStatus(db, END).days[7];
    const lag = readOrderLag(db, END);
    expect(before.coverage).toBeCloseTo(0.958, 3);

    reread(db, "mk");
    const maker = loadOrderEngineStatus(db, END).days[7];
    expect(maker.coveredUsd).toBe(before.coveredUsd);
    expect(maker.coverage).toBe(before.coverage);
    expect(maker.lag).toEqual(before.lag);
    expect(readOrderLag(db, END)).toEqual(lag);

    reread(db, "rr");
    const counted = loadOrderEngineStatus(db, END).days[7];
    expect(counted.coverage).toBeCloseTo(1, 9);
    expect(counted.lag).toEqual(before.lag);
    expect(readOrderLag(db, END)).toEqual(lag);
    db.close();
  });
});

describe("readOrderPushStats", () => {
  const NOW = Date.parse("2026-12-05T12:00:00Z") / 1000;
  let seq = 0;
  const event = (
    db: DB,
    o: { kind: string; state: string; at: number; mode?: string },
  ) =>
    db
      .prepare(
        `INSERT INTO order_events (root_id, order_id, kind, seq, usd, anchored_usd, payload, mode, push_state, created_at)
         VALUES (1, 1, ?, ?, 1, 1, '{}', ?, ?, ?)`,
      )
      .run(o.kind, seq++, o.mode ?? "live", o.state, o.at);

  it("近 24 小时、正式模式：首发和回复按投递状态分开数；影子事件和更早的不算；Discord 没开是 null", () => {
    const db = openDb(":memory:");
    expect(readOrderPushStats(db, NOW)).toEqual({
      opens: { sent: 0, folded: 0, failed: 0, waiting: 0, held: 0 },
      replies: { sent: 0, superseded: 0, failed: 0, waiting: 0 },
      edited: 0,
      discord: null,
    });
    const at = NOW - 3_600;
    for (const [kind, state] of [
      ["open", "sent"],
      ["open", "sent"],
      ["flip", "sent"],
      ["open", "folded"],
      ["open", "failed"],
      ["open", ""],
      ["open", "claimed"],
      ["open", "held"],
      ["add", "sent"],
      ["exit", "sent"],
      ["add", "folded"],
      ["add", "failed"],
      ["exit", ""],
      // 收单不是推送的事件。
      ["final", "sent"],
    ]) {
      event(db, { kind, state, at });
    }
    event(db, { kind: "open", state: "", at, mode: "shadow" });
    event(db, { kind: "open", state: "sent", at: NOW - 86_401 });
    db.prepare(
      `INSERT INTO order_messages (root_id, event_id, outlet, target_key, chat_id, message_id, role, rendered_rev, created_at, edited_at)
       VALUES (1, 1, 'tg', 'a', 'c', '1', 'root', 1, ?, ?), (1, 2, 'tg', 'a', 'c', '2', 'root', 1, ?, NULL),
              (1, 3, 'discord', 'd', 'c', '3', 'root', 1, ?, ?)`,
    ).run(at, NOW - 60, at, at, NOW - 90_000);
    expect(readOrderPushStats(db, NOW)).toEqual({
      opens: { sent: 3, folded: 1, failed: 1, waiting: 2, held: 1 },
      replies: { sent: 2, superseded: 1, failed: 1, waiting: 1 },
      edited: 1,
      discord: null,
    });

    // 有了频道：合单排的队按状态数，逐笔的不算。
    db.prepare(
      "INSERT INTO discord_targets (label, guild_id, channel_id, audience, created_at) VALUES ('x', 'g', 'c', 'public', ?)",
    ).run(at);
    expect(readOrderPushStats(db, NOW).discord).toEqual({
      sent: 0,
      cancelled: 0,
      failed: 0,
      waiting: 0,
    });
    const job = db.prepare(
      `INSERT INTO discord_jobs (target_id, kind, event_key, event_json, status, due_at, created_at)
       VALUES (1, ?, ?, '{}', ?, ?, ?)`,
    );
    let k = 0;
    for (const [key, status] of [
      ["order", "sent"],
      ["order", "sent"],
      ["order", "cancelled"],
      ["order", "failed"],
      ["order", "uncertain"],
      ["order", "pending"],
      ["order", "sending"],
      ["large", "sent"],
    ]) {
      job.run(key, `${key}:${k++}:x`, status, at, at);
    }
    expect(readOrderPushStats(db, NOW).discord).toEqual({
      sent: 2,
      cancelled: 1,
      failed: 2,
      waiting: 2,
    });
    db.close();
  });
});
