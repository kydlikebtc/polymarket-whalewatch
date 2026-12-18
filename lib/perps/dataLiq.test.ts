import { describe, expect, it } from "vitest";
import {
  DATA_PERPS_HOUR_KEEP_DAYS,
  DATA_PERPS_LIQ_KEEP_DAYS,
} from "../dataApiRules";
import { openDb, type DB } from "../db";
import {
  findPerpsInstrument,
  readDataLiqHistory,
  readDataLiquidations,
  siteReadThrough,
} from "./dataLiq";
import { hourOf } from "./store";
import {
  PERPS_TRADE_HOUR_KEEP_DAYS,
  PERPS_TRADES_CURSOR_KEY,
  PERPS_TRADES_KEEP_DAYS,
  writeTrades,
  type PerpsTrade,
  type PerpsTradeSide,
} from "./trades";

// 数据接口 · 永续爆仓（Z10）的读取层：明细的筛选和翻页、汇总的「读到了」和 0 分开、只给过完读全了的时段。

const H = hourOf(1_797_700_000); // 17:00 UTC
const D = Math.floor(H / 86_400) * 86_400;
/** 一小时过了一半。 */
const NOW = H + 1800;

function addInstrument(
  db: DB,
  id: number,
  symbol: string,
  extra: { settled?: number; opensAt?: number | null; display?: string } = {},
): void {
  db.prepare(
    `INSERT INTO perps_instruments (instrument_id, symbol, display_symbol, updated_at, settled, opens_at)
     VALUES (?, ?, ?, 0, ?, ?)`,
  ).run(
    id,
    symbol,
    extra.display ?? null,
    extra.settled ?? 0,
    extra.opensAt ?? null,
  );
}

function setReadAt(db: DB, readAt: Record<number, number>): void {
  const c = Object.fromEntries(
    Object.entries(readAt).map(([id, t]) => [
      id,
      { ms: 0, ids: [], readAt: t },
    ]),
  );
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    PERPS_TRADES_CURSOR_KEY,
    JSON.stringify(c),
  );
}

let nextId = 1;
/** 一笔成交，价 100；liq 给了就是上游标的爆仓（被强平的一方由成交价对标记价定）。 */
function tr(
  instrumentId: number,
  tsSec: number,
  notional: number,
  o: { side?: PerpsTradeSide; liq?: PerpsTradeSide } = {},
): PerpsTrade {
  return {
    tradeId: nextId++,
    instrumentId,
    side:
      o.side ??
      (o.liq === "long" ? "short" : o.liq === "short" ? "long" : "long"),
    price: 100,
    quantity: notional / 100,
    notional,
    tsMs: tsSec * 1000 + 250,
    settlement: false,
    liq: o.liq
      ? { mark: o.liq === "long" ? 101 : 99, method: "backstop" }
      : null,
  };
}

/** BTC（1）、ETH（2）有成交；SOL（3）下架，FUT（4）还没开盘。 */
function seed(): { db: DB; t: Record<string, PerpsTrade> } {
  const db = openDb(":memory:");
  addInstrument(db, 1, "BTC-USD", { display: "BTC" });
  addInstrument(db, 2, "ETH-USD");
  addInstrument(db, 3, "SOL-USD", { settled: 1 });
  addInstrument(db, 4, "FUT-USD", { opensAt: NOW + 86_400 });
  const t = {
    yday: tr(1, D - 86_400 + 3600 + 30, 500), // 昨天 01:00 那一小时，BTC 第一笔
    a: tr(1, H - 5 * 3600 + 100, 1_000),
    b: tr(1, H - 3 * 3600 + 10, 40_000, { liq: "long" }),
    c: tr(1, H - 3 * 3600 + 15, 25_000, { liq: "long" }),
    d: tr(1, H - 3600 + 5, 2_000, { side: "short" }),
    e: tr(1, H + 60, 15_000, { liq: "short" }), // 这一小时还没过完
    f: tr(2, H - 2 * 3600 + 30, 90_000, { liq: "short" }),
    g: tr(2, NOW - 9 * 86_400, 70_000, { liq: "long" }), // 9 天前
  };
  db.transaction(() => writeTrades(db, Object.values(t), NOW))();
  setReadAt(db, { 1: NOW - 60, 2: NOW - 120 });
  return { db, t };
}

const liqOpts = {
  instrument: null,
  side: null,
  minUsd: 0,
  days: 7,
  limit: 100,
  before: null,
};
const ids = (rows: { tradeId: number }[]) => rows.map((r) => r.tradeId);

describe("retention", () => {
  it("the data API caps match what the perps store keeps", () => {
    expect(DATA_PERPS_HOUR_KEEP_DAYS).toBe(PERPS_TRADE_HOUR_KEEP_DAYS);
    expect(DATA_PERPS_LIQ_KEEP_DAYS).toBe(PERPS_TRADES_KEEP_DAYS);
  });
});

