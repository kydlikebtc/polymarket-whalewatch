import { describe, expect, it } from "vitest";
import type { ComboFillView, ComboLeg } from "./comboFills";
import { COMBO_KEEP_DAYS, COMBO_MIN_USD } from "./comboRules";
import { openDb } from "./db";
import {
  buildWalletCombos,
  loadWalletCombos,
  WALLET_COMBO_FILLS_MAX,
  WALLET_COMBO_LEGS_PREVIEW,
  WALLET_COMBOS_LIMIT,
} from "./walletCombos";

// 钱包档案「这个钱包的组合单」(第二轮 U8):读组合单雷达自己收的三张表,零上游。

const NOW = 1_793_800_000;
const W = `0x${"a1".repeat(20)}`;
const W2 = `0x${"b2".repeat(20)}`;

const leg = (i: number, over: Partial<ComboLeg> = {}): ComboLeg => ({
  index: i,
  positionId: `L${i}`,
  conditionId: null,
  marketId: `m-${i}`,
  outcomeIndex: 0,
  outcome: "Yes",
  question: `Market ${i}?`,
  slug: `m${i}`,
  eventSlug: `e${i}`,
  eventTitle: "",
  endDate: null,
  status: "OPEN",
  resolvedAt: null,
  price: 0.5,
  ...over,
});

let seq = 0;
const fill = (over: Partial<ComboFillView>): ComboFillView => {
  seq++;
  return {
    key: `k${seq}`,
    txHash: `0xt${seq}`,
    wallet: W,
    name: null,
    side: "BUY",
    size: 10_000,
    price: 0.2,
    usd: 2_000,
    ts: NOW - seq,
    title: "A AND B",
    comboId: "0x03a",
    pick: "yes",
    legs: [leg(0), leg(1)],
    legsResolved: 0,
    result: "open",
    legsProduct: null,
    legsAt: NOW - 3600,
    ...over,
  };
};

