import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../db";
import { readOrderDetail, readOrders, type OrderStateRow } from "./api";
import {
  ORDER_DETAIL_MAX_FILLS,
  ORDERS_DEFAULT_LIMIT,
  type OrdersQuery,
} from "./apiRules";
import {
  ORDER_EVENTS_END,
  ORDER_EVENTS_T as T,
  ORDER_EVENTS_WALLET,
  runOrderEvents,
} from "./fixtures/orderEvents";
import {
  ORDER_EVENT_COLUMNS,
  orderObjects,
  type OrderEventRow,
} from "./object";
import {
  eventChainSnapshot,
  eventOrderSnapshot,
  ORDER_FILLS_KEEP_DAYS,
} from "./store";

// 合单状态查询的读法（拆单聚合 S21，§25）。场景是 ./fixtures/orderEvents.ts 那个钱包：
//   链 1：根合单 1（$80k）、加码 2（$60k）、撤退 3（卖 $90k）；链 4：反手（$40k，flipOf 1）；
//   链 5：卖出链（$30k）；链 6：$20k；链 7：全小单（4 × $6k）。每张合单最后都收了单。

const NOW = ORDER_EVENTS_END + 60;

async function scenario(opts: { until?: number } = {}) {
  const db = openDb(":memory:");
  await runOrderEvents(db, opts);
  return db;
}

const query = (over: Partial<OrdersQuery> = {}): OrdersQuery => ({
  since: T - 100,
  minUsd: 0,
  wallet: null,
  conditionId: null,
  state: "all",
  limit: ORDERS_DEFAULT_LIMIT,
  cursor: null,
  ...over,
});

const ids = (rows: OrderStateRow[]) => rows.map((r) => r.id);

