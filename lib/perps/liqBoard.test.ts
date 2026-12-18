import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../db";
import {
  parsePerpsLiqFilter,
  PERPS_BIG_MAX_PAGE,
  PERPS_BIG_PAGE,
  PERPS_LIQ_INSTRUMENT_LATEST,
  PERPS_LIQ_LAG_SEC,
  perpsLiqKey,
  readInstrumentLiq,
  readPerpsLiquidations,
  type PerpsLiqFilter,
} from "./liqBoard";
import { hourOf } from "./store";
import {
  PERPS_TRADES_CURSOR_KEY,
  PERPS_TRADES_RUN_KEY,
  writeTrades,
  type PerpsTrade,
  type PerpsTradeSide,
} from "./trades";

// 永续爆仓页的读数（Z6）：合计和明细表对得上、没读到和 0 分开、采集慢了的品种、大额成交的筛选和翻页。

const H = hourOf(1_797_700_000);
/** 一小时过了一半。 */
const NOW = H + 1800;

const F: PerpsLiqFilter = {
  instrument: null,
  side: null,
  minUsd: 50_000,
  hours: 24,
  page: 0,
};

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

function setRun(db: DB, lastOkAt: number): void {
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    PERPS_TRADES_RUN_KEY,
    JSON.stringify({ at: lastOkAt, lastOkAt }),
  );
}

let nextId = 1;
/** 一笔成交；liq 给了就是上游标的爆仓（被强平的一方由成交价对标记价定）。 */
function tr(
  instrumentId: number,
  tsSec: number,
  notional: number,
  o: { side?: PerpsTradeSide; liq?: PerpsTradeSide } = {},
): PerpsTrade {
  const price = 100;
  return {
    tradeId: nextId++,
    instrumentId,
    side:
      o.side ??
      (o.liq === "long" ? "short" : o.liq === "short" ? "long" : "long"),
    price,
    quantity: notional / price,
    notional,
    tsMs: tsSec * 1000,
    settlement: false,
    liq: o.liq
      ? { mark: o.liq === "long" ? 101 : 99, method: "backstop" }
      : null,
  };
}

function write(db: DB, trades: PerpsTrade[]): void {
  db.transaction(() => writeTrades(db, trades))();
}

/** BTC（1）、ETH（2）有成交；SOL（3）下架，FUT（4）还没开盘。 */
function seed(): DB {
  const db = openDb(":memory:");
  addInstrument(db, 1, "BTC-USD", { display: "BTC" });
  addInstrument(db, 2, "ETH-USD", { display: "ETH" });
  addInstrument(db, 3, "SOL-USD", { settled: 1 });
  addInstrument(db, 4, "FUT-USD", { opensAt: NOW + 86_400 });
  write(db, [
    // 8 天前：不进近 7 天。
    tr(1, NOW - 8 * 86_400, 70_000, { liq: "long" }),
    // 2 天前：进近 7 天，不进近 24 小时。
    tr(1, NOW - 2 * 86_400, 30_000, { liq: "short" }),
    tr(2, NOW - 2 * 86_400 + 60, 10_000),
    // 近 24 小时。
    tr(1, NOW - 20 * 3600, 40_000, { liq: "long" }),
    tr(1, NOW - 20 * 3600 + 5, 25_000, { liq: "long" }),
    tr(1, NOW - 3 * 3600, 15_000, { liq: "short" }),
    tr(2, NOW - 5 * 3600, 90_000, { liq: "short" }),
    tr(2, NOW - 60, 5_000, { liq: "long" }),
    // 普通成交，有一笔大额。
    tr(1, NOW - 3600, 1_000),
    tr(2, NOW - 2 * 3600, 260_000, { side: "short" }),
  ]);
  return db;
}

