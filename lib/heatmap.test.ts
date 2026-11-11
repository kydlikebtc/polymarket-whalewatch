import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { FLOW_BUCKET } from "./flowBuckets";
import { heatPageOf, newHeatMemo, readHeatSource } from "./heatmap";
import {
  HEATGRID_DAYS,
  HEATGRID_HOURS,
  HEATGRID_REST,
  HEATGRID_ROWS,
  pickTiles,
  type HeatGrid,
  type HeatTile,
} from "./heatmapRules";
import { MARKET_DAILY_LAST_DAY_KEY } from "./marketDaily";
import {
  DAY_SEC,
  FIRST_HOUR_KEY,
  HOUR_SEC,
  ROLLED_HOUR_KEY,
} from "./seriesRollup";

// 2026-11-10 12:20:00 UTC。最近一轮写完的快照是 12:15 那一格。
const NOW = Date.UTC(2026, 10, 10, 12, 20, 0) / 1000;
const H12 = NOW - 20 * 60;
const H11 = H12 - HOUR_SEC;
const H10 = H11 - HOUR_SEC;
const H9 = H10 - HOUR_SEC;
const SLOT = H12 + 900;
const SEEN = SLOT + 20;
/** 今天、昨天(按天那一档的最后一列)、前天、大前天的 UTC 零点。 */
const D10 = Date.UTC(2026, 10, 10) / 1000;
const D9 = D10 - DAY_SEC;
const D8 = D9 - DAY_SEC;
const D7 = D8 - DAY_SEC;

/** 按小时那一档:最后一列是 11 点那一小时。 */
const LAST_H = HEATGRID_HOURS - 1;
/** 按天那一档:最后一列是昨天。 */
const LAST_D = HEATGRID_DAYS - 1;

const cid = (n: number): string => "0x" + n.toString(16).padStart(64, "0");

function config(db: DB, key: string, value: string): void {
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    key,
    value,
  );
}

/** 字典里的一个市场(短周期盘不进字典)。 */
function dict(db: DB, n: number, event: string, endTs: number | null = NOW + 30 * DAY_SEC): void {
  db.prepare(
    `INSERT INTO series_market (id, condition_id, slug, title, event_slug, end_ts, first_seen, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(n, cid(n), `m-${n}`, `Market ${n}?`, event, endTs, NOW - 60 * DAY_SEC, NOW);
}

function eventCategory(
  db: DB,
  slug: string,
  category: string | null,
  subcategory: string | null = null,
): void {
  db.prepare(
    "INSERT OR REPLACE INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, ?, ?)",
  ).run(slug, category, subcategory, NOW - DAY_SEC);
}

interface Latest {
  category?: string | null;
  subcategory?: string | null;
  vol24?: number | null;
  oi?: number | null;
  negRisk?: boolean;
  shortWindow?: boolean;
}

/** market_latest 里最新一轮的一行。 */
function latest(db: DB, n: number, over: Latest = {}): void {
  const pick = <T>(v: T | undefined, d: T): T => (v === undefined ? d : v);
  db.prepare(
    `INSERT INTO market_latest
       (condition_id, market_id, rank, seen_at, slug, title, event_slug, category, subcategory,
        outcome0, outcome1, price, spread, ch1h, ch24h, ch7d, vol24, liq, oi, oi_at,
        end_ts, neg_risk, short_window)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Yes', 'No', 0.5, 0.01, 0.01, 0.03, 0.05, ?, 10000, ?, ?, ?, ?, ?)`,
  ).run(
    cid(n),
    over.shortWindow ? null : n,
    n,
    SEEN,
    `m-${n}`,
    `Market ${n}?`,
    `e${n}`,
    pick(over.category, "Politics"),
    pick(over.subcategory, null),
    pick(over.vol24, 100_000),
    pick(over.oi, null),
    SEEN,
    NOW + 30 * DAY_SEC,
    over.negRisk ? 1 : 0,
    over.shortWindow ? 1 : 0,
  );
}

function sweep(db: DB, ts: number, complete = true): void {
  db.prepare(
    `INSERT OR REPLACE INTO series_sweep (ts, started_at, ms, pages, listed, stored, complete, error)
     VALUES (?, ?, 4000, 10, 1000, 990, ?, NULL)`,
  ).run(ts, ts + 2, complete ? 1 : 0);
}

