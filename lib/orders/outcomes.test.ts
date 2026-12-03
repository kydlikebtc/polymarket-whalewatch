import { describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "../db";
import type { MarketMeta } from "../gamma";
import {
  ORDER_OUTCOMES_SEEDED_KEY,
  runOrderOutcomeCycle,
  seedOrderOutcomes,
} from "./outcomes";
import {
  closeOrder,
  markAnchored,
  persistOrder,
  type EngineFill,
  type PersistInput,
} from "./store";

// 全小单合单的结算结果（拆单聚合 S17）：收单时还是全小单的根合单记进 order_outcomes，结果回填
// 循环补结算价和输赢（验收 2、3）。

const T = 1_800_400_000;

const fill = (
  n: number,
  ts: number,
  usd: number,
  over: Partial<EngineFill> = {},
): EngineFill => ({
  key: `0xtx${n}:tok${over.asset ?? "1"}:0xw${n}:${over.side ?? "BUY"}`,
  wallet: `0xw${n}`,
  asset: "tok1",
  side: "BUY",
  conditionId: "0xc1",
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
  ...over,
});

const input = (
  fills: EngineFill[],
  over: Partial<PersistInput> = {},
): PersistInput => ({
  fills,
  nowSec: T + 60,
  gapSec: 120,
  maxSpanSec: 600,
  trackHours: 24,
  smallOnly: true,
  smart: false,
  mode: "shadow",
  paramsHash: "h",
  ruleVersion: 1,
  ...over,
});

/** 落一张合单（默认全小单）并收单；返回合单编号。 */
function order(
  db: DB,
  fills: EngineFill[],
  over: Partial<PersistInput> = {},
  close = true,
): number {
  const r = persistOrder(db, input(fills, over))!;
  if (close) {
    expect(closeOrder(db, r.order.id, () => "gap", T + 400).status).toBe(
      "closed",
    );
  }
  return r.order.id;
}

const meta = (over: Partial<MarketMeta> = {}): MarketMeta => ({
  conditionId: "0xc1",
  volume24hr: 100_000,
  liquidity: 50_000,
  endDate: null,
  closed: false,
  category: null,
  feesEnabled: false,
  feeType: null,
  feeSchedule: null,
  umaDisputed: false,
  outcomes: ["Yes", "No"],
  clobTokenIds: ["tok-a", "tok-b"],
  outcomePrices: [0.5, 0.5],
  gameStartTime: null,
  eventStartTime: null,
  ...over,
});

function fakeMeta(metas: Record<string, MarketMeta>) {
  return vi.fn(async (cids: string[]) => {
    const out: Record<string, MarketMeta> = {};
    for (const c of cids) if (metas[c]) out[c] = metas[c];
    return out;
  });
}

const outcomes = (db: DB) =>
  db
    .prepare(
      "SELECT order_id, resolved, resolution_price, won, checked_at FROM order_outcomes ORDER BY order_id",
    )
    .all() as {
    order_id: number;
    resolved: number;
    resolution_price: number | null;
    won: number | null;
    checked_at: number | null;
  }[];

describe("收单时记下（验收 2）", () => {
  it("收单时还是全小单的根合单记一行；不是全小单的、链上后面的合单、还开着的都不记", () => {
    const db = openDb(":memory:");
    const small = order(db, [fill(1, T, 4_000), fill(2, T + 20, 7_000)]);
    const anchored = order(
      db,
      [
        fill(3, T, 15_000, {
          anchored: true,
          asset: "tok3",
          conditionId: "0xc3",
        }),
      ],
      { smallOnly: false },
    );
    const open = order(
      db,
      [
        fill(4, T, 4_000, { asset: "tok4" }),
        fill(5, T + 10, 7_000, { asset: "tok4" }),
      ],
      {},
      false,
    );
    expect(outcomes(db).map((r) => r.order_id)).toEqual([small]);
    expect(outcomes(db)[0]).toMatchObject({
      resolved: 0,
      resolution_price: null,
      won: null,
      checked_at: null,
    });
    expect(anchored).toBeGreaterThan(small);
    expect(open).toBeGreaterThan(anchored);
  });

  it("中途进来锚点的不记；收单之后才进来锚点的照样留着（归属以收单那一刻为准）", () => {
    const db = openDb(":memory:");
    // 开着的时候进来锚点：small_only 变 0，收单时不记。
    const r = persistOrder(
      db,
      input([fill(1, T, 4_000), fill(2, T + 20, 7_000)]),
    )!;
    markAnchored(db, [fill(2, T + 20, 7_000).key], T + 70);
    closeOrder(db, r.order.id, () => "gap", T + 400);
    // 收单之后才进来锚点。
    const late = order(db, [
      fill(3, T, 4_000, { asset: "tok3", conditionId: "0xc3" }),
      fill(4, T + 20, 7_000, { asset: "tok3", conditionId: "0xc3" }),
    ]);
    markAnchored(
      db,
      [fill(4, T + 20, 7_000, { asset: "tok3", conditionId: "0xc3" }).key],
      T + 500,
    );
    const rows = db
      .prepare("SELECT id, small_only FROM orders ORDER BY id")
      .all() as { id: number; small_only: number }[];
    expect(rows).toEqual([
      { id: r.order.id, small_only: 0 },
      { id: late, small_only: 0 },
    ]);
    expect(outcomes(db).map((x) => x.order_id)).toEqual([late]);
  });
});

describe("结果回填（验收 3）", () => {
  it("已结算的写上结算价和输赢：买入按均价、卖出反过来；平局 won 是 NULL；开着的和有争议的只记查的时刻", async () => {
    const db = openDb(":memory:");
    const m = (n: number, over: Partial<EngineFill> = {}) => [
      fill(n * 10, T, 4_000, {
        asset: `tok${n}`,
        conditionId: `0xc${n}`,
        ...over,
      }),
      fill(n * 10 + 1, T + 20, 7_000, {
        asset: `tok${n}`,
        conditionId: `0xc${n}`,
        ...over,
      }),
    ];
    const buyWin = order(db, m(1, { price: 0.4, size: 10_000 }));
    const sellWin = order(db, m(2, { side: "SELL", price: 0.6 }));
    const buyLoss = order(db, m(3, { price: 0.7 }));
    const draw = order(db, m(4));
    const open = order(db, m(5));
    const disputed = order(db, m(6));
    const getMeta = fakeMeta({
      "0xc1": meta({ closed: true, outcomePrices: [1, 0] }),
      "0xc2": meta({ closed: true, outcomePrices: [0, 1] }),
      "0xc3": meta({ closed: true, outcomePrices: [0, 1] }),
      "0xc4": meta({ closed: true, outcomePrices: [0.5, 0.5] }),
      "0xc5": meta({ closed: false, outcomePrices: [0.6, 0.4] }),
      "0xc6": meta({ closed: true, umaDisputed: true, outcomePrices: [1, 0] }),
    });
    const r = await runOrderOutcomeCycle(db, { getMeta, nowSec: T + 3_600 });
    expect(r).toEqual({
      seeded: 0,
      markets: 6,
      settled: 4,
      pending: 2,
      unchecked: 0,
    });
    const byId = new Map(outcomes(db).map((x) => [x.order_id, x]));
    expect(byId.get(buyWin)).toMatchObject({
      resolved: 1,
      resolution_price: 1,
      won: 1,
    });
    expect(byId.get(sellWin)).toMatchObject({
      resolved: 1,
      resolution_price: 0,
      won: 1,
    });
    expect(byId.get(buyLoss)).toMatchObject({
      resolved: 1,
      resolution_price: 0,
      won: 0,
    });
    expect(byId.get(draw)).toMatchObject({
      resolved: 1,
      resolution_price: 0.5,
      won: null,
    });
    for (const id of [open, disputed]) {
      expect(byId.get(id)).toMatchObject({
        resolved: 0,
        won: null,
        checked_at: T + 3_600,
      });
    }

    // 一小时内不再查；过了一小时只查没结算的两个市场。
    await runOrderOutcomeCycle(db, { getMeta, nowSec: T + 3_700 });
    expect(getMeta).toHaveBeenCalledTimes(1);
    await runOrderOutcomeCycle(db, { getMeta, nowSec: T + 7_300 });
    expect(getMeta).toHaveBeenCalledTimes(2);
    expect(getMeta.mock.calls[1][0].sort()).toEqual(["0xc5", "0xc6"]);
  });

  it("上游一个都没取回来（getMeta 抛错）：什么都不写，下一轮再来", async () => {
    const db = openDb(":memory:");
    order(db, [fill(1, T, 4_000), fill(2, T + 20, 7_000)]);
    const r = await runOrderOutcomeCycle(db, {
      getMeta: async () => {
        throw new Error("down");
      },
      nowSec: T + 3_600,
    });
    expect(r).toMatchObject({
      markets: 0,
      settled: 0,
      pending: 1,
      unchecked: 1,
    });
    expect(outcomes(db)[0].checked_at).toBeNull();
  });

  it("一轮最多查 maxMarkets 个市场，从没查过的先", async () => {
    const db = openDb(":memory:");
    for (let n = 1; n <= 3; n++) {
      order(db, [
        fill(n * 10, T, 4_000, { asset: `tok${n}`, conditionId: `0xc${n}` }),
        fill(n * 10 + 1, T + 20, 7_000, {
          asset: `tok${n}`,
          conditionId: `0xc${n}`,
        }),
      ]);
    }
    const getMeta = fakeMeta({});
    await runOrderOutcomeCycle(db, {
      getMeta,
      nowSec: T + 3_600,
      maxMarkets: 2,
    });
    expect(getMeta.mock.calls[0][0]).toEqual(["0xc1", "0xc2"]);
    await runOrderOutcomeCycle(db, {
      getMeta,
      nowSec: T + 3_610,
      maxMarkets: 2,
    });
    expect(getMeta.mock.calls[1][0]).toEqual(["0xc3"]);
  });
});

describe("上线之前收单的全小单合单（只补一次）", () => {
  it("按此刻的标记补进来，记下补过；之后不再补", () => {
    const db = openDb(":memory:");
    const a = order(db, [fill(1, T, 4_000), fill(2, T + 20, 7_000)]);
    // 模拟这一版之前收单的：库里没有它的 order_outcomes 行。
    db.prepare("DELETE FROM order_outcomes").run();
    expect(seedOrderOutcomes(db, T + 900)).toBe(1);
    expect(outcomes(db).map((r) => r.order_id)).toEqual([a]);
    expect(
      db
        .prepare("SELECT value FROM config WHERE key = ?")
        .get(ORDER_OUTCOMES_SEEDED_KEY),
    ).toEqual({ value: String(T + 900) });
    db.prepare("DELETE FROM order_outcomes").run();
    expect(seedOrderOutcomes(db, T + 1_000)).toBe(0);
    expect(outcomes(db)).toEqual([]);
  });
});
