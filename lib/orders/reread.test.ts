import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CONDITIONS, type AlertConditions } from "../alertConditions";
import { runAlertCycle } from "../alertEngine";
import { openDb, type DB } from "../db";
import type { WalletTradesQuery } from "../polymarket";
import { dedupKey } from "../trades";
import type { Trade } from "../types";
import { DEFAULT_ORDER_ENGINE, type OrderEngineConfig } from "./config";
import { OrderEngine, type OrderRoundResult } from "./engine";
import {
  CASE_EXPECTED,
  CASE_FILLS,
  DEC03_ENGINE_FEED,
  type CaseFill,
} from "./fixtures/cases";
import { DEC03_FEED, fakeTxHash, fakeWallet } from "./fixtures/dec03";
import { formatOrderRoot } from "./format";
import {
  OrderRereads,
  pickRereadFills,
  REREAD_TIMEOUT_SEC,
  REREADS_PER_ROUND,
  rereadVia,
  type RereadAnswer,
  type RereadQuery,
  type RereadTrades,
  type RereadWindow,
} from "./reread";
import {
  appendRereadFills,
  persistExit,
  persistOrder,
  type EngineFill,
} from "./store";
import { loadOrderChainView } from "./view";

// 点名补读（拆单聚合 S15）的验收。上游是假的：成交流和逐笔规则同 engine.test.ts（每一轮只给成交
// 时间已经过了 LAG 秒的成交）；按钱包读成交从五个案例的完整成交（吃单 T、挂单 M）加 dec03 的成交流
// 里挑，同样只给已经过了 LAG 秒的。时钟一律注入。

const LAG = 5;
const STEP = 4;

const ON: OrderEngineConfig = { ...DEFAULT_ORDER_ENGINE, rereadOnFire: true };
const OFF: OrderEngineConfig = { ...DEFAULT_ORDER_ENGINE, rereadOnFire: false };

const visible = (feed: readonly Trade[], nowSec: number): Trade[] =>
  feed
    .filter((t) => t.timestamp + LAG <= nowSec && t.timestamp >= nowSec - 3600)
    .sort((a, b) => b.timestamp - a.timestamp);

const strip = ({ taker: _taker, ...t }: CaseFill): Trade => t;

/** 按钱包读得到的全部成交：五个案例的（吃单和挂单）加 dec03 成交流里的（都是吃单），按去重键去重。 */
const UNIVERSE: readonly CaseFill[] = (() => {
  const seen = new Set<string>();
  const out: CaseFill[] = [];
  const rows = [
    ...(Object.values(CASE_FILLS) as CaseFill[][]).flat(),
    ...DEC03_FEED.map((t) => ({ ...t, taker: true })),
  ];
  for (const f of rows) {
    const k = dedupKey(f);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(f);
  }
  return out;
})();

interface Upstream {
  now: number;
  calls: { at: number; q: RereadQuery }[];
}

/** 假的按钱包读成交：同钱包、同市场、同方向、时间窗里、已经过了 LAG 秒的。 */
function fakeReread(
  up: Upstream,
  shape: (a: RereadAnswer) => RereadAnswer = (a) => a,
): RereadTrades {
  return async (q) => {
    up.calls.push({ at: up.now, q });
    const rows = UNIVERSE.filter(
      (f) =>
        f.proxyWallet.toLowerCase() === q.wallet &&
        f.conditionId === q.conditionId &&
        f.side === q.side &&
        f.timestamp >= q.start &&
        f.timestamp <= q.end &&
        f.timestamp + LAG <= up.now,
    );
    return shape({
      taker: rows.filter((f) => f.taker).map(strip),
      all: rows.map(strip),
      truncated: false,
    });
  };
}

interface RunOpts {
  conditions?: AlertConditions;
  config?: OrderEngineConfig;
}

const FIRST = DEC03_ENGINE_FEED[0].timestamp;
const LAST = DEC03_ENGINE_FEED[DEC03_ENGINE_FEED.length - 1].timestamp;
const START = FIRST - 10;
const END = LAST + 300;

/** 一个引擎从 fromSec 跑到 toSec，每 STEP 秒一轮；每轮的结果都留下。 */
async function run(
  db: DB,
  engine: OrderEngine,
  up: Upstream | null,
  feed: readonly Trade[],
  fromSec: number,
  toSec: number,
  opts: RunOpts = {},
): Promise<{ now: number; r: OrderRoundResult }[]> {
  const conditions = opts.conditions ?? DEFAULT_CONDITIONS;
  const rounds: { now: number; r: OrderRoundResult }[] = [];
  for (let now = fromSec; now <= toSec; now += STEP) {
    if (up) up.now = now;
    const trades = visible(feed, now);
    await runAlertCycle({
      db,
      fetchTrades: async () => [...trades],
      conditions,
      getAges: async () => ({}),
      minTimestamp: fromSec,
      nowSec: now,
      onMatched: engine.noteMatched,
    });
    const r = await engine.runRound({
      trades,
      conditions,
      config: opts.config ?? ON,
      nowSec: now,
    });
    rounds.push({ now, r });
    // 假上游的回答在微任务里就回来了：让它们在下一轮之前落定（真上游要几百毫秒，同样在下一轮之前）。
    await new Promise((resolve) => setImmediate(resolve));
  }
  return rounds;
}

