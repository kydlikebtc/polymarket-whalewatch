import { describe, expect, it } from "vitest";
import { DEFAULT_CONDITIONS, type AlertConditions } from "../alertConditions";
import { runAlertCycle } from "../alertEngine";
import { openDb, type DB } from "../db";
import { dedupKey } from "../trades";
import type { Trade } from "../types";
import { DEFAULT_ORDER_ENGINE, type OrderEngineConfig } from "./config";
import { OrderEngine } from "./engine";
import { CASE_EXPECTED, DEC03_ENGINE_FEED } from "./fixtures/cases";
import { fakeTxHash, fakeWallet } from "./fixtures/dec03";

// 合单引擎（拆单聚合 S10）的验收。上游是假的：每一轮只给成交时间已经过了 LAG 秒的成交（新的在前，
// 和成交流一样），逐笔规则和引擎拿同一份；逐笔规则不推送，只写 alerts（没有冷却），每写一行就
// 通过 onMatched 告诉引擎。时钟一律注入。

const LAG = 5;
const STEP = 4;

const visible = (feed: readonly Trade[], nowSec: number): Trade[] =>
  feed
    .filter((t) => t.timestamp + LAG <= nowSec && t.timestamp >= nowSec - 3600)
    .sort((a, b) => b.timestamp - a.timestamp);

interface RoundOpts {
  conditions?: AlertConditions;
  config?: OrderEngineConfig;
  minTimestamp: number;
}

async function round(
  db: DB,
  engine: OrderEngine,
  trades: Trade[],
  nowSec: number,
  opts: RoundOpts,
) {
  const conditions = opts.conditions ?? DEFAULT_CONDITIONS;
  await runAlertCycle({
    db,
    fetchTrades: async () => [...trades],
    conditions,
    getAges: async () => ({}),
    minTimestamp: opts.minTimestamp,
    nowSec,
    onMatched: engine.noteMatched,
  });
  return engine.runRound({
    trades,
    conditions,
    config: opts.config ?? DEFAULT_ORDER_ENGINE,
    nowSec,
  });
}

/** 一个引擎从 fromSec 跑到 toSec，每 STEP 秒一轮。 */
async function run(
  db: DB,
  engine: OrderEngine,
  feed: readonly Trade[],
  fromSec: number,
  toSec: number,
  opts: RoundOpts,
) {
  for (let now = fromSec; now <= toSec; now += STEP) {
    await round(db, engine, visible(feed, now), now, opts);
  }
}

const FIRST = DEC03_ENGINE_FEED[0].timestamp;
const LAST = DEC03_ENGINE_FEED[DEC03_ENGINE_FEED.length - 1].timestamp;
const START = FIRST - 10;
const END = LAST + 300;

function freshEngine(db: DB, startTs = START): OrderEngine {
  const e = new OrderEngine({ db });
  e.start(startTs, DEFAULT_ORDER_ENGINE.maxSpanSec, startTs);
  return e;
}

interface OrderRow {
  id: number;
  root_id: number;
  seq: number;
  role: string;
  wallet: string;
  asset: string;
  side: string;
  first_ts: number;
  last_ts: number;
  fills: number;
  usd: number;
  shares: number;
  vwap: number;
  anchored: number;
  anchored_usd: number;
  small_only: number;
  state: string;
  close_reason: string | null;
  closed_at: number | null;
  fired_at: number;
  mode: string;
}

const ordersOf = (db: DB, wallet: string, asset?: string): OrderRow[] =>
  db
    .prepare(
      `SELECT * FROM orders WHERE wallet = ? ${asset ? "AND asset = ?" : ""} ORDER BY first_ts, id`,
    )
    .all(...(asset ? [wallet, asset] : [wallet])) as OrderRow[];

const count = (db: DB, sql: string, ...args: unknown[]): number =>
  (db.prepare(sql).get(...args) as { n: number }).n;

/** 库里合单、明细、事件、链的内容（不含编号和时刻），两个库比较用。 */
function snapshot(db: DB) {
  return {
    orders: db
      .prepare(
        `SELECT wallet, asset, side, seq, role, first_ts, last_ts, fills, ROUND(usd, 4) AS usd,
                anchored, small_only, state, close_reason
           FROM orders ORDER BY wallet, asset, first_ts`,
      )
      .all(),
    fills: db
      .prepare(
        `SELECT f.dedup_key, f.anchored, o.wallet, o.asset, o.first_ts
           FROM order_fills f JOIN orders o ON o.id = f.order_id ORDER BY f.dedup_key`,
      )
      .all(),
    events: db
      .prepare(
        `SELECT e.kind, e.seq, ROUND(e.usd, 4) AS usd, o.wallet, o.asset, o.first_ts
           FROM order_events e JOIN orders o ON o.id = e.order_id
          ORDER BY o.wallet, o.asset, o.first_ts, e.kind`,
      )
      .all(),
    chains: db
      .prepare(
        `SELECT wallet, asset, side, orders, fills, ROUND(usd, 4) AS usd FROM order_chains
          ORDER BY wallet, asset, side, root_id`,
      )
      .all(),
  };
}

