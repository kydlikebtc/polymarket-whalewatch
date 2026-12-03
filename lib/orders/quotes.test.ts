import { describe, expect, it } from "vitest";
import type { MarketFees } from "../alert";
import { openDb } from "../db";
import { simulateBookBuy, type BookLevel } from "../orderBook";
import {
  completeQuote,
  FOLLOW_PROBE_USD,
  OrderQuoteReader,
  QUOTE_GIVE_UP_SEC,
  QUOTE_READS_PER_ROUND,
  queueQuote,
  quoteFigures,
  quoteLines,
  recordQuote,
  retentionOf,
  takeAsks,
  takePendingQuotes,
  type BookReading,
} from "./quotes";

// 现价段（拆单聚合 S13）的算法和读取。规格「现价与追价成本、回报换算、钱包质量行」两张表：
// 「算什么」用案例 A（均价 57¢，卖一价 59¢），「各种情况下的写法」每一行一个用例。

const lv = (price: number, size: number): BookLevel => ({ price, size });

const reading = (
  asks: BookLevel[],
  bids: BookLevel[] = [],
  status: BookReading["status"] = "ok",
): BookReading => ({ asset: "61872865", at: 1_000, status, asks, bids });

const NO_FEES: MarketFees = { feesEnabled: false, feeSchedule: null };
const SPORTS_FEES: MarketFees = {
  feesEnabled: true,
  feeSchedule: { exponent: 1, rate: 0.05, takerOnly: true, rebateRate: 0.2 },
};

const buy = (
  asks: BookLevel[],
  o: { vwap?: number; fees?: MarketFees | null; staleRetention?: number } = {},
) =>
  quoteFigures({
    reading: reading(asks),
    side: "BUY",
    vwap: o.vwap ?? 0.57,
    fees: o.fees === undefined ? NO_FEES : o.fees,
    staleRetention: o.staleRetention ?? 0.5,
  });

const sell = (bids: BookLevel[], vwap: number) =>
  quoteFigures({
    reading: reading([lv(0.99, 10)], bids),
    side: "SELL",
    vwap,
    fees: NO_FEES,
    staleRetention: 0.5,
  });

describe("算什么（案例 A：均价 57¢，卖一价 59¢）", () => {
  const deep = [lv(0.59, 50_000), lv(0.6, 50_000)];

  it("追价成本：现价减均价，按分显示「比其均价贵 2¢」", () => {
    expect(quoteLines(buy(deep))[0]).toMatch(/^现价 59¢ · 比其均价贵 2¢ · /);
  });

  it("回报保留率：0.695 ÷ 0.754 = 92%", () => {
    const r = retentionOf(0.59, 0.57)!;
    expect((1 - 0.59) / 0.59).toBeCloseTo(0.695, 3);
    expect((1 - 0.57) / 0.57).toBeCloseTo(0.754, 3);
    expect(r).toBeCloseTo(0.9212, 4);
    expect(buy(deep).retention).toBeCloseTo(r, 12);
    expect(quoteLines(buy(deep))[0]).toBe(
      "现价 59¢ · 比其均价贵 2¢ · 回报保留 92%",
    );
  });

  it("现在跟 $100：按卖盘吃到 169.5 份，净赚 = 份额 − 100 − 手续费 → $69", () => {
    const q = buy(deep);
    expect(q.follow!.shares).toBeCloseTo(169.49, 2);
    expect(q.follow!.filledUsd).toBeCloseTo(100, 9);
    // 和 simulateBookBuy 是同一个走法。
    const sim = simulateBookBuy(deep, FOLLOW_PROBE_USD)!;
    expect(q.follow!.shares).toBeCloseTo(sim.shares, 9);
    expect(q.ask100).toBeCloseTo(sim.avgPrice, 12);
    expect(q.follow!.ret!.netUsd).toBeCloseTo(69.49, 2);
    expect(quoteLines(q)[1]).toBe("现在跟 $100 → 若中净赚 $69");
  });

  it("手续费逐档算；市场资料没查到时不减，行尾写「未计手续费」", () => {
    // 吃单手续费 = 金额 × 费率 × (1 − 价)：100 × 0.05 × 0.41 = 2.05。
    const withFee = buy(deep, { fees: SPORTS_FEES });
    expect(withFee.follow!.ret!.netUsd).toBeCloseTo(69.49 - 2.05, 2);
    expect(quoteLines(withFee)[1]).toBe("现在跟 $100 → 若中净赚 $67");
    // 两档各吃一部分：每一档按它的价算手续费。
    const twoLevels = buy([lv(0.59, 100), lv(0.6, 1000)], {
      fees: SPORTS_FEES,
    });
    const first = 0.59 * 100;
    const fee = first * 0.05 * 0.41 + (100 - first) * 0.05 * 0.4;
    const shares = 100 + (100 - first) / 0.6;
    expect(twoLevels.follow!.ret!.netUsd).toBeCloseTo(shares - 100 - fee, 9);
    expect(quoteLines(buy(deep, { fees: null }))[1]).toBe(
      "现在跟 $100 → 若中净赚 $69 · 未计手续费",
    );
  });
});

