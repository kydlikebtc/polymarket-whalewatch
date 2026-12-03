import { describe, expect, it } from "vitest";
import { DEFAULT_CONDITIONS } from "../alertConditions";
import { runAlertCycle } from "../alertEngine";
import { openDb, type DB } from "../db";
import type { Trade } from "../types";
import { DEFAULT_ORDER_ENGINE, type OrderEngineConfig } from "./config";
import { OrderEngine } from "./engine";
import { fakeTxHash, fakeWallet } from "./fixtures/dec03";
import {
  EXIT_CLOSE_PCT,
  EXIT_RETREAT_PCT,
  decideAdd,
  exitLevelOf,
} from "./follow";
import { DEFAULT_TIERS_USD } from "./tiers";

// 跟进链的通知（拆单聚合 S12）：判定规则，和引擎在影子、正式两种模式下写的事件。投递见
// ./delivery.test.ts 末尾的几组（P10 的验收）。

const LAG = 5;
const STEP = 4;
const RULES = { tiers: DEFAULT_TIERS_USD, followMinGapSec: 60 };

describe("exitLevelOf", () => {
  it("过半是撤退，九成以上是清仓；浮点误差在百万分之一以内的算达到", () => {
    expect(exitLevelOf(0, 100)).toBe(0);
    expect(exitLevelOf(49.9, 100)).toBe(0);
    expect(exitLevelOf(50, 100)).toBe(EXIT_RETREAT_PCT);
    expect(exitLevelOf(57, 100)).toBe(EXIT_RETREAT_PCT);
    expect(exitLevelOf(89.99, 100)).toBe(EXIT_RETREAT_PCT);
    expect(exitLevelOf(90 - 1e-9, 100)).toBe(EXIT_CLOSE_PCT);
    expect(exitLevelOf(130, 100)).toBe(EXIT_CLOSE_PCT);
    // 买入份额不是正数：不判。
    expect(exitLevelOf(10, 0)).toBe(0);
  });
});

describe("decideAdd", () => {
  const s = (o: Partial<Parameters<typeof decideAdd>[0]>) => ({
    known: 20_000,
    cum: 30_000,
    lastNotifyAt: 1_000,
    adds: 0,
    pending: false,
    ...o,
  });

  it("累计不到再说一次的程度：none（被压住的也撤掉）", () => {
    expect(decideAdd(s({ cum: 24_000 }), RULES, 1_010, false)).toBe("none");
    expect(
      decideAdd(s({ cum: 24_000, pending: true }), RULES, 1_010, true),
    ).toBe("none");
  });

  it("第一次加码立刻发；之后离上一次通知不满间隔的压住，到点或收单时补发", () => {
    expect(decideAdd(s({}), RULES, 1_001, false)).toBe("fire");
    expect(decideAdd(s({ adds: 1 }), RULES, 1_059, false)).toBe("pend");
    expect(decideAdd(s({ adds: 1 }), RULES, 1_060, false)).toBe("fire");
    expect(decideAdd(s({ adds: 1 }), RULES, 1_010, true)).toBe("fire");
  });
});

// ---------------------------------------------------------------------------
// 引擎写的跟进事件（不投递）。

const trade = (o: {
  n: number;
  wallet: number;
  ts: number;
  usd: number;
  price?: number;
  side?: "BUY" | "SELL";
  other?: boolean;
}): Trade => {
  const price = o.price ?? 0.5;
  return {
    proxyWallet: fakeWallet(o.wallet),
    side: o.side ?? "BUY",
    asset: `${o.other ? 8 : 9}${o.wallet}`,
    conditionId: `0xc8${o.wallet}`,
    size: o.usd / price,
    price,
    timestamp: o.ts,
    title: `Market ${o.wallet}`,
    slug: `m-${o.wallet}`,
    eventSlug: `e-${o.wallet}`,
    outcome: o.other ? "No" : "Yes",
    outcomeIndex: o.other ? 1 : 0,
    transactionHash: fakeTxHash(7000 + o.n),
  };
};