function engineWith(db: DB, rereadTrades?: RereadTrades): OrderEngine {
  const e = new OrderEngine({ db, rereadTrades });
  e.start(START, DEFAULT_ORDER_ENGINE.maxSpanSec, START);
  return e;
}

interface OrderRow {
  id: number;
  root_id: number;
  first_ts: number;
  last_ts: number;
  fills: number;
  usd: number;
  shares: number;
  anchored: number;
  state: string;
  close_reason: string | null;
}

const orderOf = (db: DB, wallet: string, asset: string): OrderRow =>
  db
    .prepare(
      "SELECT * FROM orders WHERE wallet = ? AND asset = ? ORDER BY first_ts, id",
    )
    .get(wallet, asset) as OrderRow;

const count = (db: DB, sql: string, ...args: unknown[]): number =>
  (db.prepare(sql).get(...args) as { n: number }).n;

/** 合单的骨架（不含合计）：补读不该改动的那些列。 */
const skeleton = (db: DB) =>
  db
    .prepare(
      `SELECT wallet, asset, side, seq, role, first_ts, last_ts, anchored, small_only, state,
              close_reason, ROUND(anchored_usd, 4) AS anchored_usd
         FROM orders ORDER BY wallet, asset, first_ts`,
    )
    .all();

describe("点名补读：整份夹具", () => {
  it("验收 1：案例 B 补读后多出 3 笔下限以下的吃单成交，合计从 $76,898 变成 $77,321；首末时间不变，定稿就是补齐了的合计", async () => {
    const db = openDb(":memory:");
    const up: Upstream = { now: START, calls: [] };
    await run(
      db,
      engineWith(db, fakeReread(up)),
      up,
      DEC03_ENGINE_FEED,
      START,
      END,
    );
    const b = orderOf(db, fakeWallet(4), "45584620");
    expect(b.fills).toBe(CASE_EXPECTED.B.fills + 3);
    expect(Math.round(b.usd)).toBe(77_321);
    expect(b.last_ts - b.first_ts).toBe(CASE_EXPECTED.B.durationSec);
    expect(b.anchored).toBe(5);
    expect(b).toMatchObject({ state: "closed", close_reason: "gap" });
    const added = db
      .prepare(
        "SELECT dedup_key, ts, usd, taker, counted, anchored FROM order_fills WHERE order_id = ? AND source = 'reread' ORDER BY ts",
      )
      .all(b.id) as {
      dedup_key: string;
      ts: number;
      usd: number;
      taker: number;
      counted: number;
      anchored: number;
    }[];
    expect(added.map((f) => f.ts)).toEqual([
      1796263855, 1796263860, 1796263986,
    ]);
    for (const f of added) {
      expect(f).toMatchObject({ taker: 1, counted: 1, anchored: 0 });
      expect(f.usd).toBeLessThan(DEFAULT_ORDER_ENGINE.floorUsd);
    }
    expect(added.reduce((s, f) => s + f.usd, 0)).toBeCloseTo(423.3168, 6);
    // 补读回来的不写 alerts。
    for (const f of added) {
      expect(
        count(
          db,
          "SELECT COUNT(*) AS n FROM alerts WHERE dedup_key = ?",
          f.dedup_key,
        ),
      ).toBe(0);
    }
    // 收单等收单那一次补读：定稿写的是补齐了的合计。
    const fin = db
      .prepare(
        "SELECT usd, payload FROM order_events WHERE order_id = ? AND kind = 'final'",
      )
      .get(b.id) as { usd: number; payload: string };
    expect(Math.round(fin.usd)).toBe(77_321);
    expect(JSON.parse(fin.payload).fills).toBe(10);
    // 触发时一次、收单时一次，都读完了。
    expect(
      db
        .prepare(
          "SELECT kind, status, added FROM order_rereads WHERE order_id = ? ORDER BY kind",
        )
        .all(b.id),
    ).toEqual([
      { kind: "close", status: "ok", added: 3 },
      { kind: "fire", status: "ok", added: 0 },
    ]);
    db.close();
  });

  it("验收 2：案例 A 的 17 笔挂单成交落库、不计入合计，消息里多一行「另有挂单成交 $1,840，未计入」", async () => {
    const db = openDb(":memory:");
    const up: Upstream = { now: START, calls: [] };
    await run(
      db,
      engineWith(db, fakeReread(up)),
      up,
      DEC03_ENGINE_FEED,
      START,
      END,
    );
    const a = orderOf(db, fakeWallet(5), "61872865");
    expect(a.fills).toBe(CASE_EXPECTED.A.fills);
    expect(Math.round(a.usd)).toBe(CASE_EXPECTED.A.usd);
    expect(Math.round(a.shares)).toBe(CASE_EXPECTED.A.shares);
    const maker = db
      .prepare(
        "SELECT COUNT(*) AS n, SUM(usd) AS usd FROM order_fills WHERE order_id = ? AND taker = 0 AND counted = 0 AND source = 'reread'",
      )
      .get(a.id) as { n: number; usd: number };
    expect(maker.n).toBe(17);
    expect(maker.usd).toBeCloseTo(1840.44, 2);
    const chain = db
      .prepare("SELECT fills, usd FROM order_chains WHERE root_id = ?")
      .get(a.root_id) as { fills: number; usd: number };
    expect(chain.fills).toBe(4);
    expect(Math.round(chain.usd)).toBe(CASE_EXPECTED.A.usd);
    const v = loadOrderChainView(db, a.root_id)!;
    expect(Math.round(v.makerUsd ?? 0)).toBe(1840);
    expect(v.fills).toBe(4);
    const text = formatOrderRoot(v, { minUsd: 10_000 });
    expect(text).toContain("另有挂单成交 $1,840，未计入");
    expect(text).toContain("4 笔 · 42 秒 · 已收单");
    db.close();
  });

  it("补读只改合计：合单的首末时间、锚点、状态、收单原因和不补读时逐项相同，alerts 也相同", async () => {
    const base = openDb(":memory:");
    await run(base, engineWith(base), null, DEC03_ENGINE_FEED, START, END);
    const db = openDb(":memory:");
    const up: Upstream = { now: START, calls: [] };
    await run(
      db,
      engineWith(db, fakeReread(up)),
      up,
      DEC03_ENGINE_FEED,
      START,
      END,
    );
    expect(skeleton(db)).toEqual(skeleton(base));
    const alerts = (d: DB) =>
      d.prepare("SELECT dedup_key, type FROM alerts ORDER BY dedup_key").all();
    expect(alerts(db)).toEqual(alerts(base));
    // 计入合计的补读行都在抓取下限以下、价格区间以内；挂单成交都不计入。
    expect(
      count(
        db,
        "SELECT COUNT(*) AS n FROM order_fills WHERE source = 'reread' AND counted = 1 AND (usd >= ? OR price > 0.95 OR taker = 0)",
        DEFAULT_ORDER_ENGINE.floorUsd,
      ),
    ).toBe(0);
    expect(
      count(
        db,
        "SELECT COUNT(*) AS n FROM order_fills WHERE counted = 0 AND (taker = 1 OR source <> 'reread')",
      ),
    ).toBe(0);
    db.close();
    base.close();
  });

  it("验收 3：补读回来的成交和已有的重复时不重复计入（同一份回答里两遍、两次补读都读到、成交流先到了的）", async () => {
    const db = openDb(":memory:");
    const up: Upstream = { now: START, calls: [] };
    // 每一份回答都把每一行给两遍；收单那一次照样读到触发那一次读过的。
    const twice = (a: RereadAnswer): RereadAnswer => ({
      taker: [...a.taker, ...a.taker],
      all: [...a.all, ...a.all],
      truncated: false,
    });
    await run(
      db,
      engineWith(db, fakeReread(up, twice)),
      up,
      DEC03_ENGINE_FEED,
      START,
      END,
    );
    const b = orderOf(db, fakeWallet(4), "45584620");
    expect(b.fills).toBe(10);
    expect(Math.round(b.usd)).toBe(77_321);
    // 合计只算明细：每张合单的笔数、金额等于它计入合计的明细。
    const mismatch = db
      .prepare(
        `SELECT o.id FROM orders o
           LEFT JOIN (SELECT order_id, COUNT(*) AS n, SUM(usd) AS usd FROM order_fills
                       WHERE counted = 1 GROUP BY order_id) f ON f.order_id = o.id
          WHERE o.fills <> COALESCE(f.n, 0) OR ABS(o.usd - COALESCE(f.usd, 0)) > 1e-6`,
      )
      .all();
    expect(mismatch).toEqual([]);
    // 链的合计也一样（买入链上的卖出不在其中）。
    const chainMismatch = db
      .prepare(
        `SELECT c.root_id FROM order_chains c
           LEFT JOIN (SELECT f.root_id, COUNT(*) AS n, SUM(f.usd) AS usd FROM order_fills f
                        JOIN orders o ON o.id = f.order_id
                       WHERE f.counted = 1 AND o.role <> 'exit' GROUP BY f.root_id) f
             ON f.root_id = c.root_id
          WHERE c.fills <> COALESCE(f.n, 0) OR ABS(c.usd - COALESCE(f.usd, 0)) > 1e-6`,
      )
      .all();
    expect(chainMismatch).toEqual([]);
    db.close();
  });

  it("验收 4：每张合单最多补读两次，每轮最多开始 6 次；请求数等于记下的补读次数", async () => {
    const db = openDb(":memory:");
    const up: Upstream = { now: START, calls: [] };
    const rounds = await run(
      db,
      engineWith(db, fakeReread(up)),
      up,
      DEC03_ENGINE_FEED,
      START,
      END,
    );
    const perOrder = db
      .prepare(
        "SELECT order_id, COUNT(*) AS n FROM order_rereads GROUP BY order_id HAVING n > 2",
      )
      .all();
    expect(perOrder).toEqual([]);
    const byRound = new Map<number, number>();
    for (const c of up.calls) byRound.set(c.at, (byRound.get(c.at) ?? 0) + 1);
    expect(Math.max(...byRound.values())).toBeLessThanOrEqual(
      REREADS_PER_ROUND,
    );
    expect(up.calls.length).toBe(
      count(db, "SELECT COUNT(*) AS n FROM order_rereads"),
    );
    expect(rounds.reduce((s, x) => s + x.r.rereads, 0)).toBe(up.calls.length);
    // 每次补读都读完了；买入链上的卖出合单不补读。
    expect(
      count(db, "SELECT COUNT(*) AS n FROM order_rereads WHERE status <> 'ok'"),
    ).toBe(0);
    expect(
      count(
        db,
        "SELECT COUNT(*) AS n FROM order_rereads r JOIN orders o ON o.id = r.order_id WHERE o.role = 'exit'",
      ),
    ).toBe(0);
    // 每张合单都有收单那一次（全部已收单）。
    expect(
      count(
        db,
        "SELECT COUNT(*) AS n FROM orders o WHERE o.role <> 'exit' AND NOT EXISTS (SELECT 1 FROM order_rereads r WHERE r.order_id = o.id AND r.kind = 'close')",
      ),
    ).toBe(0);
    db.close();
  });

  it("验收 4：开关关着时一个请求都不发，库里的内容和没给补读函数时逐项相同", async () => {
    const base = openDb(":memory:");
    await run(base, engineWith(base), null, DEC03_ENGINE_FEED, START, END, {
      config: OFF,
    });
    const db = openDb(":memory:");
    const up: Upstream = { now: START, calls: [] };
    const rounds = await run(
      db,
      engineWith(db, fakeReread(up)),
      up,
      DEC03_ENGINE_FEED,
      START,
      END,
      {
        config: OFF,
      },
    );
    expect(up.calls).toHaveLength(0);
    expect(count(db, "SELECT COUNT(*) AS n FROM order_rereads")).toBe(0);
    const all = (d: DB) =>
      d
        .prepare(
          "SELECT wallet, asset, first_ts, last_ts, fills, ROUND(usd, 4) AS usd, state, close_reason, closed_at FROM orders ORDER BY wallet, asset, first_ts",
        )
        .all();
    expect(all(db)).toEqual(all(base));
    expect(
      rounds.every((x) => x.r.closeWaiting === 0 && x.r.rereads === 0),
    ).toBe(true);
    db.close();
    base.close();
  });

  it("默认开（PR 上的探针确认以后）：没明确设过开关的配置照样补读，结果和明确打开时逐项相同", async () => {
    expect(DEFAULT_ORDER_ENGINE.rereadOnFire).toBe(true);
    const on = openDb(":memory:");
    const upOn: Upstream = { now: START, calls: [] };
    await run(
      on,
      engineWith(on, fakeReread(upOn)),
      upOn,
      DEC03_ENGINE_FEED,
      START,
      END,
    );
    const db = openDb(":memory:");
    const up: Upstream = { now: START, calls: [] };
    await run(
      db,
      engineWith(db, fakeReread(up)),
      up,
      DEC03_ENGINE_FEED,
      START,
      END,
      {
        config: DEFAULT_ORDER_ENGINE,
      },
    );
    expect(up.calls.length).toBeGreaterThan(0);
    expect(up.calls.length).toBe(upOn.calls.length);
    const all = (d: DB) =>
      d
        .prepare(
          "SELECT wallet, asset, first_ts, last_ts, fills, ROUND(usd, 4) AS usd, state, close_reason, closed_at FROM orders ORDER BY wallet, asset, first_ts",
        )
        .all();
    expect(all(db)).toEqual(all(on));
    expect(count(db, "SELECT COUNT(*) AS n FROM order_rereads")).toBe(
      count(on, "SELECT COUNT(*) AS n FROM order_rereads"),
    );
    db.close();
    on.close();
  });

  it("读失败：合单照常收单，什么都不补，记 error", async () => {
    const db = openDb(":memory:");
    const up: Upstream = { now: START, calls: [] };
    const failing: RereadTrades = async (q) => {
      up.calls.push({ at: up.now, q });
      throw new Error("upstream 503");
    };
    const warn = console.warn;
    console.warn = () => {};
    try {
      await run(db, engineWith(db, failing), up, DEC03_ENGINE_FEED, START, END);
    } finally {
      console.warn = warn;
    }
    const b = orderOf(db, fakeWallet(4), "45584620");
    expect(b.fills).toBe(CASE_EXPECTED.B.fills);
    expect(Math.round(b.usd)).toBe(CASE_EXPECTED.B.usd);
    expect(b.state).toBe("closed");
    expect(
      count(
        db,
        "SELECT COUNT(*) AS n FROM order_fills WHERE source = 'reread'",
      ),
    ).toBe(0);
    expect(
      count(
        db,
        "SELECT COUNT(*) AS n FROM order_rereads WHERE status <> 'error'",
      ),
    ).toBe(0);
    expect(
      count(db, "SELECT COUNT(*) AS n FROM orders WHERE state <> 'closed'"),
    ).toBe(0);
    db.close();
  });
});