/** 一轮快照里一个市场的累计成交(美元)。 */
function point(db: DB, ts: number, n: number, vol: number | null): void {
  db.prepare(
    "INSERT OR REPLACE INTO series_market_5m (ts, market_id, price, spread, liq, vol) VALUES (?, ?, 5000, 100, 10000, ?)",
  ).run(ts, n, vol);
}

/** 一个市场一天的日线:那一天收盘时的累计成交。 */
function bar(db: DB, n: number, day: number, vol: number | null): void {
  db.prepare(
    `INSERT OR REPLACE INTO series_market_1d (market_id, ts, o, h, l, c, vol, liq, spread, oi, n)
     VALUES (?, ?, 5000, 5000, 5000, 5000, ?, 10000, 100, NULL, 288)`,
  ).run(n, day, vol);
}

function flowHour(db: DB, ts: number, through: number, updatedAt: number): void {
  db.prepare(
    "INSERT OR REPLACE INTO series_flow_hour (ts, through, fills, usd, updated_at) VALUES (?, ?, 0, 0, ?)",
  ).run(ts, through, updatedAt);
}

/** 一小时里一个市场一档的成交:买第一个结果 buy、卖第二个结果 sell。 */
function flow(
  db: DB,
  ts: number,
  marketId: number,
  bucket: number,
  buy: number,
  sell = 0,
): void {
  db.prepare(
    `INSERT OR REPLACE INTO series_flow_1h (ts, market_id, bucket, buy0, sell0, buy1, sell1, n)
     VALUES (?, ?, ?, ?, 0, 0, ?, 1)`,
  ).run(ts, marketId, bucket, buy, sell);
}

/** 每日聚合里一个市场一天的一行。 */
function daily(
  db: DB,
  day: number,
  n: number,
  over: {
    slug?: string;
    event?: string;
    volume: number;
    small?: number;
    whale?: number;
    coveredFrom?: number;
    truncated?: boolean;
  },
): void {
  db.prepare(
    `INSERT OR REPLACE INTO market_daily
       (day, condition_id, title, slug, event_slug, trades, volume_usd, wallet_count,
        small_usd, whale_usd, covered_from_sec, truncated)
     VALUES (?, ?, ?, ?, ?, 10, ?, 5, ?, ?, ?, ?)`,
  ).run(
    new Date(day * 1000).toISOString().slice(0, 10),
    cid(n),
    `Market ${n}?`,
    over.slug ?? `m-${n}`,
    over.event ?? `e${n}`,
    over.volume,
    over.small ?? 0,
    over.whale ?? 0,
    over.coveredFrom ?? day,
    over.truncated ? 1 : 0,
  );
}

const rowOf = (g: HeatGrid, key: string) => {
  const row = g.rows.find((r) => r.key === key);
  if (!row) throw new Error(`no row ${key}: ${g.rows.map((r) => r.key).join(",")}`);
  return row;
};

describe("readHeatSource:新库", () => {
  it("没有快照、没有记录:块是空的,两档格子的列都在、都没有读数", () => {
    const src = readHeatSource(openDb(":memory:"), NOW);
    expect(src.asOf).toBeNull();
    expect(src.tiles).toEqual([]);
    const page = heatPageOf(src, null);
    expect(page.known).toBe(true);
    expect(page.hours.cols).toHaveLength(HEATGRID_HOURS);
    expect(page.hours.cols[LAST_H]).toBe(H11);
    expect(page.hours.cols[0]).toBe(H11 - (HEATGRID_HOURS - 1) * HOUR_SEC);
    expect(page.hours.volOk.every((ok) => !ok)).toBe(true);
    expect(page.hours.bigCover.every((c) => c === "none")).toBe(true);
    expect(page.days.cols).toHaveLength(HEATGRID_DAYS);
    expect(page.days.cols[LAST_D]).toBe(D9);
    expect(page.days.volOk.every((ok) => !ok)).toBe(true);
    expect(page.hours.rows).toEqual([]);
    expect(page.days.rows).toEqual([]);
    expect([page.hours.volSince, page.hours.bigSince]).toEqual([null, null]);
    expect([page.days.volSince, page.days.bigSince]).toEqual([null, null]);
    // 选了一个哪里都没有的品类:known = false,页面会说。
    expect(heatPageOf(src, "Weather").known).toBe(false);
  });
});