function engineRun(
  startTs: number,
  config: Partial<OrderEngineConfig> = {},
  conditions = DEFAULT_CONDITIONS,
) {
  const db = openDb(":memory:");
  const engine = new OrderEngine({ db });
  engine.start(startTs, DEFAULT_ORDER_ENGINE.maxSpanSec, startTs);
  const cfg: OrderEngineConfig = { ...DEFAULT_ORDER_ENGINE, ...config };
  async function run(feed: readonly Trade[], from: number, to: number) {
    for (let now = from; now <= to; now += STEP) {
      const trades = feed
        .filter((t) => t.timestamp + LAG <= now && t.timestamp >= now - 3600)
        .sort((a, b) => b.timestamp - a.timestamp);
      await runAlertCycle({
        db,
        fetchTrades: async () => [...trades],
        conditions,
        getAges: async () => ({}),
        minTimestamp: startTs,
        nowSec: now,
        onMatched: engine.noteMatched,
      });
      await engine.runRound({
        trades,
        conditions,
        config: cfg,
        nowSec: now,
      });
    }
  }
  return { db, run };
}

const events = (db: DB, kind?: string) =>
  db
    .prepare(
      `SELECT root_id, kind, seq, ROUND(usd) AS usd, ROUND(known_before) AS known_before, mode,
              push_state, created_at, payload
         FROM order_events ${kind ? "WHERE kind = ?" : ""} ORDER BY id`,
    )
    .all(...(kind ? [kind] : [])) as {
    root_id: number;
    kind: string;
    seq: number;
    usd: number;
    known_before: number | null;
    mode: string;
    push_state: string;
    created_at: number;
    payload: string;
  }[];

const chain = (db: DB, rootId: number) =>
  db.prepare("SELECT * FROM order_chains WHERE root_id = ?").get(rootId) as {
    usd: number;
    fills: number;
    orders: number;
    exit_usd: number;
    exit_shares: number;
    exit_level: number;
    known_usd: number | null;
    ended_reason: string | null;
    tracking_until: number;
    flip_root_id: number | null;
  };

describe("引擎 · 买入链上的卖出", () => {
  const T = 1_802_000_000;
  const W = 61;
  const feed = [
    trade({ n: 1, wallet: W, ts: T, usd: 50_000 }),
    trade({
      n: 2,
      wallet: W,
      ts: T + 60,
      usd: 34_200,
      price: 0.6,
      side: "SELL",
    }),
    trade({
      n: 3,
      wallet: W,
      ts: T + 120,
      usd: 18_700,
      price: 0.55,
      side: "SELL",
    }),
    trade({ n: 4, wallet: W, ts: T + 300, usd: 25_000 }),
  ];

  it("卖出记成链上的卖出合单，只进链的卖出累计；过半写撤退、九成写清仓，清仓后链结束", async () => {
    const { db, run } = engineRun(T - 10);
    await run(feed, T - 10, T + 100);
    const root = events(db, "open")[0].root_id;
    const exitOrders = db
      .prepare(
        "SELECT role, side, seq, ROUND(usd) AS usd FROM orders WHERE role = 'exit'",
      )
      .all();
    expect(exitOrders).toEqual([
      { role: "exit", side: "SELL", seq: 1, usd: 34_200 },
    ]);
    // 链的买入累计不变，卖出累计 57,000 份。
    expect(chain(db, root)).toMatchObject({
      usd: 50_000,
      fills: 1,
      orders: 1,
      exit_usd: 34_200,
      exit_shares: 57_000,
      exit_level: 50,
      ended_reason: null,
    });
    const retreat = events(db, "exit");
    expect(retreat).toHaveLength(1);
    expect(JSON.parse(retreat[0].payload)).toMatchObject({
      level: 50,
      levelBefore: 0,
      exitUsd: 34_200,
      exitShares: 57_000,
      shares: 100_000,
    });
    // 影子运行：事件照写，不推送。
    expect(retreat[0]).toMatchObject({ mode: "shadow", push_state: "" });

    await run(feed, T + 104, T + 200);
    expect(events(db, "exit").map((e) => JSON.parse(e.payload).level)).toEqual([
      50, 90,
    ]);
    expect(chain(db, root)).toMatchObject({
      exit_level: 90,
      ended_reason: "closed_out",
    });
    expect(chain(db, root).tracking_until).toBeLessThanOrEqual(T + 128);
    expect(
      db.prepare("SELECT DISTINCT state, close_reason FROM orders").all(),
    ).toEqual([{ state: "closed", close_reason: "closed_out" }]);

    // 同一钱包再买：新链、新的首发。
    await run(feed, T + 204, T + 320);
    const opens = events(db, "open");
    expect(opens).toHaveLength(2);
    expect(opens[1].root_id).not.toBe(root);
  });

  it("没有买入链时的卖出照旧是一条卖出链，不判撤退", async () => {
    const T2 = T + 10_000;
    const { db, run } = engineRun(T2 - 10);
    await run(
      [
        trade({ n: 11, wallet: 62, ts: T2, usd: 30_000, side: "SELL" }),
        trade({ n: 12, wallet: 62, ts: T2 + 30, usd: 30_000, side: "SELL" }),
      ],
      T2 - 10,
      T2 + 100,
    );
    expect(db.prepare("SELECT role, side FROM orders").all()).toEqual([
      { role: "root", side: "SELL" },
    ]);
    expect(events(db, "exit")).toHaveLength(0);
  });
});