// ---------------------------------------------------------------- 小场景

const T = 1_800_300_000;
const W = (n: number) => fakeWallet(100 + n);

/** 一笔假的成交（价格 0.5）。 */
const trade = (
  wallet: string,
  ts: number,
  usd: number,
  over: Partial<Trade> = {},
): Trade => ({
  proxyWallet: wallet,
  side: "BUY",
  asset: "7401",
  conditionId: "0xc7401",
  size: usd / 0.5,
  price: 0.5,
  timestamp: ts,
  title: "Demo market",
  slug: "demo",
  eventSlug: "demo-event",
  outcome: "Yes",
  outcomeIndex: 0,
  transactionHash: fakeTxHash(9000 + ts - T + usd),
  ...over,
});

describe("点名补读：预算、时限和收单", () => {
  it("8 张合单同一轮该收单：这一轮开始读 6 次、2 张等着，下一轮再读那 2 张；每轮都不超过 6 次", async () => {
    const db = openDb(":memory:");
    const up: Upstream = { now: T, calls: [] };
    const answers: RereadTrades = async (q) => {
      up.calls.push({ at: up.now, q });
      return { taker: [], all: [], truncated: false };
    };
    const engine = new OrderEngine({ db, rereadTrades: answers });
    engine.start(T - 10, 0, T - 10);
    const feed = Array.from({ length: 8 }, (_, i) => trade(W(i), T, 20_000));
    const rounds = await run(db, engine, up, feed, T, T + 200);
    const byRound = new Map<number, number>();
    for (const c of up.calls) byRound.set(c.at, (byRound.get(c.at) ?? 0) + 1);
    expect(Math.max(...byRound.values())).toBe(REREADS_PER_ROUND);
    // 触发那一轮 6 次，下一轮补上另外 2 次。
    expect([...byRound.values()].slice(0, 2)).toEqual([6, 2]);
    // 该收单的那一轮：6 张开始读收单那一次，2 张等着；等着的在下一轮读、再下一轮收单。
    const due = rounds.find((x) => x.r.closeWaiting > 0)!;
    expect(due.r.closeWaiting).toBe(8);
    expect(due.r.rereads).toBe(6);
    const next = rounds[rounds.indexOf(due) + 1];
    expect(next.r.closed).toBe(6);
    expect(next.r.closeWaiting).toBe(2);
    expect(next.r.rereads).toBe(2);
    expect(rounds[rounds.indexOf(due) + 2].r.closed).toBe(2);
    expect(count(db, "SELECT COUNT(*) AS n FROM order_rereads")).toBe(16);
    expect(
      count(db, "SELECT COUNT(*) AS n FROM orders WHERE state = 'closed'"),
    ).toBe(8);
    db.close();
  });

  it("超过 45 秒没回来：放弃（记 timeout），合单照常收单；之后才回来的不要", async () => {
    const db = openDb(":memory:");
    const up: Upstream = { now: T, calls: [] };
    const late: ((a: RereadAnswer) => void)[] = [];
    const hanging: RereadTrades = (q) => {
      up.calls.push({ at: up.now, q });
      return new Promise((resolve) => late.push(resolve));
    };
    const engine = new OrderEngine({ db, rereadTrades: hanging });
    engine.start(T - 10, 0, T - 10);
    const feed = [trade(W(1), T, 20_000)];
    const warn = console.warn;
    console.warn = () => {};
    let rounds: { now: number; r: OrderRoundResult }[];
    try {
      rounds = await run(db, engine, up, feed, T, T + 400);
      // 都放弃以后才回来：什么都不写。
      for (const resolve of late) {
        resolve({
          taker: [trade(W(1), T + 3, 100)],
          all: [trade(W(1), T + 3, 100)],
          truncated: false,
        });
      }
      await new Promise((resolve) => setImmediate(resolve));
      await run(db, engine, up, feed, T + 404, T + 420);
    } finally {
      console.warn = warn;
    }
    const o = orderOf(db, W(1).toLowerCase(), "7401");
    expect(o.state).toBe("closed");
    expect(o.fills).toBe(1);
    expect(
      db.prepare("SELECT kind, status FROM order_rereads ORDER BY kind").all(),
    ).toEqual([
      { kind: "close", status: "timeout" },
      { kind: "fire", status: "timeout" },
    ]);
    // 静默 135 秒该收单，收单那一次等了 45 秒才放弃。
    const closedAt = rounds.find((x) => x.r.closed > 0)!.now;
    const firstDue = rounds.find((x) => x.r.closeWaiting > 0)!.now;
    expect(closedAt - firstDue).toBeGreaterThanOrEqual(REREAD_TIMEOUT_SEC);
    expect(closedAt - firstDue).toBeLessThan(REREAD_TIMEOUT_SEC + 2 * STEP);
    db.close();
  });

  it("开关在合单等着收单时关掉：下一轮直接收单，在读的回来以后不落库（记 dropped）", async () => {
    const db = openDb(":memory:");
    const up: Upstream = { now: T, calls: [] };
    const late: ((a: RereadAnswer) => void)[] = [];
    const hanging: RereadTrades = (q) => {
      up.calls.push({ at: up.now, q });
      return new Promise((resolve) => late.push(resolve));
    };
    const engine = new OrderEngine({ db, rereadTrades: hanging });
    engine.start(T - 10, 0, T - 10);
    const feed = [trade(W(2), T, 20_000)];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const rounds = await run(db, engine, up, feed, T, T + 140);
    warn.mockRestore();
    expect(rounds[rounds.length - 1].r.closeWaiting).toBe(1);
    const off = await run(db, engine, up, feed, T + 144, T + 148, {
      config: OFF,
    });
    expect(off[0].r.closed).toBe(1);
    for (const resolve of late) {
      resolve({
        taker: [trade(W(2), T + 3, 100)],
        all: [trade(W(2), T + 3, 100)],
        truncated: false,
      });
    }
    await new Promise((resolve) => setImmediate(resolve));
    await run(db, engine, up, feed, T + 152, T + 156);
    expect(orderOf(db, W(2).toLowerCase(), "7401").fills).toBe(1);
    // 触发时那一次早就 45 秒没回来、放弃了；收单那一次在读的时候开关关了。
    expect(
      db.prepare("SELECT kind, status FROM order_rereads ORDER BY kind").all(),
    ).toEqual([
      { kind: "close", status: "dropped" },
      { kind: "fire", status: "timeout" },
    ]);
    db.close();
  });

  it("重启后第一轮该收单、等补读的合单，读完以后照样按 restart 收单", async () => {
    const db = openDb(":memory:");
    const up: Upstream = { now: T, calls: [] };
    const feed = [trade(W(3), T, 20_000)];
    const first = new OrderEngine({ db, rereadTrades: fakeReread(up) });
    first.start(T - 10, 0, T - 10);
    await run(db, first, up, feed, T, T + 20);
    first.stop();
    // 停了 10 分钟再起来：那张合单早该收了。
    const second = new OrderEngine({ db, rereadTrades: fakeReread(up) });
    second.start(T + 620, 0, T + 620);
    const rounds = await run(db, second, up, feed, T + 620, T + 640);
    expect(rounds[0].r.closeWaiting).toBe(1);
    expect(orderOf(db, W(3).toLowerCase(), "7401")).toMatchObject({
      state: "closed",
      close_reason: "restart",
    });
    db.close();
  });
});

