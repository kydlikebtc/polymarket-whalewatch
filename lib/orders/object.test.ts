import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../db";
import {
  ORDER_EVENTS_T as T,
  ORDER_EVENTS_WALLET,
  runOrderEvents,
} from "./fixtures/orderEvents";
import {
  ORDER_EVENT_COLUMNS,
  orderEventKey,
  orderObject,
  orderObjects,
  type OrderEventRow,
  type OrderObject,
} from "./object";

// 合单对象（拆单聚合 S21）：四条路径共用的那一种形状。这里核对事件那一刻的快照、只属于某种事件
// 的字段、之前写下的事件（载荷里没有快照）怎么读，以及取不到的值写 null。

function eventRows(db: DB): OrderEventRow[] {
  return db
    .prepare(`SELECT ${ORDER_EVENT_COLUMNS} FROM order_events ORDER BY id`)
    .all() as OrderEventRow[];
}

async function scenario(live = false) {
  const db = openDb(":memory:");
  await runOrderEvents(db, { live });
  const rows = eventRows(db);
  return { db, rows, objects: orderObjects(db, rows) };
}

const rel = (o: OrderObject) => [o.event, o.rootId, o.orderId, o.seq];

const market1 = {
  conditionId: "0xc61",
  title: "Order market 1",
  slug: "om-1",
  eventSlug: "oe-1",
  outcome: "Yes",
  outcomeIndex: 0,
  asset: "61",
};

describe("合单对象 · 一个钱包的五种事件", () => {
  it("事件的顺序、编号和幂等键", async () => {
    const { objects } = await scenario();
    expect(objects.map(rel)).toEqual([
      ["open", 1, 1, 0],
      ["final", 1, 1, 0],
      ["add", 1, 2, 0],
      ["final", 1, 2, 1],
      ["exit", 1, 3, 0],
      ["final", 1, 3, 2],
      ["flip", 4, 4, 0],
      ["final", 4, 4, 0],
      ["open", 5, 5, 0],
      ["final", 5, 5, 0],
      ["open", 6, 6, 0],
      ["final", 6, 6, 0],
      ["open", 7, 7, 0],
      ["final", 7, 7, 0],
    ]);
    expect(objects.map(orderEventKey).slice(0, 3)).toEqual([
      "order:1:open:0",
      "order:1:final:0",
      "order:1:add:0",
    ]);
    // 幂等键不重复。
    expect(new Set(objects.map(orderEventKey)).size).toBe(objects.length);
  });

  it("开链：链就是这张根合单；身份读 orders 表", async () => {
    const { objects, rows } = await scenario();
    expect(objects[0]).toEqual({
      rootId: 1,
      orderId: 1,
      event: "open",
      seq: 0,
      at: rows[0].created_at,
      mode: "shadow",
      ruleVersion: 1,
      wallet: ORDER_EVENTS_WALLET,
      side: "BUY",
      market: market1,
      chain: {
        usd: 50_000,
        shares: 100_000,
        vwap: 0.5,
        orders: 1,
        fills: 1,
        exitUsd: 0,
        exitShares: 0,
        firstTs: T,
        lastTs: T,
      },
      order: {
        usd: 50_000,
        shares: 100_000,
        vwap: 0.5,
        fills: 1,
        firstTs: T,
        lastTs: T,
        role: "root",
        state: "open",
        smallOnly: false,
      },
      knownBefore: null,
      tier: null,
      flipOf: null,
    });
    expect(objects[0].at).toBe(T + 6);
  });

  it("加码：链是加码那一刻的累计，合单是引起它的那张；此前已知和到达那一档的门槛金额", async () => {
    const { objects } = await scenario();
    const add = objects[2];
    expect(add.chain).toEqual({
      usd: 140_000,
      shares: 280_000,
      vwap: 0.5,
      orders: 2,
      fills: 3,
      exitUsd: 0,
      exitShares: 0,
      firstTs: T,
      lastTs: T + 400,
    });
    expect(add.order).toEqual({
      usd: 60_000,
      shares: 120_000,
      vwap: 0.5,
      fills: 1,
      firstTs: T + 400,
      lastTs: T + 400,
      role: "add",
      state: "open",
      smallOnly: false,
    });
    expect(add.knownBefore).toBe(50_000);
    expect(add.tier).toBe(100_000);
    expect(add.flipOf).toBeNull();
  });

  it("收单：链和那张合单都是收单那一刻的样子；先收的那张不跟着后来的成交变", async () => {
    const { objects } = await scenario();
    const first = objects[1];
    expect(first.order).toMatchObject({
      usd: 80_000,
      fills: 2,
      lastTs: T + 20,
      role: "root",
      state: "closed",
    });
    expect(first.chain).toMatchObject({ usd: 80_000, orders: 1, fills: 2 });
    for (const o of objects.filter((x) => x.event === "final")) {
      expect(o.order.state).toBe("closed");
      expect(o.knownBefore).toBeNull();
      expect(o.tier).toBeNull();
    }
  });

  it("撤退：方向写链的方向（BUY），卖出只进 exitUsd、exitShares；合单是那张卖出", async () => {
    const { objects } = await scenario();
    const exit = objects[4];
    expect(exit.side).toBe("BUY");
    expect(exit.chain).toMatchObject({
      usd: 140_000,
      shares: 280_000,
      exitUsd: 90_000,
      exitShares: 150_000,
      orders: 2,
      lastTs: T + 400,
    });
    expect(exit.order).toMatchObject({
      usd: 90_000,
      shares: 150_000,
      vwap: 0.6,
      role: "exit",
      state: "open",
    });
    expect(exit.knownBefore).toBeNull();
    expect(exit.tier).toBeNull();
    // 那张卖出收单时的收单事件：身份写 exit，读者分得清收的是哪一张。
    expect(objects[5].order).toMatchObject({ role: "exit", state: "closed" });
  });

  it("反手：新链在对立结果上，flipOf 指回原来那条链", async () => {
    const { objects } = await scenario();
    const flip = objects[6];
    expect(flip.flipOf).toBe(1);
    expect(flip.market).toEqual({
      ...market1,
      outcome: "No",
      outcomeIndex: 1,
      asset: "71",
    });
    expect(flip.chain).toMatchObject({ usd: 40_000, orders: 1, exitUsd: 0 });
    // flipOf 只在反手事件上有值，同一条链的收单事件是 null。
    expect(objects[7].flipOf).toBeNull();
  });

  it("卖出链的方向是 SELL", async () => {
    const { objects } = await scenario();
    expect(objects[8]).toMatchObject({
      event: "open",
      side: "SELL",
      chain: { usd: 30_000, exitUsd: 0 },
      market: { conditionId: "0xc62" },
    });
  });

  it("全小单：开链时就写明 smallOnly，收单时是四笔的合计", async () => {
    const { objects } = await scenario();
    expect(objects[12].order).toMatchObject({
      usd: 12_000,
      fills: 2,
      smallOnly: true,
      state: "open",
    });
    expect(objects[13].order).toMatchObject({
      usd: 24_000,
      fills: 4,
      firstTs: T + 3000,
      lastTs: T + 3090,
      smallOnly: true,
      state: "closed",
    });
  });

  it("这一版起写下的事件，链和合单里没有一个 null（除了取不到的均价）", async () => {
    const { objects } = await scenario();
    for (const o of objects) {
      for (const v of Object.values(o.chain)) expect(v).not.toBeNull();
      for (const v of Object.values(o.order)) expect(v).not.toBeNull();
      expect(o.wallet).toBe(ORDER_EVENTS_WALLET);
      expect(o.ruleVersion).toBe(1);
    }
  });

  it("推送开着时 mode 是 live，事件和影子时一样", async () => {
    const shadow = await scenario(false);
    const live = await scenario(true);
    expect(live.objects.map(rel)).toEqual(shadow.objects.map(rel));
    for (const o of live.objects) expect(o.mode).toBe("live");
    expect(live.objects[2]).toMatchObject({
      knownBefore: 50_000,
      tier: 100_000,
    });
  });

  it("一条和一批给出同样的对象", async () => {
    const { db, rows, objects } = await scenario();
    rows.forEach((r, i) => expect(orderObject(db, r)).toEqual(objects[i]));
    expect(orderObjects(db, [])).toEqual([]);
  });
});