describe("合单列表", () => {
  it("按触发时刻倒序；身份、模式、规则版本照表里；撤退那张的方向写链的方向", async () => {
    const db = await scenario();
    const { rows, nextCursor } = readOrders(db, query());
    expect(ids(rows)).toEqual([7, 6, 5, 4, 3, 2, 1]);
    expect(nextCursor).toBeNull();
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i - 1].fired_at).toBeGreaterThanOrEqual(rows[i].fired_at);
    }
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(1)).toMatchObject({
      root_id: 1,
      role: "root",
      flip_of: null,
      wallet: ORDER_EVENTS_WALLET,
      condition_id: "0xc61",
      state: "closed",
      mode: "shadow",
      rule_version: 1,
      chain_side: "BUY",
      usd: 80_000,
      fills: 2,
    });
    expect(byId.get(3)).toMatchObject({
      root_id: 1,
      role: "exit",
      chain_side: "BUY",
    });
    expect(byId.get(4)).toMatchObject({ root_id: 4, role: "root", flip_of: 1 });
    expect(byId.get(5)).toMatchObject({ chain_side: "SELL" });
    expect(byId.get(7)).toMatchObject({ small_only: 1 });
    expect(rows.every((r) => r.closed_at != null)).toBe(true);
  });

  it("链的合计和首末时刻：和合单事件里 chain 同一个读法（eventChainSnapshot），读的是现在", async () => {
    const db = await scenario();
    const { rows } = readOrders(db, query());
    for (const r of rows) {
      const snap = eventChainSnapshot(db, r.root_id)!;
      expect(
        {
          usd: r.chain_usd,
          shares: r.chain_shares,
          vwap: r.chain_vwap,
          orders: r.chain_orders,
          fills: r.chain_fills,
          exitUsd: r.chain_exit_usd,
          exitShares: r.chain_exit_shares,
          firstTs: r.chain_first_ts,
          lastTs: r.chain_last_ts,
        },
        `order ${r.id}`,
      ).toEqual(snap);
      const own = eventOrderSnapshot(db, r.id)!;
      expect(
        {
          usd: r.usd,
          shares: r.shares,
          vwap: r.vwap,
          fills: r.fills,
          firstTs: r.first_ts,
          lastTs: r.last_ts,
          state: r.state,
          smallOnly: r.small_only === 1,
        },
        `order ${r.id}`,
      ).toEqual(own);
    }
    const chain1 = rows.find((r) => r.id === 3)!;
    expect(chain1).toMatchObject({
      chain_usd: 140_000,
      chain_orders: 2,
      chain_exit_usd: 90_000,
      chain_first_ts: T,
      chain_last_ts: T + 400,
    });
  });

  it("minUsd 比的是链此刻的同向累计：小的加码单、撤退单跟着链出现", async () => {
    const db = await scenario();
    expect(ids(readOrders(db, query({ minUsd: 100_000 })).rows)).toEqual([
      3, 2, 1,
    ]);
    expect(ids(readOrders(db, query({ minUsd: 140_000 })).rows)).toEqual([
      3, 2, 1,
    ]);
    expect(readOrders(db, query({ minUsd: 140_001 })).rows).toEqual([]);
    expect(ids(readOrders(db, query({ minUsd: 24_000 })).rows)).toEqual([
      7, 5, 4, 3, 2, 1,
    ]);
  });

  it("按钱包、市场、触发时刻筛", async () => {
    const db = await scenario();
    expect(
      readOrders(db, query({ wallet: ORDER_EVENTS_WALLET })).rows,
    ).toHaveLength(7);
    expect(
      readOrders(db, query({ wallet: `0x${"0".repeat(40)}` })).rows,
    ).toEqual([]);
    // 反手买的是同一个市场的另一边，也在这个市场里。
    expect(ids(readOrders(db, query({ conditionId: "0xc61" })).rows)).toEqual([
      4, 3, 2, 1,
    ]);
    const fired6 = readOrders(db, query()).rows.find((r) => r.id === 6)!;
    expect(ids(readOrders(db, query({ since: fired6.fired_at })).rows)).toEqual(
      [7, 6],
    );
  });

  it("按状态筛：还在合的和已收单的", async () => {
    const db = await scenario({ until: T + 30 });
    expect(ids(readOrders(db, query({ state: "open" })).rows)).toEqual([1]);
    expect(readOrders(db, query({ state: "closed" })).rows).toEqual([]);
    const done = await scenario();
    expect(readOrders(done, query({ state: "open" })).rows).toEqual([]);
    expect(readOrders(done, query({ state: "closed" })).rows).toHaveLength(7);
  });

  it("翻页：一页一页接起来和一次读的一样，不丢不重；同一秒按编号倒序", async () => {
    const db = await scenario();
    // 三张合单挤在同一秒触发，翻页的边界正好切在这一秒里。
    const same = readOrders(db, query()).rows.find((r) => r.id === 4)!.fired_at;
    db.prepare("UPDATE orders SET fired_at = ? WHERE id IN (3, 4, 5)").run(
      same,
    );
    const all = ids(readOrders(db, query()).rows);
    expect(all).toEqual([7, 6, 5, 4, 3, 2, 1]);
    for (const limit of [1, 2, 3]) {
      const got: number[] = [];
      let cursor: OrdersQuery["cursor"] = null;
      for (let page = 0; page < 10; page++) {
        const r = readOrders(db, query({ limit, cursor }));
        got.push(...ids(r.rows));
        if (!r.nextCursor) break;
        expect(r.rows).toHaveLength(limit);
        cursor = r.nextCursor;
      }
      expect(got, `limit ${limit}`).toEqual(all);
    }
    // 最后一页正好满：没有下一页就是 null，不让订阅方多翻一页空的。
    expect(readOrders(db, query({ limit: 7 })).nextCursor).toBeNull();
    expect(readOrders(db, query({ limit: 6 })).nextCursor).toEqual({
      firedAt: readOrders(db, query()).rows[5].fired_at,
      id: 2,
    });
  });
});