describe("引擎 · 同一轮里先买后卖", () => {
  // 买入 $50,000（100,000 份），隔 1 秒卖出 57,000 份：成交流晚 5 秒、4 秒一轮，两笔在同一轮里
  // 抓到；买入的链要到这一轮的触发那一步才有。
  const T = 1_802_300_000;
  const pair = (wallet: number, n: number, buyUsd = 50_000) => [
    trade({ n, wallet, ts: T, usd: buyUsd }),
    trade({
      n: n + 1,
      wallet,
      ts: T + 1,
      usd: 34_200,
      price: 0.6,
      side: "SELL",
    }),
  ];
  const BUY_ONLY = { ...DEFAULT_CONDITIONS, side: "BUY" as const };
  const roles = (db: DB) =>
    db.prepare("SELECT role, side, fired_at FROM orders ORDER BY id").all();

  it("卖出按提醒条件也够格（逐笔规则认可了它）：挂成买入链上的卖出、写撤退，不另开一条卖出链", async () => {
    const { db, run } = engineRun(T - 10);
    await run(pair(65, 41), T - 10, T + 30);
    expect(roles(db)).toEqual([
      { role: "root", side: "BUY", fired_at: T + 6 },
      { role: "exit", side: "SELL", fired_at: T + 6 },
    ]);
    expect(events(db).map((e) => e.kind)).toEqual(["open", "exit"]);
    expect(chain(db, events(db, "open")[0].root_id)).toMatchObject({
      exit_shares: 57_000,
      exit_level: 50,
    });
  });

  it("卖出不在提醒条件里（只看买入）：同样挂上", async () => {
    const { db, run } = engineRun(T - 10, {}, BUY_ONLY);
    await run(pair(66, 43), T - 10, T + 30);
    expect(roles(db)).toEqual([
      { role: "root", side: "BUY", fired_at: T + 6 },
      { role: "exit", side: "SELL", fired_at: T + 6 },
    ]);
    expect(events(db).map((e) => e.kind)).toEqual(["open", "exit"]);
  });

  it("买入这一轮没触发：够格的卖出当轮照常成一条卖出链（不晚一轮），只为挂链吃进来的丢掉", async () => {
    // 买入 $5,000：低于门槛、没有锚点，也凑不够全小单。
    const a = engineRun(T - 10);
    await a.run(pair(67, 45, 5_000), T - 10, T + 30);
    expect(roles(a.db)).toEqual([
      { role: "root", side: "SELL", fired_at: T + 6 },
    ]);
    const b = engineRun(T - 10, {}, BUY_ONLY);
    await b.run(pair(68, 47, 5_000), T - 10, T + 30);
    expect(roles(b.db)).toEqual([]);
  });

  it("卖出早于买入：不算这条链的卖出", async () => {
    const { db, run } = engineRun(T - 10);
    await run(
      [
        trade({
          n: 49,
          wallet: 69,
          ts: T,
          usd: 34_200,
          price: 0.6,
          side: "SELL",
        }),
        trade({ n: 50, wallet: 69, ts: T + 1, usd: 50_000 }),
      ],
      T - 10,
      T + 30,
    );
    expect(roles(db)).toEqual([
      { role: "root", side: "SELL", fired_at: T + 6 },
      { role: "root", side: "BUY", fired_at: T + 6 },
    ]);
    expect(events(db, "exit")).toHaveLength(0);
  });
});

