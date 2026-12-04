import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import {
  buildSmallOnlyRecord,
  DEFAULT_SMALL_ONLY_RECORD_RULES,
  loadSmallOnlyRecord,
  marketOdds,
  readSmallOnlyRows,
  type SmallOnlyRow,
} from "./smallOnlyRecord";
import { closeOrder, persistOrder, type EngineFill } from "./store";

// 全小单战绩卡片的报告（拆单聚合 S17 验收 3）：样本数、命中率，分出输赢的不到 30 张写「样本不足」。

const T = 1_800_500_000;

const row = (n: number, over: Partial<SmallOnlyRow> = {}): SmallOnlyRow => ({
  orderId: n,
  conditionId: `0xc${n}`,
  outcomeIndex: 0,
  side: "BUY",
  vwap: 0.5,
  usd: 12_000,
  closedAt: T + n,
  pushed: false,
  resolved: true,
  resolutionPrice: 1,
  won: true,
  checkedAt: T + 3_600,
  ...over,
});

describe("buildSmallOnlyRecord", () => {
  it("一张都没有：两组都是 0 张，命中率和超额都没有读数", () => {
    const r = buildSmallOnlyRecord({ rows: [], nowSec: T });
    expect(r.groups.map((g) => [g.key, g.orders])).toEqual([
      ["all", 0],
      ["pushed", 0],
    ]);
    expect(r.groups[0].hit.rate).toBeNull();
    expect(r.groups[0].excess.verdict).toBe("none");
    expect(r.firstTs).toBeNull();
    expect(r.declarations).toHaveLength(6);
  });

  it("分出输赢的不到 30 张：不给命中率、市场预期和超额；满 30 张给出", () => {
    // 29 张分出输赢（20 中），1 张平局，2 张还没结算（其中 1 张没查过）。
    const rows: SmallOnlyRow[] = [];
    for (let i = 1; i <= 29; i++) {
      rows.push(row(i, { won: i <= 20, resolutionPrice: i <= 20 ? 1 : 0 }));
    }
    rows.push(row(30, { resolutionPrice: 0.5, won: null }));
    rows.push(row(31, { resolved: false, resolutionPrice: null, won: null }));
    rows.push(
      row(32, {
        resolved: false,
        resolutionPrice: null,
        won: null,
        checkedAt: null,
      }),
    );
    const r = buildSmallOnlyRecord({ rows, nowSec: T });
    const all = r.groups[0];
    expect(all).toMatchObject({
      orders: 32,
      settled: 30,
      waiting: 2,
      unchecked: 1,
      markets: 32,
    });
    expect(all.hit).toMatchObject({
      n: 29,
      hits: 20,
      rate: null,
      lo: null,
      hi: null,
      pushes: 1,
      pending: 2,
    });
    expect(all.excess).toMatchObject({
      n: 29,
      expected: null,
      verdict: "insufficient",
    });

    // 再分出一张（中）：30 张，给命中率、市场预期。
    const more = buildSmallOnlyRecord({
      rows: [...rows, row(33)],
      nowSec: T,
    }).groups[0];
    expect(more.hit.n).toBe(30);
    expect(more.hit.rate).toBeCloseTo(21 / 30, 10);
    expect(more.hit.lo).not.toBeNull();
    expect(more.excess.expected).toBeCloseTo(15, 10);
    expect(more.excess.expectedRate).toBeCloseTo(0.5, 10);
    expect(more.excess.excess).toBeCloseTo(6, 10);
  });

  it("市场预期：买入按均价，卖出按 1 − 均价；均价不在 (0, 1) 里不算", () => {
    expect(marketOdds({ side: "BUY", vwap: 0.7 })).toBeCloseTo(0.7, 10);
    expect(marketOdds({ side: "SELL", vwap: 0.7 })).toBeCloseTo(0.3, 10);
    expect(marketOdds({ side: "BUY", vwap: null })).toBeNull();
    expect(marketOdds({ side: "BUY", vwap: 1 })).toBeNull();
    const rows: SmallOnlyRow[] = [];
    for (let i = 1; i <= 30; i++) {
      rows.push(
        row(i, { side: "SELL", vwap: 0.8, resolutionPrice: 0, won: true }),
      );
    }
    const g = buildSmallOnlyRecord({ rows, nowSec: T }).groups[0];
    expect(g.excess.expected).toBeCloseTo(6, 10);
    expect(g.excess.excess).toBeCloseTo(24, 10);
    expect(g.excess.verdict).toBe("beyond");
  });

  it("推送了的那一组只算推送了的合单", () => {
    const r = buildSmallOnlyRecord({
      rows: [
        row(1, { pushed: true }),
        row(2),
        row(3, { pushed: true, won: false, resolutionPrice: 0 }),
      ],
      nowSec: T,
    });
    expect(r.groups[1]).toMatchObject({ key: "pushed", orders: 2, settled: 2 });
    expect(r.groups[1].hit).toMatchObject({ n: 2, hits: 1, rate: null });
    expect(r.firstTs).toBe(T + 1);
    expect(r.lastTs).toBe(T + 3);
    expect(r.rules).toEqual(DEFAULT_SMALL_ONLY_RECORD_RULES);
  });
});