describe("readHeatSource:热力图的块", () => {
  it("只画默认会显示的市场;负风险盘没有未平仓量;没有品类的是 other", () => {
    const db = openDb(":memory:");
    sweep(db, SLOT);
    latest(db, 1, { subcategory: "Elections", vol24: 300_000, oi: 500_000 });
    latest(db, 2, { category: "Sports", subcategory: "NBA", vol24: 120_000, oi: 200_000, negRisk: true });
    latest(db, 3, { category: "Crypto", vol24: 900_000, shortWindow: true });
    latest(db, 4, { vol24: 500 });
    latest(db, 5, { category: null, vol24: 50_000 });
    const src = readHeatSource(db, NOW);
    expect(src.asOf).toBe(SEEN);
    expect(src.tiles.map((x) => x.conditionId)).toEqual([cid(1), cid(2), cid(5)]);
    expect(src.tiles[0]).toMatchObject({
      cat: "Politics",
      subcategory: "Elections",
      vol24: 300_000,
      oi: 500_000,
      negRisk: false,
      ch: [0.01, null, 0.03, 0.05],
    });
    expect(src.tiles[1]).toMatchObject({
      cat: "Sports",
      oi: null,
      negRisk: true,
      oiCh: [null, null, null],
    });
    expect(src.tiles[2]).toMatchObject({ cat: "other", subcategory: null });
    expect(src.cats.map((c) => c.key)).toEqual(["Politics", "Sports", "other"]);

    const sports = heatPageOf(src, "Sports");
    expect(sports.tiles.map((x) => x.conditionId)).toEqual([cid(2)]);
    expect(sports.tileTotal).toBe(1);
    expect(sports.known).toBe(true);
    // 品类下拉、快照的时刻不跟着品类变。
    expect(sports.cats).toEqual(src.cats);
    expect(heatPageOf(src, "other").tiles.map((x) => x.conditionId)).toEqual([cid(5)]);
    expect(heatPageOf(src, "Weather")).toMatchObject({ known: false, tiles: [], tileTotal: 0 });
  });
});

describe("pickTiles", () => {
  const t = (n: number, vol24: number | null, oi: number | null, cat = "Politics"): HeatTile => ({
    conditionId: `0x${n}`,
    title: `M${n}`,
    cat,
    subcategory: null,
    vol24,
    oi,
    negRisk: false,
    price: 0.5,
    ch: [null, null, null, null],
    oiCh: [null, null, null],
  });

  it("按 24h 成交的前 n 个加上按未平仓量的前 n 个,保持原来的先后;total 是品类里一共几个", () => {
    const tiles = [
      t(1, 900, null),
      t(2, 800, 10),
      t(3, 700, 5_000),
      t(4, 100, 9_000),
      t(5, 50, null, "Sports"),
      t(6, null, null),
    ];
    const all = pickTiles(tiles, null, 2);
    expect(all.tiles.map((x) => x.conditionId)).toEqual(["0x1", "0x2", "0x3", "0x4"]);
    expect(all.total).toBe(6);
    const politics = pickTiles(tiles, "Politics", 1);
    expect(politics.tiles.map((x) => x.conditionId)).toEqual(["0x1", "0x4"]);
    expect(politics.total).toBe(5);
  });
});