describe("pickRereadFills", () => {
  const w: RereadWindow = {
    orderId: 1,
    rootId: 1,
    wallet: W(5).toLowerCase(),
    asset: "7401",
    side: "BUY",
    conditionId: "0xc7401",
    start: T,
    end: T + 120,
    floorUsd: 2000,
    minPrice: 0,
    maxPrice: 0.95,
  };
  const t = (ts: number, usd: number, over: Partial<Trade> = {}) =>
    trade(W(5), ts, usd, over);

  it("计入合计的是时间窗里、同钱包同代币同方向、价格区间以内、低于抓取下限的吃单成交", () => {
    const taker = [
      t(T, 100),
      t(T + 120, 1999),
      t(T + 60, 2000), // 抓取下限以上：成交流的事
      t(T - 1, 100), // 时间窗之前
      t(T + 121, 100), // 时间窗之后
      t(T + 10, 100, { asset: "7402" }),
      t(T + 10, 100, { side: "SELL" }),
      trade(W(6), T + 10, 100),
      t(T + 10, 100, { price: 0.96, size: 100 / 0.96 }), // 价格区间以外
      t(T + 11, 0, { size: 0 }),
    ];
    const r = pickRereadFills(
      w,
      { taker, all: taker, truncated: false },
      T + 200,
    );
    expect(r.counted.map((f) => f.ts)).toEqual([T, T + 120]);
    expect(r.counted[0]).toMatchObject({
      wallet: W(5).toLowerCase(),
      anchored: false,
      caughtAt: T + 200,
    });
    expect(r.maker).toEqual([]);
  });

  it("挂单成交是连挂单一起的那份里多出来的：不看抓取下限和价格区间；截断了就不写；同一笔只留一次", () => {
    const taker = [t(T + 5, 100)];
    const all = [
      ...taker,
      t(T + 6, 5_000),
      t(T + 7, 100, { price: 0.97, size: 100 / 0.97 }),
      t(T + 7, 100, { price: 0.97, size: 100 / 0.97 }),
      t(T + 200, 100),
      t(T + 8, 100, { asset: "7402" }),
    ];
    const r = pickRereadFills(w, { taker, all, truncated: false }, T + 300);
    expect(r.counted.map((f) => f.ts)).toEqual([T + 5]);
    expect(r.maker.map((f) => f.ts)).toEqual([T + 6, T + 7]);
    const cut = pickRereadFills(w, { taker, all, truncated: true }, T + 300);
    expect(cut.counted).toHaveLength(1);
    expect(cut.maker).toEqual([]);
  });
});