describe("各种情况下的写法", () => {
  it("现价高于均价、保留率不低于 staleRetention：贵多少、保留率；第 2 行照写", () => {
    expect(quoteLines(buy([lv(0.59, 1000)]))).toEqual([
      "现价 59¢ · 比其均价贵 2¢ · 回报保留 92%",
      "现在跟 $100 → 若中净赚 $69",
    ]);
  });

  it("保留率低于 staleRetention：末尾加「已跑远」，第 2 行照写", () => {
    const q = buy([lv(0.78, 1000)]);
    expect(q.stale).toBe(true);
    expect(q.retention).toBeCloseTo(0.3739, 4);
    expect(quoteLines(q)).toEqual([
      "现价 78¢ · 比其均价贵 21¢ · 回报保留 37% · 已跑远",
      "现在跟 $100 → 若中净赚 $28",
    ]);
    // 正好在门槛上不算跑远；门槛是配置。
    const edge = buy([lv(0.6, 1000)], { vwap: 3 / 7, staleRetention: 0.5 });
    expect(edge.retention).toBeCloseTo(0.5, 12);
    expect(edge.stale).toBe(false);
    expect(buy([lv(0.59, 1000)], { staleRetention: 0.95 }).stale).toBe(true);
  });

  it("现价低于均价：便宜多少，不写保留率；第 2 行照写", () => {
    const q = buy([lv(0.55, 1000)]);
    expect(q.stale).toBe(false);
    expect(quoteLines(q)).toEqual([
      "现价 55¢ · 比其均价便宜 2¢",
      "现在跟 $100 → 若中净赚 $82",
    ]);
  });

  it("现价等于均价：持平（按消息里显示的精度比）；第 2 行照写", () => {
    expect(quoteLines(buy([lv(0.57, 1000)]))).toEqual([
      "现价 57¢ · 与其均价持平",
      "现在跟 $100 → 若中净赚 $75",
    ]);
    // 均价 56.96¢ 显示成 57¢：现价 57¢ 写持平，不写「贵 0.04¢」。
    expect(quoteLines(buy([lv(0.57, 1000)], { vwap: 0.5696 }))[0]).toBe(
      "现价 57¢ · 与其均价持平",
    );
    // 差不到 1¢ 时写到 0.1¢，按显示的两个数相减。
    expect(quoteLines(buy([lv(0.575, 1000)], { vwap: 0.5693 }))[0]).toMatch(
      /^现价 57\.5¢ · 比其均价贵 0\.6¢ · 回报保留 9\d%$/,
    );
  });

  it("卖盘是空的：「现在没有卖单」，没有第 2 行", () => {
    const q = buy([]);
    expect(q.ok).toBe(true);
    expect(q.bestAsk).toBeNull();
    expect(q.follow).toBeNull();
    expect(q.ask100).toBeNull();
    expect(quoteLines(q)).toEqual(["现在没有卖单"]);
  });

  it("盘口不够吃 100 美元：第 2 行写「盘口只够跟 $64」", () => {
    const q = buy([lv(0.59, 50), lv(0.6, 58)]);
    expect(q.follow!.filledUsd).toBeCloseTo(64.3, 9);
    expect(q.ask100).toBeNull();
    expect(quoteLines(q)).toEqual([
      "现价 59¢ · 比其均价贵 2¢ · 回报保留 92%",
      "盘口只够跟 $64",
    ]);
  });

  it("读数失败（超时、出错）：没有现价段", () => {
    for (const status of ["timeout", "error"] as const) {
      const q = quoteFigures({
        reading: reading([], [], status),
        side: "BUY",
        vwap: 0.57,
        fees: NO_FEES,
        staleRetention: 0.5,
      });
      expect(q.ok).toBe(false);
      expect(q.bestAsk).toBeNull();
      expect(quoteLines(q)).toEqual([]);
    }
    expect(quoteLines(null)).toEqual([]);
  });

  it("卖出：现价取买一价，只写一行「现价 41¢ · 比其卖出均价低 3¢」", () => {
    expect(quoteLines(sell([lv(0.41, 500), lv(0.4, 900)], 0.44))).toEqual([
      "现价 41¢ · 比其卖出均价低 3¢",
    ]);
    expect(quoteLines(sell([lv(0.47, 500)], 0.44))).toEqual([
      "现价 47¢ · 比其卖出均价高 3¢",
    ]);
    expect(quoteLines(sell([lv(0.44, 500)], 0.44))).toEqual([
      "现价 44¢ · 与其卖出均价持平",
    ]);
    expect(quoteLines(sell([], 0.44))).toEqual(["现在没有买单"]);
    // 卖出不算保留率、不标跑远、没有「现在跟」。
    const q = sell([lv(0.2, 500)], 0.44);
    expect(q.retention).toBeNull();
    expect(q.stale).toBe(false);
    expect(q.follow).toBeNull();
  });
});