describe("readHeatSource:按小时", () => {
  function seeded(): DB {
    const db = openDb(":memory:");
    dict(db, 1, "e1");
    dict(db, 2, "e2");
    dict(db, 3, "e3");
    dict(db, 4, "e1");
    dict(db, 5, "e5");
    eventCategory(db, "e1", "Politics", "Elections");
    eventCategory(db, "e2", "Sports", "NBA");
    // e3 还没查过品类;e5 查过,上游没给品类。
    eventCategory(db, "e5", null);
    // 9 点那一档:9:20 才有一轮,离整点超过 15 分钟,不算。10 点那一轮没读完,用 10:05。
    sweep(db, H9 + 1_200);
    sweep(db, H10, false);
    sweep(db, H10 + 300);
    sweep(db, H11);
    sweep(db, H12);
    sweep(db, SLOT);
    point(db, H9 + 1_200, 1, 800);
    point(db, H10 + 300, 1, 900);
    point(db, H11, 1, 1_000);
    point(db, H11, 2, 500);
    point(db, H11, 3, 100);
    point(db, H11, 5, 0);
    point(db, H12, 1, 1_600);
    point(db, H12, 2, 800);
    point(db, H12, 3, 900);
    point(db, H12, 4, 70);
    point(db, H12, 5, 50);
    // 资金流:11 点那一小时读全了、定稿了;10 点那一小时只读到 10:40。
    flowHour(db, H10, H10 + 2_400, H10 + 2_400);
    flowHour(db, H11, H12, H12 + 700);
    flow(db, H11, 1, FLOW_BUCKET.small, 2_000, 1_000);
    flow(db, H11, 1, FLOW_BUCKET.large, 60_000);
    flow(db, H11, 2, FLOW_BUCKET.mid, 12_000);
    // 不算的:聪明钱那一档、不在字典里的(0)、短周期盘(-1)、还没查过品类的。
    flow(db, H11, 1, FLOW_BUCKET.smart, 9_999);
    flow(db, H11, 0, FLOW_BUCKET.small, 5_000);
    flow(db, H11, -1, FLOW_BUCKET.small, 7_000);
    flow(db, H11, 3, FLOW_BUCKET.small, 4_000);
    flow(db, H10, 1, FLOW_BUCKET.small, 2_500);
    return db;
  }

  it("成交:整点那一轮和下一个整点那一轮相减,两轮都在的市场才算;查不到品类的不算", () => {
    const page = heatPageOf(readHeatSource(seeded(), NOW), null);
    const h = page.hours;
    expect(h.volOk.slice(LAST_H - 3)).toEqual([false, false, true, true]);
    expect(h.rows.map((r) => r.key)).toEqual(["Politics", "Sports", "other"]);
    const politics = rowOf(h, "Politics");
    // 11 点:1 600 − 1 000;市场 4 只在 12 点那一轮,不算。10 点:10:05 那一轮到 11 点。
    expect(politics.vol.slice(LAST_H - 2)).toEqual([null, 100, 600]);
    expect(politics.vol[0]).toBeNull();
    expect(rowOf(h, "Sports").vol.slice(LAST_H - 1)).toEqual([0, 300]);
    expect(rowOf(h, "other").vol[LAST_H]).toBe(50);
    // 最早一轮在 9:20:从 10 点那一小时开始有记录。
    expect(h.volSince).toBe(H10);
  });

  it("大单:1–3 档的买卖合计,三档下限各一份;没读全的是 partial,没有这一小时是 none", () => {
    const h = heatPageOf(readHeatSource(seeded(), NOW), null).hours;
    expect(h.bigCover.slice(LAST_H - 2)).toEqual(["none", "partial", "full"]);
    expect(h.bigFrom.every((x) => x == null)).toBe(true);
    const politics = rowOf(h, "Politics");
    expect(politics.big.map((b) => b[LAST_H])).toEqual([63_000, 60_000, 60_000]);
    expect(politics.big.map((b) => b[LAST_H - 1])).toEqual([2_500, 0, 0]);
    expect(politics.big[0][LAST_H - 2]).toBeNull();
    expect(rowOf(h, "Sports").big.map((b) => b[LAST_H])).toEqual([12_000, 12_000, 0]);
    // other 那一行只有成交,没有大单:读到了的那几列是 0。
    expect(rowOf(h, "other").big[0].slice(LAST_H - 2)).toEqual([null, 0, 0]);
    expect(h.bigSince).toBe(H10);
  });

  it("选了品类:一行一个二级品类,别的品类不在里面", () => {
    const db = seeded();
    dict(db, 6, "e6");
    eventCategory(db, "e6", "Politics", null);
    point(db, H11, 6, 10);
    point(db, H12, 6, 40);
    const h = heatPageOf(readHeatSource(db, NOW), "Politics").hours;
    expect(h.rows.map((r) => r.key)).toEqual(["Elections", ""]);
    expect(rowOf(h, "Elections").vol[LAST_H]).toBe(600);
    expect(rowOf(h, "").vol[LAST_H]).toBe(30);
    expect(heatPageOf(readHeatSource(db, NOW), "Crypto").hours.rows).toEqual([]);
  });

  it("记住算过的:事件后来查到品类,之前那几个小时也算进去;没定稿的小时每次重读", () => {
    const db = seeded();
    const memo = newHeatMemo();
    const first = heatPageOf(readHeatSource(db, NOW, memo), null).hours;
    expect(rowOf(first, "Politics").vol[LAST_H]).toBe(600);
    expect(memo.hourVol.size).toBe(2);
    expect([...memo.hourBig.keys()]).toEqual([H11]);

    eventCategory(db, "e3", "Politics", "Elections");
    // 定稿了的 11 点不再读库:改了也不变。10 点那一小时还没定稿,改了就跟着变。
    flow(db, H11, 2, FLOW_BUCKET.mid, 1);
    flow(db, H10, 1, FLOW_BUCKET.small, 4_000);
    const again = heatPageOf(readHeatSource(db, NOW, memo), null).hours;
    const politics = rowOf(again, "Politics");
    expect(politics.vol[LAST_H]).toBe(600 + 800);
    expect(politics.big[0][LAST_H]).toBe(63_000 + 4_000);
    expect(politics.big[0][LAST_H - 1]).toBe(4_000);
    expect(rowOf(again, "Sports").big[0][LAST_H]).toBe(12_000);
  });

  it("品类太多:前 11 行留着,别的并成「其余」,一列里都没有读数的还是 null", () => {
    const db = openDb(":memory:");
    sweep(db, H11);
    sweep(db, H12);
    const n = HEATGRID_ROWS + 3;
    for (let k = 1; k <= n; k++) {
      dict(db, k, `e${k}`);
      eventCategory(db, `e${k}`, `Cat ${String(k).padStart(2, "0")}`);
      point(db, H11, k, 0);
      point(db, H12, k, k * 100);
    }
    const h = heatPageOf(readHeatSource(db, NOW), null).hours;
    expect(h.rows).toHaveLength(HEATGRID_ROWS);
    expect(h.rows[0].key).toBe(`Cat ${n}`);
    const rest = h.rows[HEATGRID_ROWS - 1];
    expect(rest.key).toBe(HEATGRID_REST);
    expect(rest.rest).toBe(n - (HEATGRID_ROWS - 1));
    // 并进去的是最小的那四个:100 + 200 + 300 + 400。
    expect(rest.vol[LAST_H]).toBe(1_000);
    expect(rest.vol[LAST_H - 1]).toBeNull();
    expect(rest.big[0][LAST_H]).toBeNull();
  });
});