describe("合单引擎：整份夹具", () => {
  it("验收 1：每一条新写入的 alerts 大额行，在 order_fills 里都有同键的一行，并且属于一张已触发的合单", async () => {
    const db = openDb(":memory:");
    const engine = freshEngine(db);
    await run(db, engine, DEC03_ENGINE_FEED, START, END, {
      minTimestamp: START,
    });
    const alerts = db
      .prepare("SELECT dedup_key FROM alerts WHERE type IN ('large','smart')")
      .all() as { dedup_key: string }[];
    // 1 万美元以上、价格不超过 95¢ 的 35 笔。
    expect(alerts).toHaveLength(35);
    for (const a of alerts) {
      const row = db
        .prepare(
          `SELECT f.anchored, o.fired_at, o.state FROM order_fills f JOIN orders o ON o.id = f.order_id
            WHERE f.dedup_key = ?`,
        )
        .get(a.dedup_key) as
        | { anchored: number; fired_at: number; state: string }
        | undefined;
      expect(row, a.dedup_key).toBeDefined();
      expect(row!.anchored).toBe(1);
      expect(row!.fired_at).toBeGreaterThan(0);
    }
    // 跑到末笔之后 300 秒：全部收单，每张一条 final，每条链一条 open，影子运行不推送。
    expect(
      count(db, "SELECT COUNT(*) AS n FROM orders WHERE state <> 'closed'"),
    ).toBe(0);
    expect(
      count(db, "SELECT COUNT(*) AS n FROM order_events WHERE kind = 'final'"),
    ).toBe(count(db, "SELECT COUNT(*) AS n FROM orders"));
    expect(
      count(db, "SELECT COUNT(*) AS n FROM order_events WHERE kind = 'open'"),
    ).toBe(count(db, "SELECT COUNT(*) AS n FROM order_chains"));
    expect(
      count(
        db,
        "SELECT COUNT(*) AS n FROM order_events WHERE push_state <> '' OR mode <> 'shadow'",
      ),
    ).toBe(0);
    expect(
      count(db, "SELECT COUNT(*) AS n FROM orders WHERE mode <> 'shadow'"),
    ).toBe(0);
    // 合计只算明细：每张合单的笔数和金额等于它在 order_fills 里的行。
    const mismatch = db
      .prepare(
        `SELECT o.id FROM orders o
           LEFT JOIN (SELECT order_id, COUNT(*) AS n, SUM(usd) AS usd FROM order_fills GROUP BY order_id) f
             ON f.order_id = o.id
          WHERE o.fills <> COALESCE(f.n, 0) OR ABS(o.usd - COALESCE(f.usd, 0)) > 1e-6`,
      )
      .all();
    expect(mismatch).toEqual([]);
    // 95¢ 以上的成交一笔都没进合单。
    expect(
      count(db, "SELECT COUNT(*) AS n FROM order_fills WHERE price > 0.95"),
    ).toBe(0);
    db.close();
  });

  it("验收 2：五个案例的合单和夹具表一致", async () => {
    const db = openDb(":memory:");
    const engine = freshEngine(db);
    await run(db, engine, DEC03_ENGINE_FEED, START, END, {
      minTimestamp: START,
    });

    // A：一张 4 笔的合单，$259,307，454,924 份，均价 57¢，42 秒；第一轮看到的是同一秒的 2 笔。
    const a = ordersOf(db, fakeWallet(5), "61872865");
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({
      role: "root",
      seq: 0,
      fills: CASE_EXPECTED.A.fills,
      anchored: 4,
      small_only: 0,
      state: "closed",
      close_reason: "gap",
    });
    expect(Math.round(a[0].usd)).toBe(CASE_EXPECTED.A.usd);
    expect(Math.round(a[0].shares)).toBe(CASE_EXPECTED.A.shares);
    expect(a[0].vwap).toBeCloseTo(0.57, 6);
    expect(a[0].last_ts - a[0].first_ts).toBe(CASE_EXPECTED.A.durationSec);
    const aOpen = db
      .prepare(
        "SELECT usd, payload FROM order_events WHERE root_id = ? AND kind = 'open'",
      )
      .get(a[0].root_id) as { usd: number; payload: string };
    expect(Math.round(aOpen.usd)).toBe(CASE_EXPECTED.A.firstUsd);
    expect(JSON.parse(aOpen.payload).fills).toBe(2);
    const aFinal = db
      .prepare(
        "SELECT usd, payload FROM order_events WHERE root_id = ? AND kind = 'final'",
      )
      .get(a[0].root_id) as { usd: number; payload: string };
    expect(Math.round(aFinal.usd)).toBe(CASE_EXPECTED.A.usd);
    expect(JSON.parse(aFinal.payload)).toMatchObject({
      fills: 4,
      durationSec: 42,
      reason: "gap",
    });

    // B：一张 7 笔的合单（2,000 美元以下的 3 笔不进），$76,898，119 秒。
    const b = ordersOf(db, fakeWallet(4), "45584620");
    expect(b).toHaveLength(1);
    expect(b[0].fills).toBe(CASE_EXPECTED.B.fills);
    expect(Math.round(b[0].usd)).toBe(CASE_EXPECTED.B.usd);
    expect(b[0].last_ts - b[0].first_ts).toBe(CASE_EXPECTED.B.durationSec);
    // 7 笔里 5 笔单独过 1 万美元，是锚点。
    expect(b[0].anchored).toBe(5);

    // C：一条链上的三张合单，$58,500、$9,000、$143,640，链累计 $211,140，均价 75.7¢。
    const c = ordersOf(db, fakeWallet(3), "63645462");
    expect(c.map((o) => Math.round(o.usd))).toEqual([
      ...CASE_EXPECTED.C.orders,
    ]);
    expect(c.map((o) => o.role)).toEqual(["root", "add", "add"]);
    expect(c.map((o) => o.seq)).toEqual([0, 1, 2]);
    expect(new Set(c.map((o) => o.root_id)).size).toBe(1);
    expect(c[0].root_id).toBe(c[0].id);
    // 第二张那一笔 $9,000 不过门槛，链活跃时照样挂上来。
    expect(c[1].anchored).toBe(0);
    const chain = db
      .prepare("SELECT * FROM order_chains WHERE root_id = ?")
      .get(c[0].root_id) as {
      orders: number;
      fills: number;
      usd: number;
      vwap: number;
    };
    expect(chain.orders).toBe(3);
    expect(chain.fills).toBe(4);
    expect(Math.round(chain.usd)).toBe(CASE_EXPECTED.C.chainUsd);
    expect(chain.vwap).toBeCloseTo(CASE_EXPECTED.C.chainVwap, 3);
    // 一条链只有一条 open，三张各一条 final；第三张把累计从读者已知的 $58,500 带到 $211,140，跨了
    // 档，写一条加码（S12）。
    expect(
      db
        .prepare(
          "SELECT kind, seq FROM order_events WHERE root_id = ? ORDER BY kind, seq",
        )
        .all(c[0].root_id),
    ).toEqual([
      { kind: "add", seq: 0 },
      { kind: "final", seq: 0 },
      { kind: "final", seq: 1 },
      { kind: "final", seq: 2 },
      { kind: "open", seq: 0 },
    ]);

    // D：两个代币上各一张合单，$40,515 和 $24,203，互不合并。
    for (const [asset, usd] of Object.entries(CASE_EXPECTED.D.orders)) {
      const d = ordersOf(db, fakeWallet(4), asset);
      expect(d, asset).toHaveLength(1);
      expect(Math.round(d[0].usd), asset).toBe(usd);
      expect(d[0].role).toBe("root");
    }
    expect(ordersOf(db, fakeWallet(4), "10660804")[0].root_id).not.toBe(
      ordersOf(db, fakeWallet(4), "95540969")[0].root_id,
    );

    // E：都在 95¢ 以上，没有合单，也没有账本行。
    expect(ordersOf(db, fakeWallet(22))).toHaveLength(CASE_EXPECTED.E.orders);
    expect(
      count(
        db,
        "SELECT COUNT(*) AS n FROM alerts WHERE lower(json_extract(payload, '$.proxyWallet')) = ?",
        fakeWallet(22),
      ),
    ).toBe(0);
    db.close();
  });

  it("验收 4：两个引擎实例对同一个库跑同一份夹具，合单、明细、事件都不重复", async () => {
    const solo = openDb(":memory:");
    const soloEngine = freshEngine(solo);
    await run(solo, soloEngine, DEC03_ENGINE_FEED, START, END, {
      minTimestamp: START,
    });

    const db = openDb(":memory:");
    const x = freshEngine(db);
    const y = freshEngine(db);
    let i = 0;
    for (let now = START; now <= END; now += STEP) {
      const trades = visible(DEC03_ENGINE_FEED, now);
      // 交替谁先：两个进程谁都可能先抢到逐笔提醒。
      const order = i++ % 3 === 0 ? [y, x] : [x, y];
      for (const e of order) {
        await round(db, e, trades, now, { minTimestamp: START });
      }
    }
    expect(snapshot(db)).toEqual(snapshot(solo));
    // 同一张合单的 final、同一条链的 open 各只有一条。
    expect(
      db
        .prepare(
          "SELECT root_id, kind, seq, COUNT(*) AS n FROM order_events GROUP BY root_id, kind, seq HAVING n > 1",
        )
        .all(),
    ).toEqual([]);
    solo.close();
    db.close();
  });
});