describe("一张合单", () => {
  it("成交明细、这条链的全部事件（合单对象）、没有盘口读数", async () => {
    const db = await scenario();
    const d = readOrderDetail(db, 1, NOW)!;
    expect(d.row).toMatchObject({ id: 1, root_id: 1, usd: 80_000 });
    expect(d.fills).toEqual([
      {
        ts: T,
        usd: 50_000,
        size: 100_000,
        price: 0.5,
        tx: expect.stringMatching(/^0xfa4e/),
        taker: 1,
        counted: 1,
        source: "feed",
      },
      {
        ts: T + 20,
        usd: 30_000,
        size: 60_000,
        price: 0.5,
        tx: expect.stringMatching(/^0xfa4e/),
        taker: 1,
        counted: 1,
        source: "feed",
      },
    ]);
    expect(d.fillsTruncated).toBe(false);
    const chainEvents = db
      .prepare(
        `SELECT ${ORDER_EVENT_COLUMNS} FROM order_events WHERE root_id = 1 ORDER BY id`,
      )
      .all() as OrderEventRow[];
    expect(d.events).toEqual(orderObjects(db, chainEvents));
    expect(d.events.map((e) => [e.event, e.orderId, e.seq])).toEqual([
      ["open", 1, 0],
      ["final", 1, 0],
      ["add", 2, 0],
      ["final", 2, 1],
      ["exit", 3, 0],
      ["final", 3, 2],
    ]);
    expect(d.quotes).toEqual([]);
    // 链上别的合单查到的是同一条链的同一份事件。
    expect(readOrderDetail(db, 3, NOW)!.events).toEqual(d.events);
  });

  it("反手开出的链只有自己的事件，flipOf 指回原来那条链", async () => {
    const db = await scenario();
    const d = readOrderDetail(db, 4, NOW)!;
    expect(d.row).toMatchObject({ flip_of: 1, root_id: 4 });
    expect(d.events.map((e) => [e.event, e.rootId, e.flipOf])).toEqual([
      ["flip", 4, 1],
      ["final", 4, null],
    ]);
  });

  it("盘口读数：这张合单的，连着它为之读的事件，按读的时刻", async () => {
    const db = await scenario();
    const ev = (kind: string, orderId: number) =>
      (
        db
          .prepare(
            "SELECT id FROM order_events WHERE kind = ? AND order_id = ? ORDER BY id LIMIT 1",
          )
          .get(kind, orderId) as { id: number }
      ).id;
    const insert = db.prepare(
      `INSERT INTO order_quotes (root_id, order_id, event_id, kind, status, at, last_fill_ts, vwap,
         best_ask, best_bid, ask_100, retention, stale)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    insert.run(
      1,
      1,
      ev("final", 1),
      "final",
      "timeout",
      T + 300,
      T + 20,
      0.5,
      null,
      null,
      null,
      null,
      0,
    );
    insert.run(
      1,
      1,
      ev("open", 1),
      "post",
      "ok",
      T + 7,
      T,
      0.5,
      0.56,
      0.54,
      0.565,
      0.7857,
      1,
    );
    insert.run(
      1,
      2,
      ev("add", 2),
      "follow",
      "ok",
      T + 410,
      T + 400,
      0.5,
      0.52,
      0.5,
      0.53,
      0.92,
      0,
    );
    insert.run(
      1,
      1,
      999_999,
      "post",
      "error",
      T + 8,
      T,
      0.5,
      null,
      null,
      null,
      null,
      0,
    );
    const d = readOrderDetail(db, 1, NOW)!;
    expect(d.quotes).toEqual([
      {
        kind: "post",
        status: "ok",
        at: T + 7,
        last_fill_ts: T,
        vwap: 0.5,
        best_ask: 0.56,
        best_bid: 0.54,
        ask_100: 0.565,
        retention: 0.7857,
        stale: 1,
        event_kind: "open",
        event_seq: 0,
      },
      {
        kind: "post",
        status: "error",
        at: T + 8,
        last_fill_ts: T,
        vwap: 0.5,
        best_ask: null,
        best_bid: null,
        ask_100: null,
        retention: null,
        stale: 0,
        event_kind: null,
        event_seq: null,
      },
      {
        kind: "final",
        status: "timeout",
        at: T + 300,
        last_fill_ts: T + 20,
        vwap: 0.5,
        best_ask: null,
        best_bid: null,
        ask_100: null,
        retention: null,
        stale: 0,
        event_kind: "final",
        event_seq: 0,
      },
    ]);
    expect(readOrderDetail(db, 2, NOW)!.quotes.map((q) => q.kind)).toEqual([
      "follow",
    ]);
  });

  it("成交明细只留 90 天：第一笔过了 90 天是 null，合计还在", async () => {
    const db = await scenario();
    const keep = ORDER_FILLS_KEEP_DAYS * 86_400;
    expect(readOrderDetail(db, 1, T + keep)!.fills).toHaveLength(2);
    const old = readOrderDetail(db, 1, T + keep + 1)!;
    expect(old.fills).toBeNull();
    expect(old.fillsTruncated).toBe(false);
    expect(old.row.usd).toBe(80_000);
    expect(old.events).toHaveLength(6);
  });

  it(`明细最多给 ${ORDER_DETAIL_MAX_FILLS} 笔，按成交时刻从早到晚，多了标 fillsTruncated`, async () => {
    const db = await scenario();
    const insert = db.prepare(
      `INSERT INTO order_fills (dedup_key, order_id, root_id, ts, usd, size, price, tx, taker, counted, source)
       VALUES (?, 6, 6, ?, 10, 20, 0.5, NULL, 1, 0, 'reread')`,
    );
    db.transaction(() => {
      for (let i = 0; i < ORDER_DETAIL_MAX_FILLS; i++) {
        insert.run(`extra-${i}`, T + 2600 + i);
      }
    })();
    const d = readOrderDetail(db, 6, NOW)!;
    expect(d.fills).toHaveLength(ORDER_DETAIL_MAX_FILLS);
    expect(d.fillsTruncated).toBe(true);
    expect(d.fills![0]).toMatchObject({ ts: T + 2500, source: "feed" });
    expect(d.fills![1]).toMatchObject({
      ts: T + 2600,
      tx: null,
      counted: 0,
      source: "reread",
    });
  });

  it("没有这张合单是 null", async () => {
    const db = await scenario();
    expect(readOrderDetail(db, 999, NOW)).toBeNull();
  });
});

// 读不到库也不该抛别的：表在、行不在时只是空的。
describe("空库", () => {
  it("一张合单都没有：空列表，没有下一页", () => {
    const db: DB = openDb(":memory:");
    expect(readOrders(db, query())).toEqual({ rows: [], nextCursor: null });
  });
});

// orders、order_quotes 永久保留，越攒越多：每条查询都得走索引，不许整表扫。state=closed 几乎是全表，
// 走 idx_orders_state 等于整表取出再排序，所以它要按触发时刻的索引倒着走（idx_orders_fired）。
describe("读法走索引", () => {
  function plans(db: DB, run: () => void): { sql: string; plan: string }[] {
    const out: { sql: string; plan: string }[] = [];
    const prepare = db.prepare.bind(db);
    const spy = ((sql: string) => {
      const st = prepare(sql);
      const explain = (args: unknown[]) =>
        out.push({
          sql,
          plan: (
            prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as {
              detail: string;
            }[]
          )
            .map((p) => p.detail)
            .join(" ; "),
        });
      return new Proxy(st, {
        get(target, key) {
          if (key === "all" || key === "get") {
            return (...args: unknown[]) => {
              explain(args);
              return (target[key] as (...a: unknown[]) => unknown)(...args);
            };
          }
          const v = Reflect.get(target, key);
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
    }) as DB["prepare"];
    db.prepare = spy;
    try {
      run();
    } finally {
      db.prepare = prepare;
    }
    return out;
  }
  const FULL_SCAN =
    /\bSCAN (o|c|q|e|orders|order_chains|order_fills|order_events|order_quotes)\b/;

  it("列表的每种筛选、翻页，明细的成交、事件、盘口读数，都不整表扫", async () => {
    const db = await scenario();
    const seen = plans(db, () => {
      readOrders(db, query());
      readOrders(db, query({ wallet: ORDER_EVENTS_WALLET }));
      readOrders(db, query({ conditionId: "0xc61" }));
      readOrders(db, query({ state: "open" }));
      readOrders(db, query({ state: "closed" }));
      readOrders(db, query({ cursor: { firedAt: T + 10, id: 3 } }));
      readOrderDetail(db, 1, NOW);
    });
    expect(seen.length).toBeGreaterThan(10);
    for (const { sql, plan } of seen) expect(plan, sql).not.toMatch(FULL_SCAN);
  });

  it("state=closed 按触发时刻的索引倒着走，不走状态索引", async () => {
    const db = await scenario();
    const seen = plans(db, () => {
      readOrders(db, query({ state: "closed" }));
    });
    const list = seen.find((s) => s.sql.includes("ORDER BY o.fired_at DESC"));
    expect(list?.plan).toMatch(/idx_orders_fired/);
    expect(list?.plan).not.toMatch(/idx_orders_state/);
  });
});