describe("readHeatSource:按天", () => {
  function seeded(): DB {
    const db = openDb(":memory:");
    dict(db, 1, "e1");
    dict(db, 2, "e2");
    dict(db, 3, "e3");
    // 早就截止了的市场:日线里有它,也不看(截止在这一段开头往前 30 天以前)。
    dict(db, 7, "e1", D9 - 100 * DAY_SEC);
    eventCategory(db, "e1", "Politics", "Elections");
    eventCategory(db, "e2", "Sports", "NBA");
    // 短周期盘的事件也有品类:每日聚合里按 slug 认出来,不算。
    eventCategory(db, "btc-updown-5m-1762700000", "Crypto");
    // 日线卷到了今天 11 点那一小时:昨天是全天的。本站从大前天开始记。
    config(db, ROLLED_HOUR_KEY, String(H11));
    config(db, FIRST_HOUR_KEY, String(D7 + 5 * HOUR_SEC));
    bar(db, 1, D7, 10_000);
    bar(db, 1, D8, 15_000);
    bar(db, 1, D9, 18_000);
    bar(db, 2, D8, 2_000);
    bar(db, 2, D9, 2_500);
    bar(db, 3, D8, 100);
    bar(db, 3, D9, 1_100);
    bar(db, 7, D8, 0);
    bar(db, 7, D9, 99_999);
    // 每日聚合:前天读全了,昨天的窗口没盖住零点(从 3 点开始)。
    daily(db, D8, 1, { volume: 50_000, small: 8_000, whale: 20_000 });
    daily(db, D8, 2, { volume: 3_000, small: 3_000 });
    daily(db, D8, 8, {
      slug: "btc-updown-5m-1762700000",
      event: "btc-updown-5m-1762700000",
      volume: 99_999,
    });
    // 没进过快照的小市场也在每日聚合里;它的事件本站没查过品类,不算。
    daily(db, D8, 9, { volume: 7_777 });
    daily(db, D9, 1, {
      volume: 10_000,
      small: 10_000,
      coveredFrom: D9 + 3 * HOUR_SEC,
      truncated: true,
    });
    config(db, MARKET_DAILY_LAST_DAY_KEY, "2026-11-09");
    return db;
  }

  it("成交:日线的累计成交和前一天相减;没查过品类的和早就截止的不算", () => {
    const d = heatPageOf(readHeatSource(seeded(), NOW), null).days;
    expect(d.volOk.slice(LAST_D - 2)).toEqual([false, true, true]);
    expect(rowOf(d, "Politics").vol.slice(LAST_D - 2)).toEqual([null, 5_000, 3_000]);
    expect(rowOf(d, "Sports").vol.slice(LAST_D - 1)).toEqual([0, 500]);
    // 本站从大前天开始记:日线从前天开始有全天的。
    expect(d.volSince).toBe(D8);
  });

  it("日线还没卷完昨天最后一个小时:昨天那一列没有读数", () => {
    const db = seeded();
    config(db, ROLLED_HOUR_KEY, String(D9 + 11 * HOUR_SEC));
    const d = heatPageOf(readHeatSource(db, NOW), null).days;
    expect(d.volOk.slice(LAST_D - 1)).toEqual([true, false]);
    expect(rowOf(d, "Politics").vol.slice(LAST_D - 1)).toEqual([5_000, null]);
  });

  it("大单:每日聚合的三档,短周期盘、没查过品类的不算;窗口没盖住零点的是下限", () => {
    const d = heatPageOf(readHeatSource(seeded(), NOW), null).days;
    expect(d.bigCover.slice(LAST_D - 2)).toEqual(["none", "full", "partial"]);
    expect(d.bigFrom.slice(LAST_D - 1)).toEqual([null, D9 + 3 * HOUR_SEC]);
    const politics = rowOf(d, "Politics");
    expect(politics.big.map((b) => b[LAST_D - 1])).toEqual([50_000, 42_000, 20_000]);
    expect(politics.big.map((b) => b[LAST_D])).toEqual([10_000, 0, 0]);
    expect(rowOf(d, "Sports").big.map((b) => b[LAST_D - 1])).toEqual([3_000, 0, 0]);
    // 认出来的短周期盘不算,它的品类就没有行。
    expect(d.rows.map((r) => r.key)).not.toContain("Crypto");
    expect(d.bigSince).toBe(D8);
  });

  it("一天算一次:每日聚合做完新的一天(或日线卷过零点)才整段重算", () => {
    const db = seeded();
    const memo = newHeatMemo();
    const first = heatPageOf(readHeatSource(db, NOW, memo), null).days;
    expect(rowOf(first, "Sports").big[0][LAST_D]).toBe(0);
    daily(db, D9, 2, { volume: 4_000 });
    eventCategory(db, "e3", "Politics", "Elections");
    const same = heatPageOf(readHeatSource(db, NOW, memo), null).days;
    expect(rowOf(same, "Sports").big[0][LAST_D]).toBe(0);
    expect(rowOf(same, "Politics").vol[LAST_D]).toBe(3_000);
    config(db, MARKET_DAILY_LAST_DAY_KEY, "2026-11-10");
    const next = heatPageOf(readHeatSource(db, NOW, memo), null).days;
    expect(rowOf(next, "Sports").big[0][LAST_D]).toBe(4_000);
    expect(rowOf(next, "Politics").vol[LAST_D]).toBe(3_000 + 1_000);
  });
});