describe("合单对象 · 之前写下的事件", () => {
  // 这一版之前写下的载荷：没有 chain、order 两份快照和 tierUsd；收单事件记过一份只有五项的 chain。
  function legacy(row: OrderEventRow): OrderEventRow {
    const p = JSON.parse(row.payload) as Record<string, unknown>;
    const chain = p.chain as Record<string, unknown> | null;
    delete p.chain;
    delete p.order;
    delete p.tierUsd;
    if (row.kind === "final" && chain) {
      p.chain = {
        orders: chain.orders,
        fills: chain.fills,
        usd: chain.usd,
        shares: chain.shares,
        vwap: chain.vwap,
      };
    }
    return { ...row, payload: JSON.stringify(p) };
  }

  it("开链、反手：载荷顶层就是那张根合单，读出来和新事件一样", async () => {
    const { db, rows, objects } = await scenario();
    const old = orderObjects(db, rows.map(legacy));
    for (const i of [0, 6, 8, 10, 12]) expect(old[i]).toEqual(objects[i]);
  });

  it("加码：载荷里有的照用；卖出金额、首末时刻、合单和档位金额都写 null", async () => {
    const { db, rows, objects } = await scenario();
    const add = orderObjects(db, rows.map(legacy))[2];
    expect(add.chain).toEqual({
      usd: 140_000,
      shares: 280_000,
      vwap: 0.5,
      orders: 2,
      fills: 3,
      exitUsd: null,
      exitShares: 0,
      firstTs: null,
      lastTs: null,
    });
    expect(add.order).toEqual({
      usd: null,
      shares: null,
      vwap: null,
      fills: null,
      firstTs: null,
      lastTs: null,
      role: "add",
      state: null,
      smallOnly: null,
    });
    expect(add.knownBefore).toBe(50_000);
    // 事件行的 tier 列是档位编号，不拿现在的档位换算。
    expect(add.tier).toBeNull();
    expect(add.at).toBe(objects[2].at);
  });

  it("撤退：链的金额、份额、均价和卖出照用，合单数、笔数和首末时刻是 null", async () => {
    const { db, rows } = await scenario();
    const exit = orderObjects(db, rows.map(legacy))[4];
    expect(exit.chain).toEqual({
      usd: 140_000,
      shares: 280_000,
      vwap: 0.5,
      orders: null,
      fills: null,
      exitUsd: 90_000,
      exitShares: 150_000,
      firstTs: null,
      lastTs: null,
    });
    expect(exit.order).toMatchObject({ usd: null, role: "exit", state: null });
  });

  it("收单：链读那份五项的记录，合单读载荷顶层，smallOnly 没记过是 null", async () => {
    const { db, rows } = await scenario();
    const old = orderObjects(db, rows.map(legacy));
    expect(old[3].chain).toEqual({
      usd: 140_000,
      shares: 280_000,
      vwap: 0.5,
      orders: 2,
      fills: 3,
      exitUsd: null,
      exitShares: null,
      firstTs: null,
      lastTs: null,
    });
    expect(old[3].order).toEqual({
      usd: 60_000,
      shares: 120_000,
      vwap: 0.5,
      fills: 1,
      firstTs: T + 400,
      lastTs: T + 400,
      role: "add",
      state: "closed",
      smallOnly: null,
    });
  });

  it("载荷读不出来：只剩事件行上的链累计，其余写 null", async () => {
    const { db, rows } = await scenario();
    for (const payload of ["{", "null", "[1,2]", '"x"']) {
      const [flip] = orderObjects(db, [{ ...rows[6], payload }]);
      expect(flip.chain).toEqual({
        usd: 40_000,
        shares: null,
        vwap: null,
        orders: null,
        fills: null,
        exitUsd: null,
        exitShares: null,
        firstTs: null,
        lastTs: null,
      });
      expect(flip.order).toMatchObject({
        usd: null,
        role: "root",
        state: null,
      });
      expect(flip.flipOf).toBeNull();
      // 身份照样读得到。
      expect(flip.wallet).toBe(ORDER_EVENTS_WALLET);
    }
  });

  it("载荷里的值类型不对：那一项写 null，不当成 0", async () => {
    const { db, rows } = await scenario();
    const p = JSON.parse(rows[2].payload) as Record<string, unknown>;
    const bad = {
      ...p,
      tierUsd: "100000",
      chain: { ...(p.chain as object), shares: "1", vwap: Number.NaN },
      order: { ...(p.order as object), smallOnly: 1, state: 2 },
    };
    const [add] = orderObjects(db, [
      { ...rows[2], payload: JSON.stringify(bad) },
    ]);
    expect(add.tier).toBeNull();
    expect(add.chain.shares).toBeNull();
    expect(add.chain.vwap).toBeNull();
    expect(add.order.smallOnly).toBeNull();
    expect(add.order.state).toBeNull();
    expect(add.chain.usd).toBe(140_000);
  });
});