describe("小工具", () => {
  it("retentionOf：价不在 (0, 1]、均价不在 (0, 1) 里时算不了", () => {
    expect(retentionOf(0.59, 0)).toBeNull();
    expect(retentionOf(0.59, 1)).toBeNull();
    expect(retentionOf(0, 0.57)).toBeNull();
    expect(retentionOf(1, 0.57)).toBe(0);
  });

  it("takeAsks：逐档吃，吃完为止；空簿是空的", () => {
    expect(takeAsks([lv(0.5, 100), lv(0.6, 100)], 80)).toEqual([
      { size: 100, price: 0.5 },
      { size: 30 / 0.6, price: 0.6 },
    ]);
    expect(takeAsks([], 100)).toEqual([]);
  });
});

describe("OrderQuoteReader", () => {
  const book = { asks: [lv(0.59, 1000)], bids: [lv(0.56, 1000)] };

  it("每轮最多读 8 次；预算用完返回 null，新的一轮清零", async () => {
    const calls: string[] = [];
    const r = new OrderQuoteReader(async (asset) => {
      calls.push(asset);
      return book;
    });
    r.beginRound(100);
    const got = [];
    for (let i = 0; i < QUOTE_READS_PER_ROUND + 2; i++) {
      got.push(await r.read(`t${i}`, 100, 50));
    }
    expect(calls).toHaveLength(QUOTE_READS_PER_ROUND);
    expect(got.filter((g) => g == null)).toHaveLength(2);
    expect(r.reads).toBe(8);
    r.beginRound(104);
    expect(r.reads).toBe(0);
    expect((await r.read("t8", 104, 50))?.status).toBe("ok");
    expect(calls).toHaveLength(9);
  });

  it("同一个代币 30 秒内复用同一次读数（不占预算），过了 30 秒再读", async () => {
    let n = 0;
    const r = new OrderQuoteReader(async () => {
      n++;
      return book;
    });
    r.beginRound(100);
    const a = await r.read("tok", 100, 50);
    const b = await r.read("tok", 129, 50);
    expect(b).toBe(a);
    expect(n).toBe(1);
    expect(r.reads).toBe(1);
    expect(r.cached("tok", 130)).toBe(a);
    expect(r.cached("tok", 131)).toBeNull();
    r.beginRound(131);
    await r.read("tok", 131, 50);
    expect(n).toBe(2);
  });

  it("同一个代币正在读时，再要的等那一次，不另读", async () => {
    let n = 0;
    const r = new OrderQuoteReader(async () => {
      n++;
      await new Promise((res) => setTimeout(res, 5));
      return book;
    });
    r.beginRound(100);
    const [a, b] = await Promise.all([
      r.read("tok", 100, 50),
      r.read("tok", 100, 50),
    ]);
    expect(a).toBe(b);
    expect(n).toBe(1);
  });

  it("超时、出错、形状不对都给一个读数（价格空着），不抛；失败的也复用", async () => {
    const r = new OrderQuoteReader(async (asset) => {
      if (asset === "slow") return new Promise(() => {});
      if (asset === "abort") {
        const e = new Error("aborted");
        e.name = "TimeoutError";
        throw e;
      }
      if (asset === "bad") return null;
      throw new Error("fetchBook 503");
    });
    r.beginRound(100);
    const started = Date.now();
    const slow = await r.read("slow", 100, 30);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(slow).toMatchObject({ status: "timeout", asks: [], bids: [] });
    expect((await r.read("abort", 100, 30))?.status).toBe("timeout");
    expect((await r.read("bad", 100, 30))?.status).toBe("error");
    expect((await r.read("boom", 100, 30))?.status).toBe("error");
    expect(r.reads).toBe(4);
    expect(await r.read("boom", 110, 30)).toMatchObject({ status: "error" });
    expect(r.reads).toBe(4);
  });
});