describe("findPerpsInstrument", () => {
  it("matches the lower-case pair, ignoring case", () => {
    const { db } = seed();
    expect(findPerpsInstrument(db, "btc-usd")).toEqual({
      instrumentId: 1,
      slug: "btc-usd",
      display: "BTC",
    });
    expect(findPerpsInstrument(db, "ETH-USD")).toEqual({
      instrumentId: 2,
      slug: "eth-usd",
      display: "ETH-USD",
    });
    expect(findPerpsInstrument(db, "doge-usd")).toBeNull();
  });
});

describe("readDataLiquidations", () => {
  it("lists flagged fills newest first inside the window, with the side read from price vs mark", () => {
    const { db, t } = seed();
    const out = readDataLiquidations(db, NOW, liqOpts);
    expect(ids(out.rows)).toEqual([
      t.e.tradeId,
      t.f.tradeId,
      t.c.tradeId,
      t.b.tradeId,
    ]);
    expect(out).toMatchObject({
      instrument: null,
      side: null,
      minUsd: 0,
      window: { from: NOW - 7 * 86_400, to: NOW },
      lowerBound: true,
      next: null,
    });
    expect(out.rows[3]).toEqual({
      tradeId: t.b.tradeId,
      instrument: "btc-usd",
      display: "BTC",
      ts: H - 3 * 3600 + 10,
      tsMs: (H - 3 * 3600 + 10) * 1000 + 250,
      liquidated: "long",
      takerSide: "sell",
      price: 100,
      quantity: 400,
      notional: 40_000,
      mark: 101,
      method: "backstop",
    });
    expect(out.rows[1]).toMatchObject({
      instrument: "eth-usd",
      display: "ETH-USD",
      liquidated: "short",
      takerSide: "buy",
    });
    // 10 天的窗口才有 9 天前那一笔。
    const wide = readDataLiquidations(db, NOW, { ...liqOpts, days: 10 });
    expect(ids(wide.rows).at(-1)).toBe(t.g.tradeId);
  });

  it("filters by instrument, liquidated side and size", () => {
    const { db, t } = seed();
    const btc = findPerpsInstrument(db, "btc-usd");
    expect(
      ids(readDataLiquidations(db, NOW, { ...liqOpts, instrument: btc }).rows),
    ).toEqual([t.e.tradeId, t.c.tradeId, t.b.tradeId]);
    expect(
      ids(readDataLiquidations(db, NOW, { ...liqOpts, side: "long" }).rows),
    ).toEqual([t.c.tradeId, t.b.tradeId]);
    expect(
      ids(readDataLiquidations(db, NOW, { ...liqOpts, side: "short" }).rows),
    ).toEqual([t.e.tradeId, t.f.tradeId]);
    const big = readDataLiquidations(db, NOW, { ...liqOpts, minUsd: 30_000 });
    expect(ids(big.rows)).toEqual([t.f.tradeId, t.b.tradeId]);
    expect(big.minUsd).toBe(30_000);
  });

  it("pages back with next → before until a short page", () => {
    const { db, t } = seed();
    const p1 = readDataLiquidations(db, NOW, { ...liqOpts, limit: 3 });
    expect(ids(p1.rows)).toEqual([t.e.tradeId, t.f.tradeId, t.c.tradeId]);
    expect(p1.next).toBe(`${t.c.tsMs}:${t.c.tradeId}`);
    const p2 = readDataLiquidations(db, NOW, {
      ...liqOpts,
      limit: 3,
      before: { tsMs: t.c.tsMs, tradeId: t.c.tradeId },
    });
    expect(ids(p2.rows)).toEqual([t.b.tradeId]);
    expect(p2.next).toBeNull();
  });

  it("breaks a same-millisecond tie by trade id", () => {
    const db = openDb(":memory:");
    addInstrument(db, 1, "BTC-USD");
    const ms = (H - 600) * 1000;
    const x = { ...tr(1, H - 600, 10_000, { liq: "long" }), tsMs: ms };
    const y = { ...tr(1, H - 600, 20_000, { liq: "long" }), tsMs: ms };
    db.transaction(() => writeTrades(db, [x, y], NOW))();
    const p1 = readDataLiquidations(db, NOW, { ...liqOpts, limit: 1 });
    expect(ids(p1.rows)).toEqual([y.tradeId]);
    const p2 = readDataLiquidations(db, NOW, {
      ...liqOpts,
      limit: 1,
      before: { tsMs: ms, tradeId: y.tradeId },
    });
    expect(ids(p2.rows)).toEqual([x.tradeId]);
  });
});

describe("siteReadThrough", () => {
  it("takes the earliest read time of live instruments that are not lagging", () => {
    const { db } = seed();
    expect(siteReadThrough(db, NOW)).toBe(NOW - 120);
    // ETH 落后了（> 15 分钟没读成）：按没落后的 BTC。
    setReadAt(db, { 1: NOW - 60, 2: NOW - 2000 });
    expect(siteReadThrough(db, NOW)).toBe(NOW - 60);
    // 都落后了：读到过的里最早的那个。
    setReadAt(db, { 1: NOW - 3000, 2: NOW - 2000 });
    expect(siteReadThrough(db, NOW)).toBe(NOW - 3000);
    // 下架的、还没开盘的不算。
    setReadAt(db, { 1: NOW - 60, 2: NOW - 120, 3: NOW - 5000, 4: NOW - 9000 });
    expect(siteReadThrough(db, NOW)).toBe(NOW - 120);
    setReadAt(db, {});
    expect(siteReadThrough(db, NOW)).toBeNull();
  });
});