describe("buildWalletCombos", () => {
  it("一个组合单 × 押的那边一行;买入卖出分开记;均价 = 金额 ÷ 股数;腿价乘积取最新那笔给得出的", () => {
    const fills = [
      fill({ ts: NOW - 100, size: 5_000, usd: 1_500, legsProduct: 0.28 }),
      fill({
        ts: NOW - 200,
        side: "SELL",
        size: 2_000,
        usd: 800,
        result: null,
      }),
      fill({ ts: NOW - 300, size: 10_000, usd: 2_000, legsProduct: 0.22 }),
      fill({ ts: NOW - 400, pick: "no", size: 4_000, usd: 3_000 }),
    ];
    const c = buildWalletCombos(fills);
    expect(c.combos).toBe(2);
    expect(c.fills).toBe(4);
    expect(c.buyUsd).toBe(6_500);
    expect(c.sellUsd).toBe(800);
    expect(c.buySize).toBe(19_000);
    expect(c.firstTs).toBe(NOW - 400);
    expect(c.lastTs).toBe(NOW - 100);
    expect(c.rows.map((r) => `${r.comboId}:${r.pick}`)).toEqual([
      "0x03a:yes",
      "0x03a:no",
    ]);
    const [yes, no] = c.rows;
    expect(yes.buy).toEqual({ fills: 2, usd: 3_500, size: 15_000 });
    expect(yes.sell).toEqual({ fills: 1, usd: 800, size: 2_000 });
    expect(yes.avgBuyPrice).toBeCloseTo(3_500 / 15_000, 10);
    expect(yes.legsProduct).toBe(0.28);
    expect(yes.firstTs).toBe(NOW - 300);
    expect(yes.lastTs).toBe(NOW - 100);
    expect(no.buy).toEqual({ fills: 1, usd: 3_000, size: 4_000 });
    expect(no.avgBuyPrice).toBe(0.75);
    expect(no.legsProduct).toBeNull();
  });

  it("结果按它押的那边一行一数;只卖过、腿没查到、不知道哪边的都算说不准", () => {
    const fills = [
      fill({ comboId: "0x03w", result: "won" }),
      fill({ comboId: "0x03l", pick: "no", result: "lost" }),
      fill({ comboId: "0x03p", result: "partial" }),
      fill({ comboId: "0x03o", result: "open" }),
      fill({ comboId: "0x03s", side: "SELL", result: null }),
      fill({
        comboId: "0x03n",
        pick: null,
        legs: null,
        legsResolved: null,
        result: null,
        legsAt: null,
      }),
      fill({ comboId: "0x03u", pick: null, result: null }),
    ];
    const c = buildWalletCombos(fills);
    expect(c.results).toEqual({
      won: 1,
      lost: 1,
      partial: 1,
      open: 1,
      unknown: 3,
    });
    expect(c.pendingLegs).toBe(1);
    const sellsOnly = c.rows.find((r) => r.comboId === "0x03s");
    expect(sellsOnly).toMatchObject({
      result: null,
      avgBuyPrice: null,
      buy: { fills: 0, usd: 0, size: 0 },
    });
    const pending = c.rows.find((r) => r.comboId === "0x03n");
    expect(pending).toMatchObject({
      legs: null,
      legsTotal: null,
      legsResolved: null,
      moreLegs: 0,
    });
  });

  it("每行最多列 4 条腿(只带展示要的字段),其余的数一下", () => {
    const legs = Array.from({ length: 6 }, (_, i) =>
      leg(i, {
        status: i < 2 ? "RESOLVED_WIN" : "OPEN",
        conditionId: `0x${String(i).repeat(64)}`,
      }),
    );
    const [row] = buildWalletCombos([fill({ legs, legsResolved: 2 })]).rows;
    expect(row.legs).toHaveLength(WALLET_COMBO_LEGS_PREVIEW);
    expect(row.moreLegs).toBe(6 - WALLET_COMBO_LEGS_PREVIEW);
    expect(row.legsTotal).toBe(6);
    expect(row.legsResolved).toBe(2);
    expect(row.legs?.[0]).toEqual({
      question: "Market 0?",
      outcome: "Yes",
      status: "RESOLVED_WIN",
      slug: "m0",
      eventSlug: "e0",
      conditionId: `0x${"0".repeat(64)}`,
    });
  });

  it("按最近一笔成交排、截到 limit,个数和合计照算全部;capped 原样带出;规则带门槛和留存", () => {
    const fills = [
      fill({ comboId: "0x03e", ts: NOW - 10 }),
      fill({ comboId: "0x03b", ts: NOW - 20 }),
      fill({ comboId: "0x03a", ts: NOW - 20 }), // 同一时刻按 id 排
      fill({ comboId: "0x03d", ts: NOW - 40 }),
      fill({ comboId: "0x03e", ts: NOW - 50 }),
      fill({ comboId: "0x03c", ts: NOW - 60 }),
    ];
    const c = buildWalletCombos(fills, { capped: true, limit: 3 });
    expect(c.combos).toBe(5);
    expect(c.buyUsd).toBe(12_000);
    expect(c.rows.map((r) => r.comboId)).toEqual(["0x03e", "0x03a", "0x03b"]);
    expect(c.rows[0].buy.fills).toBe(2);
    expect(c.fillsCapped).toBe(true);
    expect(c.rules).toEqual({
      keepDays: COMBO_KEEP_DAYS,
      collectMinUsd: COMBO_MIN_USD,
      limit: 3,
    });
    expect(buildWalletCombos(fills).rules.limit).toBe(WALLET_COMBOS_LIMIT);
  });

  it("没有成交:空的", () => {
    expect(buildWalletCombos([])).toMatchObject({
      combos: 0,
      fills: 0,
      buyUsd: 0,
      sellUsd: 0,
      rows: [],
      pendingLegs: 0,
      fillsCapped: false,
      firstTs: null,
      lastTs: null,
      results: { won: 0, lost: 0, partial: 0, open: 0, unknown: 0 },
    });
  });
});

// ---- 读库 ------------------------------------------------------------------