describe("order_quotes", () => {
  const ref = (
    eventId: number,
    kind: "post" | "final" | "follow" = "post",
  ) => ({
    rootId: 1,
    orderId: 1,
    eventId,
    kind,
    lastFillTs: 900,
    vwap: 0.57,
  });

  function dbWithRoot() {
    const db = openDb(":memory:");
    db.prepare(
      `INSERT INTO orders (id, open_key, root_id, seq, role, wallet, asset, side, condition_id,
         first_ts, last_ts, fired_at, mode, rule_version)
       VALUES (1, 'k', 1, 0, 'root', '0xw', 'tok', 'BUY', '0xc', 900, 900, 905, 'live', 1)`,
    ).run();
    return db;
  }

  it("一条事件、一类只记一行；读不到时价格列是空值，不是 0", () => {
    const db = dbWithRoot();
    const ok = reading([lv(0.59, 1000)], [lv(0.56, 1000)]);
    recordQuote(
      db,
      ref(10),
      ok,
      quoteFigures({
        reading: ok,
        side: "BUY",
        vwap: 0.57,
        fees: null,
        staleRetention: 0.5,
      }),
    );
    const failed = reading([], [], "timeout");
    recordQuote(
      db,
      ref(10),
      failed,
      quoteFigures({
        reading: failed,
        side: "BUY",
        vwap: 0.57,
        fees: null,
        staleRetention: 0.5,
      }),
    );
    recordQuote(
      db,
      ref(11, "final"),
      failed,
      quoteFigures({
        reading: failed,
        side: "BUY",
        vwap: 0.57,
        fees: null,
        staleRetention: 0.5,
      }),
    );
    const rows = db
      .prepare(
        "SELECT event_id, kind, status, best_ask, best_bid, ask_100, retention, stale FROM order_quotes ORDER BY id",
      )
      .all();
    expect(rows).toEqual([
      {
        event_id: 10,
        kind: "post",
        status: "ok",
        best_ask: 0.59,
        best_bid: 0.56,
        ask_100: 0.59,
        retention: expect.closeTo(0.9212, 4),
        stale: 0,
      },
      {
        event_id: 11,
        kind: "final",
        status: "timeout",
        best_ask: null,
        best_bid: null,
        ask_100: null,
        retention: null,
        stale: 0,
      },
    ]);
    db.close();
  });

  it("后台读数：排着的行按先后取出，读回来填上；排了 5 分钟的记 expired", () => {
    const db = dbWithRoot();
    queueQuote(db, ref(20), 1_000);
    queueQuote(db, ref(21), 1_000 + QUOTE_GIVE_UP_SEC);
    queueQuote(db, ref(20), 1_100); // 同一条事件只排一次
    const now = 1_001 + QUOTE_GIVE_UP_SEC;
    const { pending, expired } = takePendingQuotes(db, now);
    expect(expired).toBe(1);
    expect(pending).toEqual([
      {
        id: 2,
        rootId: 1,
        asset: "tok",
        side: "BUY",
        vwap: 0.57,
        at: 1_000 + QUOTE_GIVE_UP_SEC,
      },
    ]);
    const r = { ...reading([lv(0.8, 1000)]), at: now };
    const q = quoteFigures({
      reading: r,
      side: "BUY",
      vwap: 0.57,
      fees: null,
      staleRetention: 0.5,
    });
    expect(completeQuote(db, 2, r, q)).toBe(true);
    expect(completeQuote(db, 2, r, q)).toBe(false);
    expect(
      db
        .prepare(
          "SELECT event_id, status, at, best_ask, stale FROM order_quotes ORDER BY id",
        )
        .all(),
    ).toEqual([
      { event_id: 20, status: "expired", at: 1_000, best_ask: null, stale: 0 },
      { event_id: 21, status: "ok", at: now, best_ask: 0.8, stale: 1 },
    ]);
    expect(takePendingQuotes(db, now).pending).toEqual([]);
    db.close();
  });
});