describe("合单引擎：收单", () => {
  const T = 1_800_000_000;
  const fill = (
    n: number,
    ts: number,
    usd: number,
    over: Partial<Trade> = {},
  ): Trade => ({
    proxyWallet: fakeWallet(90),
    side: "BUY",
    asset: "7001",
    conditionId: "0xc7001",
    size: usd / 0.5,
    price: 0.5,
    timestamp: ts,
    title: "Demo market",
    slug: "demo",
    eventSlug: "demo-event",
    outcome: "Yes",
    outcomeIndex: 0,
    transactionHash: fakeTxHash(9000 + n),
    ...over,
  });

  it("验收 3：单笔成交的合单在末笔之后 135 秒起的第一轮收单，产生一条 final", async () => {
    const db = openDb(":memory:");
    const engine = freshEngine(db, T - 60);
    const feed = [fill(1, T, 20_000)];
    const opts = { minTimestamp: T - 60 };
    for (let now = T + LAG; now <= T + 134; now += 1) {
      await round(db, engine, visible(feed, now), now, opts);
    }
    const before = ordersOf(db, fakeWallet(90));
    expect(before).toHaveLength(1);
    expect(before[0].state).toBe("open");
    expect(
      count(db, "SELECT COUNT(*) AS n FROM order_events WHERE kind = 'final'"),
    ).toBe(0);
    await round(db, engine, visible(feed, T + 135), T + 135, opts);
    const after = ordersOf(db, fakeWallet(90));
    expect(after[0]).toMatchObject({
      state: "closed",
      close_reason: "gap",
      closed_at: T + 135,
      fills: 1,
    });
    expect(
      db.prepare("SELECT kind, seq FROM order_events ORDER BY id").all(),
    ).toEqual([
      { kind: "open", seq: 0 },
      { kind: "final", seq: 0 },
    ]);
    // 再跑几轮也不会再写。
    for (let now = T + 136; now <= T + 160; now += STEP) {
      await round(db, engine, visible(feed, now), now, opts);
    }
    expect(count(db, "SELECT COUNT(*) AS n FROM order_events")).toBe(2);
    db.close();
  });

  it("同键来了一笔接不上的新成交：前一张照样等到末笔之后 135 秒才收单，新成交开链上的下一张", async () => {
    const db = openDb(":memory:");
    const engine = freshEngine(db, T - 60);
    const k = (n: number, ts: number) =>
      fill(n, ts, 20_000, { proxyWallet: fakeWallet(95), asset: "7105" });
    // 第二笔离第一笔 125 秒（间隔 120 秒，接不上），T+130 就看得到：这时第一张的宽限还没过完。
    const feed = [k(1, T), k(2, T + 125)];
    const opts = { minTimestamp: T - 60 };
    for (let now = T + LAG; now <= T + 134; now += 1) {
      await round(db, engine, visible(feed, now), now, opts);
    }
    expect(
      ordersOf(db, fakeWallet(95)).map((o) => [
        o.first_ts - T,
        o.role,
        o.state,
      ]),
    ).toEqual([
      [0, "root", "open"],
      [125, "add", "open"],
    ]);
    await round(db, engine, visible(feed, T + 135), T + 135, opts);
    const after = ordersOf(db, fakeWallet(95));
    expect(after[0]).toMatchObject({
      state: "closed",
      close_reason: "gap",
      closed_at: T + 135,
    });
    expect(after[1]).toMatchObject({ role: "add", state: "open", fills: 1 });
    db.close();
  });

  it("从首笔起满最长时长（再加 15 秒宽限）强制收单，之后的成交开下一张、挂在同一条链上", async () => {
    const db = openDb(":memory:");
    const engine = freshEngine(db, T - 60);
    // 每 100 秒一笔，一直不停：600 秒之后的那一笔开下一张。
    const feed = Array.from({ length: 9 }, (_, i) =>
      fill(10 + i, T + i * 100, 15_000),
    );
    await run(db, engine, feed, T, T + 1200, { minTimestamp: T - 60 });
    const orders = ordersOf(db, fakeWallet(90));
    expect(orders.map((o) => [o.first_ts - T, o.last_ts - T, o.role])).toEqual([
      [0, 600, "root"],
      [700, 800, "add"],
    ]);
    expect(orders[0].close_reason).toBe("span");
    expect(orders[1].close_reason).toBe("gap");
    db.close();
  });

  it("验收 5：跑到一半重启，未收单的接着累计，已超时的在第一轮收单记 restart，库里的成交不重复计入", async () => {
    const db = openDb(":memory:");
    const opts1 = { minTimestamp: T - 60 };
    const k1 = (n: number, ts: number) =>
      fill(n, ts, 15_000, { proxyWallet: fakeWallet(91), asset: "7101" });
    const k2 = (n: number, ts: number) =>
      fill(n, ts, 20_000, { proxyWallet: fakeWallet(92), asset: "7102" });
    const k3 = (n: number, ts: number) =>
      fill(n, ts, 4_000, { proxyWallet: fakeWallet(93), asset: "7103" });
    // K1：一张一直在进成交的合单，重启前后都有；K2：停机时还没收单（末笔 T+120，T+255 才到时候），
    // 重启时已经静默超时；K3：重启前还是候选会话（两笔小单，合计 $8,000 不过门槛），重启后第三笔
    // 才过门槛。
    const before = [
      k2(1, T + 120),
      k1(2, T + 100),
      k1(3, T + 160),
      k3(4, T + 200),
      k3(5, T + 210),
      k1(6, T + 220),
    ];
    const after = [k1(7, T + 300), k3(8, T + 290), k1(9, T + 350)];
    const feed = [...before, ...after];

    const e1 = freshEngine(db, T - 60);
    await run(db, e1, feed, T, T + 228, opts1);
    expect(ordersOf(db, fakeWallet(91))[0]).toMatchObject({
      fills: 3,
      state: "open",
    });
    expect(ordersOf(db, fakeWallet(92))[0]).toMatchObject({
      fills: 1,
      state: "open",
    });
    expect(ordersOf(db, fakeWallet(93))).toHaveLength(0);

    // 进程在 T+228 停掉，T+285 重启：逐笔规则从最后见过的成交接着回补，引擎的起算时刻就是它。
    const maxSeen = (
      db.prepare("SELECT MAX(ts) AS ts FROM seen_trades").get() as {
        ts: number;
      }
    ).ts;
    expect(maxSeen).toBe(T + 220);
    const e2 = new OrderEngine({ db });
    e2.start(maxSeen, DEFAULT_ORDER_ENGINE.maxSpanSec, T + 285);
    const opts2 = { minTimestamp: maxSeen };
    await round(db, e2, visible(feed, T + 285), T + 285, opts2);
    // K2 末笔在 T+120，重启后第一轮就收单，原因 restart。
    expect(ordersOf(db, fakeWallet(92))[0]).toMatchObject({
      state: "closed",
      close_reason: "restart",
      closed_at: T + 285,
    });
    await run(db, e2, feed, T + 289, T + 600, opts2);

    // K1：重启前的 3 笔回看时又吃到一遍，不重复计入；重启后的 2 笔并进同一张。
    const k1o = ordersOf(db, fakeWallet(91));
    expect(k1o).toHaveLength(1);
    expect(k1o[0]).toMatchObject({
      fills: 5,
      state: "closed",
      close_reason: "gap",
    });
    expect(k1o[0].usd).toBeCloseTo(75_000, 6);
    // K3：起算时刻之前的两笔只计入合计，重启后那一笔触发，全小单。
    const k3o = ordersOf(db, fakeWallet(93));
    expect(k3o).toHaveLength(1);
    expect(k3o[0]).toMatchObject({ fills: 3, small_only: 1, anchored: 0 });
    expect(k3o[0].usd).toBeCloseTo(12_000, 6);
    expect(count(db, "SELECT COUNT(*) AS n FROM order_fills")).toBe(
      feed.length,
    );
    // 抓到时刻：重启后才落库、却发生在重启之前的（K3 前两笔）记 null，延迟读数不算它们；
    // 重启前落库的照旧，重启后发生的记那一轮。
    const caught = new Map(
      (
        db
          .prepare("SELECT ts, caught_at FROM order_fills ORDER BY ts")
          .all() as { ts: number; caught_at: number | null }[]
      ).map((r) => [r.ts, r.caught_at]),
    );
    expect(caught.get(T + 200)).toBeNull();
    expect(caught.get(T + 210)).toBeNull();
    for (const ts of [T + 100, T + 120, T + 160, T + 220]) {
      expect(caught.get(ts)).toBeLessThanOrEqual(T + 228);
    }
    for (const ts of [T + 290, T + 300, T + 350]) {
      expect(caught.get(ts)).toBeGreaterThan(T + 285);
    }
    db.close();
  });
  it("重启后回看到的、早于起算时刻的成交不挂到活跃的链上；起算之后的照挂", async () => {
    const db = openDb(":memory:");
    const k = (n: number, ts: number, usd: number) =>
      fill(n, ts, usd, { proxyWallet: fakeWallet(94), asset: "7104" });
    // T+10 一笔 $4,000：自己不过门槛，第一个进程丢掉了；T+300 一笔 $15,000 开了链。
    const feed = [k(1, T + 10, 4_000), k(2, T + 300, 15_000)];
    const e1 = freshEngine(db, T);
    await run(db, e1, feed, T, T + 500, { minTimestamp: T });
    expect(ordersOf(db, fakeWallet(94))).toHaveLength(1);

    // 重启：起算时刻是最后见过的成交 T+300，回看 600 秒又吃到 T+10 那一笔。它在链开始之前，不挂上去。
    const e2 = new OrderEngine({ db });
    e2.start(T + 300, DEFAULT_ORDER_ENGINE.maxSpanSec, T + 520);
    const feed2 = [...feed, k(3, T + 530, 3_000)];
    await run(db, e2, feed2, T + 520, T + 800, { minTimestamp: T + 300 });
    const o = ordersOf(db, fakeWallet(94));
    expect(o.map((r) => [r.role, r.first_ts - T, Math.round(r.usd)])).toEqual([
      ["root", 300, 15_000],
      ["add", 530, 3_000],
    ]);
    expect(
      count(db, "SELECT COUNT(*) AS n FROM order_fills WHERE ts = ?", T + 10),
    ).toBe(0);
    db.close();
  });
});