const fill = (
  n: number,
  ts: number,
  usd: number,
  asset: string,
): EngineFill => ({
  key: `0xtx${n}:${asset}:0xw${asset}:BUY`,
  wallet: `0xw${asset}`,
  asset,
  side: "BUY",
  conditionId: `0xC${asset}`,
  outcome: "Yes",
  outcomeIndex: 0,
  title: "Demo market",
  slug: "demo",
  eventSlug: "demo-event",
  ts,
  size: usd / 0.5,
  price: 0.5,
  usd,
  tx: `0xtx${n}`,
  caughtAt: ts + 5,
  anchored: false,
});

describe("readSmallOnlyRows", () => {
  it("推没推看模式和首发压没压着；conditionId 读成小写", () => {
    const db = openDb(":memory:");
    const make = (asset: string, mode: "live" | "shadow", hold: boolean) => {
      const r = persistOrder(db, {
        fills: [fill(1, T, 4_000, asset), fill(2, T + 20, 7_000, asset)],
        nowSec: T + 60,
        gapSec: 120,
        maxSpanSec: 600,
        trackHours: 24,
        smallOnly: true,
        smart: false,
        mode,
        holdOpen: hold,
        paramsHash: "h",
        ruleVersion: 1,
      })!;
      closeOrder(db, r.order.id, () => "gap", T + 400);
      return r.order.id;
    };
    const held = make("a", "live", true);
    const pushed = make("b", "live", false);
    const shadow = make("c", "shadow", false);
    const rows = readSmallOnlyRows(db);
    expect(rows.map((r) => [r.orderId, r.pushed])).toEqual([
      [held, false],
      [pushed, true],
      [shadow, false],
    ]);
    expect(rows[0]).toMatchObject({
      conditionId: "0xca",
      side: "BUY",
      vwap: 0.5,
      usd: 11_000,
      closedAt: T + 400,
      resolved: false,
      won: null,
      checkedAt: null,
    });
    const r = loadSmallOnlyRecord(db, T + 500);
    expect(r.groups.map((g) => g.orders)).toEqual([3, 1]);
    expect(r.elapsedMs).not.toBeNull();
  });

  it("推送了的看触发时首发压没压：收单之后链上才进来锚点、压着的首发放出来的不算；没有 held 键的老行按全小单推断成压着", () => {
    const db = openDb(":memory:");
    const base = {
      gapSec: 120,
      maxSpanSec: 600,
      trackHours: 24,
      smart: false,
      mode: "live" as const,
      paramsHash: "h",
      ruleVersion: 1,
    };
    const held = persistOrder(db, {
      ...base,
      fills: [fill(1, T, 4_000, "d"), fill(2, T + 20, 7_000, "d")],
      nowSec: T + 60,
      smallOnly: true,
      holdOpen: true,
    })!;
    closeOrder(db, held.order.id, () => "gap", T + 400);
    // 收单之后链上进来一笔过门槛的成交（链上的下一张合单）：压着的首发放出来，push_state 回到空。
    const add = persistOrder(db, {
      ...base,
      fills: [{ ...fill(3, T + 600, 15_000, "d"), anchored: true }],
      nowSec: T + 610,
      smallOnly: false,
    })!;
    expect(add.order.id).not.toBe(held.order.id);
    expect(add.order.rootId).toBe(held.order.id);
    const openOf = (id: number) =>
      db
        .prepare(
          "SELECT push_state FROM order_events WHERE root_id = ? AND kind = 'open'",
        )
        .get(id);
    expect(openOf(held.order.id)).toEqual({ push_state: "" });
    // 全小单推送开着时触发、发出去的。
    const sent = persistOrder(db, {
      ...base,
      fills: [fill(4, T, 4_000, "e"), fill(5, T + 20, 7_000, "e")],
      nowSec: T + 60,
      smallOnly: true,
    })!;
    closeOrder(db, sent.order.id, () => "gap", T + 400);
    expect(readSmallOnlyRows(db).map((x) => [x.orderId, x.pushed])).toEqual([
      [held.order.id, false],
      [sent.order.id, true],
    ]);
    // P14 之前写的首发没有 held 键：那时全小单推送一直关着，正式模式下的全小单首发都压着。
    db.prepare(
      "UPDATE order_events SET payload = json_remove(payload, '$.held')",
    ).run();
    expect(readSmallOnlyRows(db).map((x) => x.pushed)).toEqual([false, false]);
  });
});