describe("rereadVia", () => {
  it("先读连挂单一起的，再读只要吃单的；条件原样带上，任何一份截断都算截断", async () => {
    const seen: WalletTradesQuery[] = [];
    const read = rereadVia(async (q) => {
      seen.push(q);
      return {
        rows: [trade(W(7), T, 100)],
        truncated: q.takerOnly === false,
      };
    });
    const a = await read({
      wallet: "0xabc",
      conditionId: "0xc1",
      side: "SELL",
      start: T,
      end: T + 120,
    });
    expect(seen.map((q) => q.takerOnly)).toEqual([false, true]);
    expect(seen[0]).toMatchObject({
      wallet: "0xabc",
      condition: "0xc1",
      side: "SELL",
      start: T,
      end: T + 120,
    });
    expect(a.truncated).toBe(true);
    expect(a.taker).toHaveLength(1);
    expect(a.all).toHaveLength(1);
  });
});

describe("appendRereadFills 和收单的闸", () => {
  const fill = (n: number, ts: number, usd: number): EngineFill => ({
    key: `0xr${n}:7401:${W(8).toLowerCase()}:BUY:${usd}`,
    wallet: W(8).toLowerCase(),
    asset: "7401",
    side: "BUY",
    conditionId: "0xc7401",
    outcome: "Yes",
    outcomeIndex: 0,
    title: "Demo market",
    slug: "demo",
    eventSlug: "demo-event",
    ts,
    size: usd / 0.5,
    price: 0.5,
    usd,
    tx: `0xr${n}`,
    caughtAt: ts + 5,
    anchored: false,
  });
  const persist = (db: DB, fills: EngineFill[]) =>
    persistOrder(db, {
      fills,
      nowSec: T + 10,
      gapSec: 120,
      maxSpanSec: 600,
      trackHours: 24,
      smallOnly: false,
      smart: false,
      mode: "shadow",
      paramsHash: "h",
      ruleVersion: 1,
    })!;

  it("计入的加进合单和链的合计，首末时间和锚点不动，版本号加一；挂单成交只让版本号加一；重复的跳过；卖出合单不接", () => {
    const db = openDb(":memory:");
    const res = persist(db, [
      { ...fill(1, T, 20_000), anchored: true },
      fill(2, T + 30, 5_000),
    ]);
    const id = res.order.id;
    const before = db.prepare("SELECT * FROM orders WHERE id = ?").get(id) as {
      rev: number;
      first_ts: number;
      last_ts: number;
    };
    const chainRev = () =>
      (
        db
          .prepare("SELECT rev FROM order_chains WHERE root_id = ?")
          .get(id) as { rev: number }
      ).rev;
    const rev0 = chainRev();
    const w1 = appendRereadFills(
      db,
      id,
      [fill(3, T + 100, 300), fill(4, T + 140, 200)],
      [],
      T + 300,
    );
    expect(w1).toEqual({
      rootId: id,
      added: 2,
      addedUsd: 500,
      maker: 0,
      makerUsd: 0,
    });
    const after = db.prepare("SELECT * FROM orders WHERE id = ?").get(id) as {
      fills: number;
      usd: number;
      shares: number;
      vwap: number;
      first_ts: number;
      last_ts: number;
      anchored: number;
      rev: number;
      max_price: number;
    };
    expect(after).toMatchObject({
      fills: 4,
      usd: 25_500,
      shares: 51_000,
      first_ts: before.first_ts,
      last_ts: before.last_ts,
      anchored: 1,
      rev: before.rev + 1,
    });
    expect(after.vwap).toBeCloseTo(0.5, 9);
    expect(chainRev()).toBe(rev0 + 1);
    // 同样的再来一遍：一笔都不写，版本号不动。
    const again = appendRereadFills(
      db,
      id,
      [fill(3, T + 100, 300)],
      [],
      T + 304,
    );
    expect(again.added).toBe(0);
    expect(chainRev()).toBe(rev0 + 1);
    // 只有挂单成交：合计不动，版本号加一。
    const m = appendRereadFills(db, id, [], [fill(5, T + 50, 900)], T + 308);
    expect(m).toMatchObject({ added: 0, maker: 1, makerUsd: 900 });
    expect(
      db.prepare("SELECT fills, usd FROM orders WHERE id = ?").get(id) as {
        fills: number;
        usd: number;
      },
    ).toEqual({ fills: 4, usd: 25_500 });
    expect(chainRev()).toBe(rev0 + 2);
    expect(
      db
        .prepare(
          "SELECT taker, counted, source, caught_at FROM order_fills WHERE dedup_key = ?",
        )
        .get(fill(5, T + 50, 900).key),
    ).toEqual({ taker: 0, counted: 0, source: "reread", caught_at: T + 308 });
    // 买入链上的卖出合单：不接。
    const exit = persistExit(db, {
      rootId: id,
      fills: [{ ...fill(6, T + 60, 3_000), side: "SELL", key: "0xsell6" }],
      nowSec: T + 70,
      gapSec: 120,
      maxSpanSec: 600,
      mode: "shadow",
      smart: false,
      paramsHash: "h",
      ruleVersion: 1,
    })!;
    expect(
      appendRereadFills(
        db,
        exit.order.id,
        [{ ...fill(7, T + 61, 100), side: "SELL" }],
        [],
        T + 400,
      ),
    ).toEqual({ rootId: null, added: 0, addedUsd: 0, maker: 0, makerUsd: 0 });
    db.close();
  });

  it("另一个进程正在读收单那一次：这边也等，超过 45 秒才收；读完了就收", () => {
    const db = openDb(":memory:");
    const res = persist(db, [{ ...fill(1, T, 20_000), anchored: true }]);
    const id = res.order.id;
    const q = new OrderRereads(db, async () => ({
      taker: [],
      all: [],
      truncated: false,
    }));
    db.prepare(
      "INSERT INTO order_rereads (order_id, kind, root_id, status, at, start_ts, end_ts) VALUES (?, 'close', ?, 'running', ?, ?, ?)",
    ).run(id, id, T + 200, T, T + 120);
    expect(q.mayClose(id, T + 210)).toBe(false);
    expect(q.mayClose(id, T + 200 + REREAD_TIMEOUT_SEC)).toBe(true);
    db.prepare("UPDATE order_rereads SET status = 'ok' WHERE order_id = ?").run(
      id,
    );
    expect(q.mayClose(id, T + 210)).toBe(true);
    // 还没读过：先不收，排上收单那一次。
    db.prepare("DELETE FROM order_rereads").run();
    expect(q.mayClose(id, T + 210)).toBe(false);
    expect(q.queued).toEqual({ fire: 0, close: 1 });
    // 别的进程已经把它收了：能收（由收单那一步处理）。
    db.prepare("UPDATE orders SET state = 'closed' WHERE id = ?").run(id);
    expect(q.mayClose(id, T + 214)).toBe(true);
    expect(q.queued).toEqual({ fire: 0, close: 0 });
    db.close();
  });
});
