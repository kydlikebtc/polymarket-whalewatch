import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { readFlowBoard } from "./flowBoard";
import { FLOW_FLOOR_USD, runFlowBuckets } from "./flowBuckets";
import { DEFAULT_ORDER_ENGINE, setOrderEngineConfig } from "./orders/config";
import { HOUR_SEC } from "./seriesRollup";
import type { SmartTag } from "./smartWallets";
import type { Trade } from "./types";
import { readWhaleFlow } from "./whaleFlow";

// 资金流分档按合单的读取(拆单聚合 S24,P22):鲸鱼排行页的大单金额分档(lib/whaleFlow.ts)和
// 资金流向页的全站大单(lib/flowBoard.ts)按 basis 挑列。写入端在 lib/flowBuckets.order.test.ts。

// 2026-11-11 14:00:00 UTC。
const H = Date.UTC(2026, 10, 11, 14, 0, 0) / 1000;
const NOW = H + 20 * 60;

/** 按合单的五条线 [$2k, $10k, $50k, $100k, $1M] 各 [张数, 金额],加三条线的买入。 */
interface OrderLines {
  n: [number, number, number, number, number];
  usd: [number, number, number, number, number];
  buy: [number, number, number];
}

/**
 * 一小时的流水。逐笔只写合计(没有分档的几列就是 0);order 是 null = 这一小时没按合单分。
 */