function seed() {
  const db = openDb(":memory:");
  const ins = db.prepare(
    `INSERT INTO combo_fills (key, tx_hash, wallet, combo_id, position_id, side, size, price, usd, ts, title, name)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'A AND B', NULL)`,
  );
  const fillRow = (
    key: string,
    wallet: string,
    combo: string,
    pos: string,
    side: string,
    size: number,
    price: number,
    ts: number,
  ) =>
    ins.run(key, key, wallet, combo, pos, side, size, price, size * price, ts);
  const combo = db.prepare(
    `INSERT INTO combos (combo_id, legs_total, yes_position_id, no_position_id, legs_product, product_at, status, legs_resolved, first_fetched_at, fetched_at, attempts)
     VALUES (?, 2, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
  );
  const legRow = db.prepare(
    `INSERT INTO combo_legs (combo_id, leg_index, position_id, condition_id, market_id, outcome_index, outcome, question, slug, event_slug, event_title, end_date, status, resolved_at, price)
     VALUES (?, ?, ?, NULL, ?, 0, ?, ?, ?, ?, '', NULL, ?, NULL, 0.5)`,
  );
  // X:还在进行;Y:全中那边输了(这个钱包押的就是全中)。
  combo.run(
    "0x03x",
    "PX_YES",
    "PX_NO",
    0.25,
    NOW - 3000,
    "open",
    0,
    NOW - 3000,
    NOW - 3000,
  );
  legRow.run("0x03x", 0, "LA", "m-a", "Yes", "Market A?", "a", "ev-a", "OPEN");
  legRow.run("0x03x", 1, "LB", "m-b", "Over", "Market B?", "b", "ev-b", "OPEN");
  combo.run(
    "0x03y",
    "PY_YES",
    null,
    0.1,
    NOW - 30 * 86_400,
    "lost",
    1,
    NOW - 30 * 86_400,
    NOW - 100,
  );
  legRow.run(
    "0x03y",
    0,
    "LC",
    "m-c",
    "Yes",
    "Market C?",
    "c",
    "ev-c",
    "RESOLVED_LOSS",
  );
  legRow.run("0x03y", 1, "LD", "m-d", "No", "Market D?", "d", "ev-d", "OPEN");
  fillRow("f1", W, "0x03x", "PX_YES", "BUY", 10_000, 0.3, NOW - 3000);
  fillRow("f2", W, "0x03x", "PX_YES", "SELL", 5_000, 0.4, NOW - 1000);
  fillRow("f3", W, "0x03y", "PY_YES", "BUY", 100_000, 0.12, NOW - 30 * 86_400); // 雷达只看 7 天,档案照列
  fillRow("f4", W, "0x03z", "PZ", "BUY", 4_000, 0.5, NOW - 500); // 腿还没查到
  fillRow("f5", W2, "0x03x", "PX_NO", "BUY", 2_000, 0.75, NOW - 2000); // 别的钱包
  return { db, fillRow };
}

describe("loadWalletCombos", () => {
  it("只读这个钱包的(地址大小写不论);90 天内的都在;押的哪边、腿、结果照雷达的读法", () => {
    const { db } = seed();
    const c = loadWalletCombos(db, W.toUpperCase().replace("0X", "0x"));
    expect(c.fills).toBe(4);
    expect(c.combos).toBe(3);
    expect(c.rows.map((r) => r.comboId)).toEqual(["0x03z", "0x03x", "0x03y"]);
    const [z, x, y] = c.rows;
    expect(z).toMatchObject({ pick: null, legs: null, result: null });
    expect(x).toMatchObject({
      pick: "yes",
      result: "open",
      legsTotal: 2,
      legsResolved: 0,
      legsProduct: 0.25,
      buy: { fills: 1, usd: 3_000, size: 10_000 },
      sell: { fills: 1, usd: 2_000, size: 5_000 },
    });
    expect(x.legs?.map((l) => [l.outcome, l.eventSlug])).toEqual([
      ["Yes", "ev-a"],
      ["Over", "ev-b"],
    ]);
    expect(y).toMatchObject({ pick: "yes", result: "lost", legsResolved: 1 });
    expect(c.results).toEqual({
      won: 0,
      lost: 1,
      partial: 0,
      open: 1,
      unknown: 1,
    });
    expect(c.pendingLegs).toBe(1);
    expect(c.fillsCapped).toBe(false);
    expect(loadWalletCombos(db, `0x${"9".repeat(40)}`).combos).toBe(0);
  });

  it("超过上限只算最新的那些,并标出来;正好到上限不标", () => {
    const { db, fillRow } = seed();
    const many = db.transaction((n: number) => {
      for (let i = 0; i < n; i++) {
        fillRow(
          `m${i}`,
          W2,
          "0x03m",
          "PM",
          "BUY",
          2_000,
          0.5,
          NOW - 10_000 - i,
        );
      }
    });
    many(WALLET_COMBO_FILLS_MAX - 1); // W2 已经有 1 笔:正好到上限
    const exact = loadWalletCombos(db, W2);
    expect(exact.fills).toBe(WALLET_COMBO_FILLS_MAX);
    expect(exact.fillsCapped).toBe(false);
    fillRow("extra", W2, "0x03m", "PM", "BUY", 2_000, 0.5, NOW - 50_000);
    const capped = loadWalletCombos(db, W2);
    expect(capped.fills).toBe(WALLET_COMBO_FILLS_MAX);
    expect(capped.fillsCapped).toBe(true);
    // 丢掉的是最旧那笔。
    expect(capped.firstTs).toBe(NOW - 10_000 - (WALLET_COMBO_FILLS_MAX - 2));
    expect(capped.lastTs).toBe(NOW - 2000);
  });

  it("按钱包读走索引", () => {
    const { db } = seed();
    const plan = db
      .prepare(
        "EXPLAIN QUERY PLAN SELECT key FROM combo_fills WHERE wallet = ? ORDER BY ts DESC LIMIT 10",
      )
      .all(W) as { detail: string }[];
    expect(plan.map((p) => p.detail).join(" ")).toContain(
      "idx_combo_fills_wallet",
    );
  });
});