describe("合单对象 · 身份", () => {
  it("库里没有这条链：钱包、方向、市场和规则版本写 null", async () => {
    const { db, rows } = await scenario();
    const [o] = orderObjects(db, [
      { ...rows[0], root_id: 9_999, order_id: 9_998 },
    ]);
    expect(o.wallet).toBeNull();
    expect(o.side).toBeNull();
    expect(o.ruleVersion).toBeNull();
    expect(o.order.role).toBeNull();
    expect(Object.values(o.market).every((v) => v === null)).toBe(true);
    // 快照照样读。
    expect(o.chain.usd).toBe(50_000);
  });

  it("事件记在的那张合单不在库里：规则版本退回根合单的", async () => {
    const { db, rows } = await scenario();
    db.prepare("UPDATE orders SET rule_version = 2 WHERE id = 1").run();
    const [o] = orderObjects(db, [{ ...rows[2], order_id: 9_998 }]);
    expect(o.ruleVersion).toBe(2);
    expect(o.wallet).toBe(ORDER_EVENTS_WALLET);
  });

  it("规则版本读事件记在的那张合单", async () => {
    const { db, rows } = await scenario();
    db.prepare("UPDATE orders SET rule_version = 2 WHERE id = 2").run();
    const objects = orderObjects(db, rows);
    expect(objects[2].ruleVersion).toBe(2);
    expect(objects[0].ruleVersion).toBe(1);
  });

  it("一批超过 400 个编号时分批读，顺序不变", async () => {
    const { db, rows } = await scenario();
    const many: OrderEventRow[] = [];
    for (let i = 0; i < 450; i++) {
      many.push({
        ...rows[0],
        id: 10_000 + i,
        root_id: 20_000 + i,
        order_id: 20_000 + i,
      });
    }
    many.push(rows[6]);
    const objects = orderObjects(db, many);
    expect(objects).toHaveLength(451);
    expect(objects[449].rootId).toBe(20_449);
    expect(objects[449].wallet).toBeNull();
    expect(objects[450]).toMatchObject({
      rootId: 4,
      wallet: ORDER_EVENTS_WALLET,
      flipOf: 1,
    });
  });
});