function hour(
  db: DB,
  ts: number,
  o: {
    fills?: number;
    usd?: number;
    buy?: number;
    through?: number;
    order?: OrderLines | null;
  } = {},
): void {
  const ord = o.order ?? null;
  db.prepare(
    `INSERT INTO series_flow_hour (ts, through, fills, usd, updated_at,
       fills_10k, usd_10k, fills_50k, usd_50k, fills_100k, usd_100k, fills_1m, usd_1m,
       buy, buy_10k, buy_50k, smart_fills, smart_usd, smart_buy,
       fresh_fills, fresh_usd, fresh_buy,
       ord_n, ord_usd, ord_n_10k, ord_usd_10k, ord_n_50k, ord_usd_50k,
       ord_n_100k, ord_usd_100k, ord_n_1m, ord_usd_1m, ord_buy, ord_buy_10k, ord_buy_50k)
     VALUES (?, ?, ?, ?, ?, 0, 0, 0, 0, 0, 0, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0,
             ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    ts,
    o.through ?? ts + HOUR_SEC,
    o.fills ?? 0,
    o.usd ?? 0,
    ts + HOUR_SEC + 600,
    o.buy ?? 0,
    ...(ord
      ? [
          ord.n[0],
          ord.usd[0],
          ord.n[1],
          ord.usd[1],
          ord.n[2],
          ord.usd[2],
          ord.n[3],
          ord.usd[3],
          ord.n[4],
          ord.usd[4],
          ...ord.buy,
        ]
      : Array(13).fill(null)),
  );
}

/** 一张合单:合计 usd,买入或卖出;五条线里它进得了的都算上。 */
function oneOrder(usd: number, buy = true): OrderLines {
  const floors = [2_000, 10_000, 50_000, 100_000, 1_000_000];
  const n = floors.map((f) => (usd >= f ? 1 : 0)) as OrderLines["n"];
  const amt = floors.map((f) => (usd >= f ? usd : 0)) as OrderLines["usd"];
  const b = buy ? usd : 0;
  return {
    n,
    usd: amt,
    buy: [b, usd >= 10_000 ? b : 0, usd >= 50_000 ? b : 0],
  };
}

/** 两份 OrderLines 加起来。 */
function plus(a: OrderLines, b: OrderLines): OrderLines {
  return {
    n: a.n.map((v, i) => v + b.n[i]) as OrderLines["n"],
    usd: a.usd.map((v, i) => v + b.usd[i]) as OrderLines["usd"],
    buy: a.buy.map((v, i) => v + b.buy[i]) as OrderLines["buy"],
  };
}

describe("鲸鱼排行页:大单金额分档按合单", () => {
  it("不带 basis 和 basis=fill 一样,都没有 order 这一项(响应逐字节不变)", () => {
    const db = openDb(":memory:");
    hour(db, H - HOUR_SEC, {
      fills: 4,
      usd: 120_000,
      order: oneOrder(120_000),
    });
    const plain = readWhaleFlow(db, NOW);
    expect("order" in plain).toBe(false);
    expect(JSON.stringify(readWhaleFlow(db, NOW, "fill"))).toBe(
      JSON.stringify(plain),
    );
    db.close();
  });

  it("空库:有规则,since 和 windows 是 null", () => {
    const db = openDb(":memory:");
    const f = readWhaleFlow(db, NOW, "order");
    expect(f.end).toBeNull();
    expect(f.order).toEqual({
      rule: { gapSec: 120, maxSpanSec: 600 },
      since: null,
      windows: null,
    });
    db.close();
  });

  it("按合单另算一份;别的(热力格、按单笔的分档、几个时刻)和按单笔一样", () => {
    const db = openDb(":memory:");
    hour(db, H - 2 * HOUR_SEC, {
      fills: 3,
      usd: 9_000,
      order: oneOrder(9_000, false),
    });
    hour(db, H - HOUR_SEC, {
      fills: 5,
      usd: 1_250_000,
      order: plus(oneOrder(1_200_000), oneOrder(50_000)),
    });
    const fill = readWhaleFlow(db, NOW);
    const order = readWhaleFlow(db, NOW, "order");
    const { order: o, ...rest } = order;
    expect(rest).toEqual(fill);
    expect(o!.since).toBe(H - 2 * HOUR_SEC);
    const w1 = o!.windows!["1h"];
    expect(w1).toMatchObject({ hours: 1, read: 1, before: 0, missing: 0 });
    expect(w1.tiers).toEqual([
      { fills: 0, usd: 0 },
      { fills: 0, usd: 0 },
      { fills: 1, usd: 50_000 },
      { fills: 0, usd: 0 },
      { fills: 1, usd: 1_200_000 },
    ]);
    expect(w1.total).toEqual({ fills: 2, usd: 1_250_000 });
    const w4 = o!.windows!["4h"];
    expect(w4).toMatchObject({ hours: 4, read: 2, before: 2, missing: 0 });
    expect(w4.tiers[0]).toEqual({ fills: 1, usd: 9_000 });
    expect(w4.total).toEqual({ fills: 3, usd: 1_259_000 });
    db.close();
  });

  it("没按合单分的小时:开始分以前的算 before,以后的(截断、没读全)算 missing", () => {
    const db = openDb(":memory:");
    // 13 点没读全不算 end;12 点读全了,是 end 往前第一个小时。
    hour(db, H - 6 * HOUR_SEC, { fills: 1, usd: 5_000, order: null }); // 上线以前
    hour(db, H - 5 * HOUR_SEC, {
      fills: 1,
      usd: 5_000,
      order: oneOrder(5_000),
    });
    hour(db, H - 4 * HOUR_SEC, { fills: 1, usd: 5_000, order: null }); // 截断
    hour(db, H - 3 * HOUR_SEC, {
      fills: 1,
      usd: 5_000,
      through: H - 3 * HOUR_SEC + 1_800,
      order: oneOrder(5_000),
    }); // 没读全
    hour(db, H - 2 * HOUR_SEC, {
      fills: 1,
      usd: 5_000,
      order: oneOrder(5_000),
    });
    hour(db, H - HOUR_SEC, {
      fills: 1,
      usd: 5_000,
      through: H - 600,
      order: oneOrder(5_000),
    });
    const f = readWhaleFlow(db, NOW, "order");
    expect(f.end).toBe(H - HOUR_SEC);
    expect(f.order!.since).toBe(H - 5 * HOUR_SEC);
    // end 是 13:00(12 点是最近一个读全的小时)。4h 是 [09:00, 13:00):09、12 读全了,
    // 10 截断、11 没读全。
    const w4 = f.order!.windows!["4h"];
    expect(w4).toMatchObject({ read: 2, before: 0, missing: 2 });
    // 24h 往前到前一天 13:00:08 点和更早的小时都在开始按合单分以前。
    expect(f.order!.windows!["24h"]).toMatchObject({
      read: 2,
      before: 20,
      missing: 2,
    });
    expect(w4.total).toEqual({ fills: 2, usd: 10_000 });
    // 按单笔那一份:截断的小时照常有数,只有没读全的那个算 missing。
    expect(f.windows!["4h"]).toMatchObject({ read: 3, missing: 1 });
    db.close();
  });

  it("规则是合单引擎此刻的配置", () => {
    const db = openDb(":memory:");
    setOrderEngineConfig(db, { ...DEFAULT_ORDER_ENGINE, gapSec: 90 });
    expect(readWhaleFlow(db, NOW, "order").order!.rule).toEqual({
      gapSec: 90,
      maxSpanSec: 600,
    });
    db.close();
  });
});

describe("资金流向页:全站大单按合单", () => {
  /** 72 小时的流水:前 48 小时没按合单分(上线以前),后 24 小时一小时一张 $60k 的买入。 */
  function seed(db: DB): void {
    for (let i = 72; i >= 1; i--) {
      const ts = H - i * HOUR_SEC;
      hour(db, ts, {
        fills: 4,
        usd: 60_000,
        buy: 30_000,
        order: i <= 24 ? oneOrder(60_000) : null,
      });
    }
  }

  it("不带 basis 和 basis=fill 一样,都没有 order 这一项", () => {
    const db = openDb(":memory:");
    seed(db);
    const plain = readFlowBoard(db, NOW, { win: "24h" });
    expect("order" in plain).toBe(false);
    expect(
      JSON.stringify(readFlowBoard(db, NOW, { win: "24h", basis: "fill" })),
    ).toBe(JSON.stringify(plain));
    db.close();
  });

  it("按合单多给一块 order,别的一样不动", () => {
    const db = openDb(":memory:");
    seed(db);
    const fill = readFlowBoard(db, NOW, { win: "7d" });
    const { order, ...rest } = readFlowBoard(db, NOW, {
      win: "7d",
      basis: "order",
    });
    expect(rest).toEqual(fill);
    expect(order!.rule).toEqual({ gapSec: 120, maxSpanSec: 600 });
    expect(order!.since).toBe(H - 24 * HOUR_SEC);
    // 7 天 168 个小时:读全了、分过合单的 24 个,开始分以前的 144 个。
    expect(order!.site).toEqual({
      hours: 168,
      read: 24,
      before: 144,
      missing: 0,
      whale: { buy: 24 * 60_000, sell: 0, fills: 24 },
    });
    db.close();
  });

  it("最小金额挑哪条线:$2k、$10k、$50k 三条都在,合计不到线的合单不算", () => {
    const db = openDb(":memory:");
    hour(db, H - HOUR_SEC, {
      fills: 9,
      usd: 300_000,
      buy: 0,
      order: plus(
        plus(oneOrder(8_000), oneOrder(40_000, false)),
        oneOrder(120_000),
      ),
    });
    const site = (min: 2_000 | 10_000 | 50_000) =>
      readFlowBoard(db, NOW, { win: "1h", min, basis: "order" }).order!.site!
        .whale;
    expect(site(2_000)).toEqual({ buy: 128_000, sell: 40_000, fills: 3 });
    expect(site(10_000)).toEqual({ buy: 120_000, sell: 40_000, fills: 2 });
    expect(site(50_000)).toEqual({ buy: 120_000, sell: 0, fills: 1 });
    db.close();
  });

  it("走势的格子和按单笔的对齐;开始按合单分以前的格子 read 是 0", () => {
    const db = openDb(":memory:");
    seed(db);
    const b = readFlowBoard(db, NOW, { basis: "order" });
    const o = b.order!;
    for (const k of ["hourly", "daily"] as const) {
      expect(o[k]!.t0).toBe(b[k]!.t0);
      expect(o[k]!.step).toBe(b[k]!.step);
      expect(o[k]!.read.length).toBe(b[k]!.read.length);
      expect(o[k]!.whaleBuy.length).toBe(b[k]!.read.length);
    }
    const h = o.hourly!;
    const at = (ts: number) => (ts - h.t0) / HOUR_SEC;
    expect(h.read[at(H - 25 * HOUR_SEC)]).toBe(0);
    expect(h.read[at(H - 24 * HOUR_SEC)]).toBe(1);
    expect(h.whaleBuy[at(H - 24 * HOUR_SEC)]).toBe(60_000);
    expect(h.whaleFills[at(H - HOUR_SEC)]).toBe(1);
    // 按单笔的那一份 72 个小时都有。
    expect(b.hourly!.read.filter((r) => r > 0).length).toBe(72);
    expect(h.read.filter((r) => r > 0).length).toBe(24);
    expect(o.daily!.read.reduce((s, r) => s + r, 0)).toBe(24);
    db.close();
  });

  it("没有读全的小时:order 只有规则和 since", () => {
    const db = openDb(":memory:");
    const b = readFlowBoard(db, NOW, { basis: "order" });
    expect(b.end).toBeNull();
    expect(b.order).toEqual({
      rule: { gapSec: 120, maxSpanSec: 600 },
      since: null,
      site: null,
      hourly: null,
      daily: null,
    });
    db.close();
  });
});

describe("验收 3:四笔各 3 万的合单,按单笔不进 5 万线,按合单进", () => {
  it("从写入到两个读取:同一个钱包两分钟里四笔 $30k 买入", async () => {
    const db = openDb(":memory:");
    const trades: Trade[] = [0, 40, 80, 120].map((d, i) => ({
      proxyWallet: "0x3333333333333333333333333333333333333333",
      side: "BUY",
      asset: "asset-1-0",
      conditionId: `0x${"1".padStart(64, "0")}`,
      size: 60_000,
      price: 0.5,
      timestamp: H - HOUR_SEC + 600 + d,
      title: "market 1",
      slug: "market-1",
      eventSlug: "event-1",
      outcome: "Yes",
      outcomeIndex: 0,
      transactionHash: `0xacc3${i}`,
    }));
    await runFlowBuckets({
      db,
      trades,
      effectiveSinceSec: NOW - 6 * HOUR_SEC,
      sideFailed: false,
      floorUsd: FLOW_FLOOR_USD,
      windowAtSec: NOW,
      smart: new Map<string, SmartTag>(),
      pause: async () => {},
    });
    const flow = readFlowBoard(db, NOW, {
      win: "1h",
      min: 50_000,
      basis: "order",
    });
    expect(flow.end).toBe(H);
    expect(flow.site!.whale).toEqual({ buy: 0, sell: 0, fills: 0 });
    expect(flow.order!.site!.whale).toEqual({
      buy: 120_000,
      sell: 0,
      fills: 1,
    });
    const whales = readWhaleFlow(db, NOW, "order");
    // 按单笔:四笔都在 $10k–50k 那一档;按合单:一张 $120k,在 $100k–1M 那一档。
    expect(whales.windows!["1h"].tiers[1]).toEqual({ fills: 4, usd: 120_000 });
    expect(whales.order!.windows!["1h"].tiers[1]).toEqual({
      fills: 0,
      usd: 0,
    });
    expect(whales.order!.windows!["1h"].tiers[3]).toEqual({
      fills: 1,
      usd: 120_000,
    });
    db.close();
  });
});