describe("合单引擎：触发", () => {
  const T = 1_800_100_000;
  const fill = (
    n: number,
    ts: number,
    usd: number,
    over: Partial<Trade> = {},
  ): Trade => ({
    proxyWallet: fakeWallet(95),
    side: "BUY",
    asset: "7201",
    conditionId: "0xc7201",
    size: usd / 0.4,
    price: 0.4,
    timestamp: ts,
    title: "Demo market",
    slug: "demo",
    eventSlug: "demo-event",
    outcome: "Yes",
    outcomeIndex: 0,
    transactionHash: fakeTxHash(9500 + n),
    ...over,
  });

  it("验收 8：全小单合单落库，small_only 为 1，没有对应的 alerts 行", async () => {
    const db = openDb(":memory:");
    const engine = freshEngine(db, T - 60);
    const feed = [
      fill(1, T, 4_000),
      fill(2, T + 30, 4_000),
      fill(3, T + 70, 4_000),
    ];
    await run(db, engine, feed, T, T + 300, { minTimestamp: T - 60 });
    const o = ordersOf(db, fakeWallet(95));
    expect(o).toHaveLength(1);
    expect(o[0]).toMatchObject({
      fills: 3,
      small_only: 1,
      anchored: 0,
      role: "root",
    });
    expect(o[0].usd).toBeCloseTo(12_000, 6);
    // 第三笔进来时合计才过 1 万美元，就在那一轮触发：T+70 的成交 T+75 起看得到，从 T 起每 4 秒
    // 一轮，第一轮是 T+76。
    expect(o[0].fired_at).toBe(T + 76);
    expect(count(db, "SELECT COUNT(*) AS n FROM alerts")).toBe(0);
    db.close();
  });

  it("合计不过门槛的会话静默超时就丢弃，不落库", async () => {
    const db = openDb(":memory:");
    const engine = freshEngine(db, T - 60);
    const feed = [fill(1, T, 4_000), fill(2, T + 30, 4_000)];
    await run(db, engine, feed, T, T + 300, { minTimestamp: T - 60 });
    expect(count(db, "SELECT COUNT(*) AS n FROM orders")).toBe(0);
    expect(engine.sizes().candidates).toBe(0);
    db.close();
  });

  it("有一笔单独过门槛、逐笔规则却没认可（比如只推聪明钱）的会话不算全小单，不触发", async () => {
    const db = openDb(":memory:");
    const engine = freshEngine(db, T - 60);
    const feed = [fill(1, T, 15_000), fill(2, T + 30, 4_000)];
    await run(db, engine, feed, T, T + 300, {
      minTimestamp: T - 60,
      conditions: { ...DEFAULT_CONDITIONS, smartOnly: true },
    });
    expect(count(db, "SELECT COUNT(*) AS n FROM orders")).toBe(0);
    expect(count(db, "SELECT COUNT(*) AS n FROM alerts")).toBe(0);
    db.close();
  });

  it("全小单路径照样判钱包条件：只推聪明钱时不在名单里的钱包不触发，在名单里的触发", async () => {
    const conditions = { ...DEFAULT_CONDITIONS, smartOnly: true };
    const feed = [
      fill(1, T, 6_000),
      fill(2, T + 20, 6_000),
      fill(3, T + 5, 6_000, { proxyWallet: fakeWallet(96) }),
      fill(4, T + 25, 6_000, { proxyWallet: fakeWallet(96) }),
    ];
    const db = openDb(":memory:");
    const engine = new OrderEngine({
      db,
      getSmart: (ws) =>
        Object.fromEntries(
          ws.filter((w) => w === fakeWallet(96)).map((w) => [w, {}]),
        ),
    });
    engine.start(T - 60, 600, T - 60);
    await run(db, engine, feed, T, T + 300, {
      minTimestamp: T - 60,
      conditions,
    });
    expect(ordersOf(db, fakeWallet(95))).toHaveLength(0);
    const smart = ordersOf(db, fakeWallet(96));
    expect(smart).toHaveLength(1);
    expect(smart[0]).toMatchObject({ small_only: 1, fills: 2 });
    expect(
      (
        db
          .prepare("SELECT smart FROM orders WHERE id = ?")
          .get(smart[0].id) as { smart: number }
      ).smart,
    ).toBe(1);
    db.close();
  });

  it("全小单路径上钱包年龄查不到就等下一轮，查到了再判", async () => {
    const conditions = { ...DEFAULT_CONDITIONS, maxAgeDays: 30 };
    let answer: Record<string, number | null> = {};
    const db = openDb(":memory:");
    const engine = new OrderEngine({ db, getAges: async () => answer });
    engine.start(T - 60, 600, T - 60);
    const feed = [fill(1, T, 6_000), fill(2, T + 20, 6_000)];
    const opts = { minTimestamp: T - 60, conditions };
    await run(db, engine, feed, T, T + 40, opts);
    expect(count(db, "SELECT COUNT(*) AS n FROM orders")).toBe(0);
    answer = { [fakeWallet(95)]: 3 };
    await run(db, engine, feed, T + 44, T + 300, opts);
    expect(ordersOf(db, fakeWallet(95))[0]).toMatchObject({
      small_only: 1,
      fills: 2,
    });
    db.close();
  });

  it("早于起算时刻的成交只计入合计，不触发", async () => {
    const db = openDb(":memory:");
    // 引擎在 T+100 才打开：之前那两笔 1 万美元以上的成交不触发（逐笔规则也当旧账）。
    const engine = freshEngine(db, T + 100);
    const feed = [fill(1, T + 50, 15_000), fill(2, T + 80, 15_000)];
    await run(db, engine, feed, T + 100, T + 400, { minTimestamp: T + 100 });
    expect(count(db, "SELECT COUNT(*) AS n FROM orders")).toBe(0);
    // 同一个会话里起算之后又来一笔：触发，前两笔计入合计。
    const db2 = openDb(":memory:");
    const e2 = freshEngine(db2, T + 100);
    const feed2 = [...feed, fill(3, T + 110, 15_000)];
    await run(db2, e2, feed2, T + 100, T + 400, { minTimestamp: T + 100 });
    const o = ordersOf(db2, fakeWallet(95));
    expect(o).toHaveLength(1);
    expect(o[0]).toMatchObject({ fills: 3, anchored: 1 });
    expect(o[0].usd).toBeCloseTo(45_000, 6);
    // 引擎打开之前发生的两笔不记抓到时刻（那时引擎没在跑，延迟没有意义）；之后那一笔记。
    expect(
      db2
        .prepare("SELECT ts, caught_at FROM order_fills ORDER BY ts")
        .all()
        .map((r) => {
          const { ts, caught_at } = r as { ts: number; caught_at: number };
          return [ts - T, caught_at == null ? null : caught_at - T];
        }),
    ).toEqual([
      [50, null],
      [80, null],
      [110, expect.any(Number)],
    ]);
    db.close();
    db2.close();
  });

  it("逐笔规则推迟到下一轮才认可的成交：引擎先按普通成交吃进，锚点下一轮补上", async () => {
    const db = openDb(":memory:");
    const engine = freshEngine(db, T - 60);
    const t1 = fill(1, T, 15_000);
    // 第一轮：逐笔规则还没认可（像钱包年龄没查到那样推迟），引擎只吃进。
    await engine.runRound({
      trades: [t1],
      conditions: DEFAULT_CONDITIONS,
      config: DEFAULT_ORDER_ENGINE,
      nowSec: T + 5,
    });
    expect(count(db, "SELECT COUNT(*) AS n FROM orders")).toBe(0);
    expect(engine.sizes().candidates).toBe(1);
    // 下一轮逐笔规则认可了它：锚点补上，触发。
    engine.noteMatched(t1);
    const r = await engine.runRound({
      trades: [t1],
      conditions: DEFAULT_CONDITIONS,
      config: DEFAULT_ORDER_ENGINE,
      nowSec: T + 9,
    });
    expect(r).toMatchObject({ anchored: 1, created: 1, opened: 1 });
    expect(ordersOf(db, fakeWallet(95))[0]).toMatchObject({
      anchored: 1,
      fills: 1,
    });
    db.close();
  });

  it("锚点晚到时候选会话已经丢了：按一笔新成交重新落库，账本行照样有合单", async () => {
    const db = openDb(":memory:");
    const engine = freshEngine(db, T - 60);
    const t1 = fill(1, T, 15_000);
    await engine.runRound({
      trades: [t1],
      conditions: DEFAULT_CONDITIONS,
      config: DEFAULT_ORDER_ENGINE,
      nowSec: T + 5,
    });
    await engine.runRound({
      trades: [t1],
      conditions: DEFAULT_CONDITIONS,
      config: DEFAULT_ORDER_ENGINE,
      nowSec: T + 200,
    });
    expect(engine.sizes().candidates).toBe(0);
    engine.noteMatched(t1);
    await engine.runRound({
      trades: [t1],
      conditions: DEFAULT_CONDITIONS,
      config: DEFAULT_ORDER_ENGINE,
      nowSec: T + 204,
    });
    const o = ordersOf(db, fakeWallet(95));
    expect(o).toHaveLength(1);
    expect(o[0]).toMatchObject({ anchored: 1, fills: 1 });
    expect(
      (
        db
          .prepare("SELECT anchored FROM order_fills WHERE dedup_key = ?")
          .get(dedupKey(t1)) as { anchored: number }
      ).anchored,
    ).toBe(1);
    db.close();
  });

  it("跟进链满 trackHours 之后同键再出手按新的根处理", async () => {
    const db = openDb(":memory:");
    const engine = freshEngine(db, T - 60);
    const config = { ...DEFAULT_ORDER_ENGINE, trackHours: 1 };
    const opts = { minTimestamp: T - 60, config };
    await run(db, engine, [fill(1, T, 15_000)], T, T + 200, opts);
    // 半小时后：链还在跟进期，小单也挂上来。
    await run(db, engine, [fill(2, T + 1800, 3_000)], T + 1800, T + 2000, opts);
    // 一个半小时后：链到期了，小单不挂；大单开新链。
    await run(db, engine, [fill(3, T + 5400, 3_000)], T + 5400, T + 5600, opts);
    await run(
      db,
      engine,
      [fill(4, T + 9000, 15_000)],
      T + 9000,
      T + 9200,
      opts,
    );
    const o = ordersOf(db, fakeWallet(95));
    expect(o.map((x) => [x.first_ts - T, x.role, x.seq])).toEqual([
      [0, "root", 0],
      [1800, "add", 1],
      [9000, "root", 0],
    ]);
    expect(count(db, "SELECT COUNT(*) AS n FROM order_chains")).toBe(2);
    db.close();
  });

  it("合单推送翻动：另一种模式的活跃链在下一轮结束、开着的合单收单（switch），之后按新模式开链；事件的 push_state 只在正式模式里用", async () => {
    const db = openDb(":memory:");
    const engine = freshEngine(db, T - 60);
    const shadow = { minTimestamp: T - 60, config: DEFAULT_ORDER_ENGINE };
    const live = {
      minTimestamp: T - 60,
      config: { ...DEFAULT_ORDER_ENGINE, push: "on" as const },
    };
    // 影子：开一张合单，还没收单。
    await run(db, engine, [fill(1, T, 15_000)], T, T + 8, shadow);
    expect(ordersOf(db, fakeWallet(95)).map((o) => [o.mode, o.state])).toEqual([
      ["shadow", "open"],
    ]);
    // 推送打开：下一轮影子链结束，开着的合单收单；同键的新成交按正式模式开新链。
    const r = await round(db, engine, [fill(2, T + 10, 15_000)], T + 16, live);
    expect(r.switched).toBe(1);
    expect(r.closed).toBe(1);
    const after = ordersOf(db, fakeWallet(95));
    expect(after.map((o) => [o.mode, o.role, o.state, o.close_reason])).toEqual(
      [
        ["shadow", "root", "closed", "switch"],
        ["live", "root", "open", null],
      ],
    );
    expect(
      db
        .prepare("SELECT mode, ended_reason FROM order_chains ORDER BY root_id")
        .all(),
    ).toEqual([
      { mode: "shadow", ended_reason: "switch" },
      { mode: "live", ended_reason: null },
    ]);
    expect(
      db
        .prepare("SELECT mode, kind, push_state FROM order_events ORDER BY id")
        .all(),
    ).toEqual([
      { mode: "shadow", kind: "open", push_state: "" },
      { mode: "shadow", kind: "final", push_state: "" },
      { mode: "live", kind: "open", push_state: "" },
    ]);
    // 同一种模式下再跑一轮不再清。
    const again = await round(db, engine, [], T + 20, live);
    expect(again.switched).toBe(0);
    // 推送关上：正式链结束，回到影子。
    const back = await round(db, engine, [], T + 24, shadow);
    expect(back.switched).toBe(1);
    expect(back.closed).toBe(1);
    expect(
      count(
        db,
        "SELECT COUNT(*) AS n FROM order_chains WHERE ended_reason IS NULL",
      ),
    ).toBe(0);
    db.close();
  });

  it("停下之后什么都不读不写，noteMatched 也不记", async () => {
    const db = openDb(":memory:");
    const engine = freshEngine(db, T - 60);
    engine.stop();
    expect(engine.running).toBe(false);
    const t1 = fill(1, T, 15_000);
    engine.noteMatched(t1);
    const r = await engine.runRound({
      trades: [t1],
      conditions: DEFAULT_CONDITIONS,
      config: DEFAULT_ORDER_ENGINE,
      nowSec: T + 5,
    });
    expect(r.ingested).toBe(0);
    expect(count(db, "SELECT COUNT(*) AS n FROM orders")).toBe(0);
    db.close();
  });
});