describe("parsePerpsLiqFilter", () => {
  it("reads the big-trades filter and falls back on anything it does not know", () => {
    expect(parsePerpsLiqFilter(new URLSearchParams(""))).toEqual(F);
    expect(
      parsePerpsLiqFilter(
        new URLSearchParams(
          "instrument=BTC-USD&side=short&min=250000&window=168&page=3",
        ),
      ),
    ).toEqual({
      instrument: "btc-usd",
      side: "short",
      minUsd: 250_000,
      hours: 168,
      page: 3,
    });
    expect(
      parsePerpsLiqFilter(
        new URLSearchParams(
          "instrument=../etc&side=up&min=1234&window=48&page=-2",
        ),
      ),
    ).toEqual(F);
    expect(parsePerpsLiqFilter(new URLSearchParams("page=9999")).page).toBe(
      PERPS_BIG_MAX_PAGE,
    );
    expect(parsePerpsLiqFilter(new URLSearchParams("page=1.5")).page).toBe(0);
  });

  it("gives each filter its own cache key", () => {
    const keys = [
      F,
      { ...F, instrument: "btc-usd" },
      { ...F, side: "long" as const },
      { ...F, minUsd: 100_000 },
      { ...F, hours: 168 as const },
      { ...F, page: 1 },
    ].map(perpsLiqKey);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("readPerpsLiquidations", () => {
  it("says there is no record yet instead of zeros on an empty database", () => {
    const db = openDb(":memory:");
    const v = readPerpsLiquidations(db, NOW, F);
    expect(v.since).toBeNull();
    expect(v.hours).toEqual([]);
    expect(v.day).toEqual({
      longUsd: 0,
      shortUsd: 0,
      count: 0,
      largestUsd: null,
    });
    expect(v.ranking).toEqual([]);
    expect(v.latest).toEqual([]);
    expect(v.big).toEqual({ matched: 0, usd: 0, rows: [] });
    expect(v.lagging).toEqual([]);
    expect(v.lastReadAt).toBeNull();
    // 爆仓提醒（Z7）开没开只是页面上的一句话。
    expect(v.pushOpen).toBe(false);
    db.prepare(
      "INSERT INTO config (key, value) VALUES ('perps_liq_alerts', '1')",
    ).run();
    expect(readPerpsLiquidations(db, NOW, F).pushOpen).toBe(true);
  });

  it("adds up the 24-hour and 7-day totals from the liquidation rows, and the ranking to the 24-hour totals", () => {
    const db = seed();
    const v = readPerpsLiquidations(db, NOW, F);
    expect(v.day).toEqual({
      longUsd: 40_000 + 25_000 + 5_000,
      shortUsd: 15_000 + 90_000,
      count: 5,
      largestUsd: 90_000,
    });
    expect(v.week).toEqual({
      longUsd: 70_000,
      shortUsd: 135_000,
      count: 6,
      largestUsd: 90_000,
    });
    expect(v.ranking).toEqual([
      {
        slug: "eth-usd",
        display: "ETH",
        longUsd: 5_000,
        shortUsd: 90_000,
        count: 2,
        largestUsd: 90_000,
        lastTs: NOW - 60,
      },
      {
        slug: "btc-usd",
        display: "BTC",
        longUsd: 65_000,
        shortUsd: 15_000,
        count: 3,
        largestUsd: 40_000,
        lastTs: NOW - 3 * 3600,
      },
    ]);
    const sum = (k: "longUsd" | "shortUsd" | "count") =>
      v.ranking.reduce((a, r) => a + r[k], 0);
    expect(sum("longUsd")).toBe(v.day.longUsd);
    expect(sum("shortUsd")).toBe(v.day.shortUsd);
    expect(sum("count")).toBe(v.day.count);
    // 最新爆仓：新的在前，全部 7 行（列表不按时间窗截）。
    expect(v.latest.map((r) => r.ts)).toEqual([
      NOW - 60,
      NOW - 3 * 3600,
      NOW - 5 * 3600,
      NOW - 20 * 3600 + 5,
      NOW - 20 * 3600,
      NOW - 2 * 86_400,
      NOW - 8 * 86_400,
    ]);
    expect(v.latest[0]).toMatchObject({
      slug: "eth-usd",
      display: "ETH",
      liqSide: "long",
      side: "short",
      mark: 101,
      notional: 5_000,
    });
  });

  it("draws hourly bars from the hour rollup: no rows is unread (null), rows without liquidations are 0", () => {
    const db = seed();
    const v = readPerpsLiquidations(db, NOW, F);
    // since = 第一行成交的那个小时（8 天前），柱只画近 7 天。
    expect(v.since).toBe(hourOf(NOW - 8 * 86_400));
    expect(v.hours).toHaveLength(168);
    expect(v.hours[0].hour).toBe(H - 167 * 3600);
    expect(v.hours.at(-1)).toMatchObject({ hour: H, partial: true });
    const at = (sec: number) => v.hours.find((h) => h.hour === hourOf(sec))!;
    expect(at(NOW - 20 * 3600)).toMatchObject({
      longUsd: 65_000,
      shortUsd: 0,
      count: 2,
      partial: false,
    });
    // 只有普通成交的小时是 0，一行都没有的小时是 null。
    expect(at(NOW - 3600)).toMatchObject({ longUsd: 0, shortUsd: 0, count: 0 });
    expect(at(NOW - 4 * 3600)).toMatchObject({
      longUsd: null,
      shortUsd: null,
      count: null,
    });
    // 每小时加起来等于明细表里同样这几个小时的爆仓。
    const rows = db
      .prepare(
        "SELECT liq_side, notional FROM perps_liquidations WHERE ts >= ?",
      )
      .all(v.hours[0].hour) as { liq_side: string; notional: number }[];
    const barLong = v.hours.reduce((a, h) => a + (h.longUsd ?? 0), 0);
    const barShort = v.hours.reduce((a, h) => a + (h.shortUsd ?? 0), 0);
    expect(barLong).toBe(
      rows
        .filter((r) => r.liq_side === "long")
        .reduce((a, r) => a + r.notional, 0),
    );
    expect(barShort).toBe(
      rows
        .filter((r) => r.liq_side === "short")
        .reduce((a, r) => a + r.notional, 0),
    );
  });

  it("starts the bars at the first hour read when that is less than 7 days ago", () => {
    const db = openDb(":memory:");
    addInstrument(db, 1, "BTC-USD");
    write(db, [tr(1, NOW - 3 * 3600 - 10, 1_000)]);
    const v = readPerpsLiquidations(db, NOW, F);
    expect(v.since).toBe(H - 3 * 3600);
    expect(v.hours.map((h) => [h.hour, h.count])).toEqual([
      [H - 3 * 3600, 0],
      [H - 2 * 3600, null],
      [H - 3600, null],
      [H, null],
    ]);
  });

  it("marks the hours that instruments not yet behind have not read to the end of as partial", () => {
    const db = seed();
    // 一小时刚过 5 分钟：ETH 10 分钟前读的（上一小时里），没落后，所以上一小时也没读全。
    const now = H + 300;
    setRun(db, now);
    setReadAt(db, { 1: now - 60, 2: now - 600 });
    let v = readPerpsLiquidations(db, now, F);
    expect(v.hours.at(-1)!.partial).toBe(true);
    expect(v.hours.at(-2)!.partial).toBe(true);
    expect(v.hours.at(-3)!.partial).toBe(false);
    // ETH 落后了（20 分钟没读到）：它不再拖着全站，单独列在「采集慢了」里。
    setReadAt(db, { 1: now - 60, 2: now - 1200 });
    v = readPerpsLiquidations(db, now, F);
    expect(v.hours.at(-2)!.partial).toBe(false);
    expect(v.lagging.map((r) => r.slug)).toEqual(["eth-usd"]);
  });

  it("lists live instruments read more than 15 minutes ago, once the loop has run that long", () => {
    const db = seed();
    // 循环还没跑过：不判。
    setReadAt(db, { 1: NOW - 60 });
    expect(readPerpsLiquidations(db, NOW, F).lagging).toEqual([]);
    setRun(db, NOW - 60);
    let v = readPerpsLiquidations(db, NOW, F);
    // ETH 从没读成功过；SOL 下架、FUT 没开盘，都不算。
    expect(v.lagging).toEqual([
      { slug: "eth-usd", display: "ETH", readAt: null },
    ]);
    expect(v.lastReadAt).toBe(NOW - 60);
    setReadAt(db, {
      1: NOW - PERPS_LIQ_LAG_SEC - 1,
      2: NOW - PERPS_LIQ_LAG_SEC,
    });
    v = readPerpsLiquidations(db, NOW, F);
    expect(v.lagging.map((r) => [r.slug, r.readAt])).toEqual([
      ["btc-usd", NOW - PERPS_LIQ_LAG_SEC - 1],
    ]);
    // 刚开盘 5 分钟、还没轮到读的品种不算慢；开盘 20 分钟还没读到的算。
    addInstrument(db, 5, "NEW-USD", { opensAt: NOW - 300 });
    addInstrument(db, 6, "OLD-USD", { opensAt: NOW - 1200 });
    expect(
      readPerpsLiquidations(db, NOW, F).lagging.map((r) => r.slug),
    ).toEqual(["btc-usd", "old-usd"]);
    db.prepare(
      "DELETE FROM perps_instruments WHERE instrument_id IN (5, 6)",
    ).run();
    // 下拉框里只有在交易的品种。
    expect(v.instruments).toEqual([
      { slug: "btc-usd", display: "BTC" },
      { slug: "eth-usd", display: "ETH" },
    ]);
  });

  it("filters and pages the big trades table", () => {
    const db = seed();
    write(db, [
      tr(1, NOW - 100, 60_000),
      tr(1, NOW - 200, 300_000, { side: "short" }),
      tr(1, NOW - 300, 120_000, { liq: "long" }),
      tr(2, NOW - 400, 1_200_000),
      tr(1, NOW - 3 * 86_400, 500_000, { side: "short" }),
      tr(1, NOW - 9 * 86_400, 800_000),
    ]);
    let v = readPerpsLiquidations(db, NOW, F);
    // 24 小时 ≥ $50K：上面 4 笔 + seed 里的 ETH $260K、ETH 爆仓 $90K。
    expect(v.big.matched).toBe(6);
    expect(v.big.usd).toBe(
      60_000 + 300_000 + 120_000 + 1_200_000 + 260_000 + 90_000,
    );
    expect(v.big.rows.map((r) => r.notional)).toEqual([
      60_000, 300_000, 120_000, 1_200_000, 260_000, 90_000,
    ]);
    expect(v.big.rows[2]).toMatchObject({
      slug: "btc-usd",
      side: "short",
      liq: true,
    });
    v = readPerpsLiquidations(db, NOW, {
      ...F,
      instrument: "btc-usd",
      side: "short",
      minUsd: 250_000,
      hours: 168,
    });
    expect(v.big.rows.map((r) => r.notional)).toEqual([300_000, 500_000]);
    expect(v.big.matched).toBe(2);
    expect(v.big.usd).toBe(800_000);
    // 认不出的品种：一行都没有，不是全部。
    v = readPerpsLiquidations(db, NOW, { ...F, instrument: "nope-usd" });
    expect(v.big).toEqual({ matched: 0, usd: 0, rows: [] });
    // 筛选只管大额成交，上面的合计不变。
    expect(v.day.count).toBe(6);

    const many = Array.from({ length: 150 }, (_, i) =>
      tr(2, NOW - 1000 - i, 50_000 + i),
    );
    write(db, many);
    const p0 = readPerpsLiquidations(db, NOW, { ...F, instrument: "eth-usd" });
    const p1 = readPerpsLiquidations(db, NOW, {
      ...F,
      instrument: "eth-usd",
      page: 1,
    });
    expect(p0.big.matched).toBe(153);
    expect(p0.big.rows).toHaveLength(PERPS_BIG_PAGE);
    expect(p1.big.rows).toHaveLength(53);
    const ids = new Set([...p0.big.rows, ...p1.big.rows].map((r) => r.tradeId));
    expect(ids.size).toBe(153);
  });
});

describe("readInstrumentLiq", () => {
  it("has no record for an instrument never read", () => {
    const db = seed();
    expect(readInstrumentLiq(db, 4, NOW)).toEqual({
      since: null,
      readAt: null,
      from: H - 24 * 3600,
      hours: [],
      totals: { longUsd: 0, shortUsd: 0, count: 0, largestUsd: null },
      latest: [],
    });
  });

  it("gives hourly bars from the hour 24 hours ago: 0 up to the last read, null after it", () => {
    const db = seed();
    setReadAt(db, { 1: H - 1200 });
    const v = readInstrumentLiq(db, 1, NOW);
    expect(v.since).toBe(hourOf(NOW - 8 * 86_400));
    expect(v.readAt).toBe(H - 1200);
    expect(v.hours).toHaveLength(25);
    expect(v.hours[0].hour).toBe(H - 24 * 3600);
    const at = (h: number) => v.hours.find((x) => x.hour === h)!;
    expect(at(hourOf(NOW - 20 * 3600))).toMatchObject({
      longUsd: 65_000,
      count: 2,
      partial: false,
    });
    expect(at(H - 10 * 3600)).toMatchObject({ count: 0, partial: false });
    // 最近一次读成功落在上一小时里：那一小时只读了一部分，当前这一小时还没读到。
    expect(at(H - 2 * 3600)).toMatchObject({ count: 0, partial: false });
    expect(at(H - 3600)).toMatchObject({ count: 0, partial: true });
    expect(at(H)).toMatchObject({ count: null, partial: true });
    expect(v.totals).toEqual({
      longUsd: 65_000,
      shortUsd: 15_000,
      count: 3,
      largestUsd: 40_000,
    });
    expect(v.latest.map((r) => r.ts)).toEqual([
      NOW - 3 * 3600,
      NOW - 20 * 3600 + 5,
      NOW - 20 * 3600,
    ]);
  });

  it("counts the same window in the bars, the totals and the latest list", () => {
    const db = seed();
    // 24 小时前那一刻之前、但在第一根柱里的一笔：三处都算。
    write(db, [tr(1, H - 24 * 3600 + 60, 7_000, { liq: "long" })]);
    setReadAt(db, { 1: NOW - 30 });
    const v = readInstrumentLiq(db, 1, NOW);
    const bar = (k: "longUsd" | "shortUsd" | "count") =>
      v.hours.reduce((a, h) => a + (h[k] ?? 0), 0);
    expect(bar("longUsd")).toBe(v.totals.longUsd);
    expect(bar("shortUsd")).toBe(v.totals.shortUsd);
    expect(bar("count")).toBe(v.totals.count);
    expect(v.totals.longUsd).toBe(72_000);
    expect(v.latest.at(-1)!.ts).toBe(H - 24 * 3600 + 60);
  });

  it("lists at most the latest 10 liquidations of the last 24 hours", () => {
    const db = seed();
    write(
      db,
      Array.from({ length: 15 }, (_, i) =>
        tr(2, NOW - 600 - i * 60, 1_000 + i, { liq: "short" }),
      ),
    );
    const v = readInstrumentLiq(db, 2, NOW);
    expect(v.latest).toHaveLength(PERPS_LIQ_INSTRUMENT_LATEST);
    expect(v.latest[0].ts).toBe(NOW - 60);
    expect(v.latest.every((r) => r.slug === "eth-usd")).toBe(true);
    expect(v.totals.count).toBe(17);
  });
});