describe("引擎 · 反手", () => {
  it("买入链活跃时在对立结果上开的新链：首条事件是 flip，载荷记旧链那一刻的样子", async () => {
    const T = 1_802_100_000;
    const { db, run } = engineRun(T - 10);
    await run(
      [
        trade({ n: 21, wallet: 63, ts: T, usd: 50_000 }),
        trade({
          n: 22,
          wallet: 63,
          ts: T + 30,
          usd: 30_000,
          price: 0.6,
          side: "SELL",
        }),
        trade({
          n: 23,
          wallet: 63,
          ts: T + 60,
          usd: 40_000,
          price: 0.4,
          other: true,
        }),
      ],
      T - 10,
      T + 100,
    );
    const [open, flip] = [events(db, "open"), events(db, "flip")];
    expect(open).toHaveLength(1);
    expect(flip).toHaveLength(1);
    expect(flip[0]).toMatchObject({ seq: 0, usd: 40_000 });
    expect(JSON.parse(flip[0].payload)).toMatchObject({
      flipOf: open[0].root_id,
      prev: {
        outcome: "Yes",
        usd: 50_000,
        shares: 100_000,
        exitUsd: 30_000,
        exitShares: 50_000,
      },
    });
    expect(chain(db, open[0].root_id).flip_root_id).toBe(flip[0].root_id);
    // 旧链不结束：两条链各自跟进。
    expect(chain(db, open[0].root_id).ended_reason).toBeNull();
  });
});

describe("引擎 · 加码在影子和正式模式下", () => {
  const T = 1_802_200_000;
  const W = 64;
  const feed = [
    trade({ n: 31, wallet: W, ts: T, usd: 20_000 }),
    trade({ n: 32, wallet: W, ts: T + 10, usd: 10_000 }),
    trade({ n: 33, wallet: W, ts: T + 20, usd: 35_000 }),
    trade({ n: 34, wallet: W, ts: T + 30, usd: 60_000 }),
  ];

  it("影子：第一次加码立刻写，后两次跨档压到间隔到点，写第二条", async () => {
    const { db, run } = engineRun(T - 10);
    await run(feed, T - 10, T + 200);
    expect(
      events(db, "add").map((e) => [e.usd, e.known_before, e.created_at - T]),
    ).toEqual([
      [30_000, 20_000, 18],
      [125_000, 30_000, 78],
    ]);
  });

  it("正式：加码还没发出去时再判，原地换成此刻的累计（此前已知沿用它的），不另写一条", async () => {
    const { db, run } = engineRun(T - 10, { push: "on" });
    await run(feed, T - 10, T + 200);
    const adds = events(db, "add");
    expect(adds).toHaveLength(1);
    expect(adds[0]).toMatchObject({
      usd: 125_000,
      known_before: 20_000,
      mode: "live",
      push_state: "",
      created_at: T + 38,
    });
    expect(JSON.parse(adds[0].payload)).toMatchObject({
      plusUsd: 105_000,
      knownBefore: 20_000,
      usd: 125_000,
    });
    expect(chain(db, adds[0].root_id).known_usd).toBe(125_000);
  });
});

describe("引擎 · 全小单的链", () => {
  it("全小单推送关着：链先不对读者开口，第一次进来锚点成交时开口，已知记成那一刻的累计", async () => {
    const T = 1_802_300_000;
    const W = 65;
    const { db, run } = engineRun(T - 10);
    await run(
      [
        trade({ n: 41, wallet: W, ts: T, usd: 4_000 }),
        trade({ n: 42, wallet: W, ts: T + 20, usd: 4_000 }),
        trade({ n: 43, wallet: W, ts: T + 40, usd: 4_000 }),
      ],
      T - 10,
      T + 50,
    );
    const root = events(db, "open")[0].root_id;
    expect(chain(db, root).known_usd).toBeNull();
    await run(
      [
        trade({ n: 41, wallet: W, ts: T, usd: 4_000 }),
        trade({ n: 42, wallet: W, ts: T + 20, usd: 4_000 }),
        trade({ n: 43, wallet: W, ts: T + 40, usd: 4_000 }),
        trade({ n: 44, wallet: W, ts: T + 60, usd: 40_000 }),
      ],
      T + 54,
      T + 80,
    );
    // 开口那一刻就是读者第一次看到这条链（首发放出来），不另写加码。
    expect(chain(db, root).known_usd).toBe(52_000);
    expect(events(db, "add")).toHaveLength(0);
  });
});