describe("readDataLiqHistory", () => {
  it("instrument hours: read from the first fill up to the last read, missing rows are 0", () => {
    const { db } = seed();
    const btc = findPerpsInstrument(db, "btc-usd");
    const out = readDataLiqHistory(db, NOW, {
      instrument: btc,
      interval: "1h",
      days: 1,
    });
    expect(out).toMatchObject({
      readThrough: NOW - 60,
      recordedSince: D - 86_400 + 3600,
      window: { from: H - 86_400, to: H },
      lowerBound: true,
    });
    expect(out.points).toHaveLength(24);
    expect(out.points.every((p) => p.hours === 1)).toBe(true);
    const at = (ts: number) => out.points.find((p) => p.ts === ts)!;
    expect(at(H - 5 * 3600)).toEqual({
      ts: H - 5 * 3600,
      hours: 1,
      buyUsd: 1_000,
      sellUsd: 0,
      trades: 1,
      liqLongUsd: 0,
      liqShortUsd: 0,
      liqCount: 0,
    });
    expect(at(H - 4 * 3600)).toMatchObject({ buyUsd: 0, trades: 0 });
    expect(at(H - 3 * 3600)).toMatchObject({
      sellUsd: 65_000,
      trades: 2,
      liqLongUsd: 65_000,
      liqCount: 2,
    });
    expect(at(H - 3600)).toMatchObject({ sellUsd: 2_000, trades: 1 });
    // 这一小时（还没过完）不在里面。
    expect(out.points.at(-1)!.ts).toBe(H - 3600);
    // 往回 3 天：第一次有成交那个小时以前没有点。
    const three = readDataLiqHistory(db, NOW, {
      instrument: btc,
      interval: "1h",
      days: 3,
    });
    expect(three.points[0].ts).toBe(D - 86_400 + 3600);
    expect(three.points).toHaveLength(40);
  });

  it("site hours: an hour counts as read only when some instrument has a row", () => {
    const { db } = seed();
    const out = readDataLiqHistory(db, NOW, {
      instrument: null,
      interval: "1h",
      days: 1,
    });
    expect(out.instrument).toBeNull();
    expect(out.readThrough).toBe(NOW - 120);
    expect(out.recordedSince).toBe(hourOf(NOW - 9 * 86_400));
    expect(out.points).toHaveLength(24);
    const at = (ts: number) => out.points.find((p) => p.ts === ts)!;
    expect(at(H - 4 * 3600)).toEqual({
      ts: H - 4 * 3600,
      hours: 0,
      buyUsd: null,
      sellUsd: null,
      trades: null,
      liqLongUsd: null,
      liqShortUsd: null,
      liqCount: null,
    });
    expect(at(H - 2 * 3600)).toMatchObject({
      hours: 1,
      buyUsd: 90_000,
      liqShortUsd: 90_000,
      liqCount: 1,
    });
    expect(out.points.filter((p) => p.hours === 1)).toHaveLength(4);
  });

  it("days end at the last finished UTC day", () => {
    const { db } = seed();
    const btc = findPerpsInstrument(db, "btc-usd");
    const inst = readDataLiqHistory(db, NOW, {
      instrument: btc,
      interval: "1d",
      days: 7,
    });
    expect(inst.window).toEqual({ from: D - 7 * 86_400, to: D });
    // 第一笔在昨天 01:00：只有昨天一根，读到了 23 个小时。
    expect(inst.points).toEqual([
      {
        ts: D - 86_400,
        hours: 23,
        buyUsd: 500,
        sellUsd: 0,
        trades: 1,
        liqLongUsd: 0,
        liqShortUsd: 0,
        liqCount: 0,
      },
    ]);
    const site = readDataLiqHistory(db, NOW, {
      instrument: null,
      interval: "1d",
      days: 7,
    });
    expect(site.points).toHaveLength(7);
    expect(site.points.at(-1)).toMatchObject({ hours: 1, buyUsd: 500 });
    expect(site.points.slice(0, 6).every((p) => p.buyUsd == null)).toBe(true);
  });

  it("nothing read yet: no window, no points", () => {
    const db = openDb(":memory:");
    addInstrument(db, 1, "BTC-USD");
    expect(
      readDataLiqHistory(db, NOW, {
        instrument: null,
        interval: "1d",
        days: 7,
      }),
    ).toEqual({
      instrument: null,
      window: null,
      readThrough: null,
      recordedSince: null,
      lowerBound: true,
      points: [],
    });
    const { db: seeded } = seed();
    const sol = findPerpsInstrument(seeded, "sol-usd");
    expect(
      readDataLiqHistory(seeded, NOW, {
        instrument: sol,
        interval: "1h",
        days: 1,
      }),
    ).toMatchObject({ window: null, recordedSince: null, points: [] });
  });
});
