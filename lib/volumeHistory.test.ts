import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { SMALL_MAX_USD, SMALL_MIN_USD, WHALE_MIN_USD } from "./marketDaily";
import {
  categoryVolume,
  readCategoryVolumes,
  readMarketVolume,
  readSiteVolume,
} from "./volumeHistory";
import {
  VOLUME_HISTORY_MAX_DAYS,
  VOLUME_TIER_MID_USD,
  VOLUME_TIER_MIN_USD,
  VOLUME_TIER_WHALE_USD,
} from "./volumeHistoryRules";

const cid = (n: number): string => "0x" + n.toString(16).padStart(64, "0");
const start = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 1000;

interface Row {
  day: string;
  n: number;
  usd: number;
  small?: number;
  whale?: number;
  fills?: number;
  wallets?: number;
  maxFill?: number | null;
  slug?: string;
  event?: string | null;
  truncated?: boolean;
  covered?: number;
}

function daily(db: DB, r: Row): void {
  db.prepare(
    `INSERT INTO market_daily
       (day, condition_id, title, slug, event_slug, trades, volume_usd, wallet_count,
        small_usd, whale_usd, covered_from_sec, truncated, max_fill_usd)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    r.day,
    cid(r.n),
    `Market ${r.n}?`,
    r.slug ?? `m-${r.n}`,
    r.event === undefined ? `e-${r.n}` : r.event,
    r.fills ?? 10,
    r.usd,
    r.wallets ?? 3,
    r.small ?? 0,
    r.whale ?? 0,
    r.covered ?? start(r.day),
    r.truncated ? 1 : 0,
    r.maxFill === undefined ? null : r.maxFill,
  );
}

function eventCategory(db: DB, event: string, category: string | null): void {
  db.prepare(
    "INSERT OR REPLACE INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, NULL, 0)",
  ).run(event, category);
}

describe("三档的界线和每日聚合是同一组数", () => {
  it("$2k、$10k、$50k", () => {
    expect(VOLUME_TIER_MIN_USD).toBe(SMALL_MIN_USD);
    expect(VOLUME_TIER_MID_USD).toBe(SMALL_MAX_USD);
    expect(VOLUME_TIER_WHALE_USD).toBe(WHALE_MIN_USD);
  });
});

describe("readSiteVolume", () => {
  it("一天都没聚合过:first、last 是 null,没有天", () => {
    expect(readSiteVolume(openDb(":memory:"))).toEqual({
      scope: "site",
      first: null,
      last: null,
      days: [],
    });
  });

  it("按天加起来分三档;中间没聚合的那天是 null(不知道),不是 0", () => {
    const db = openDb(":memory:");
    daily(db, {
      day: "2026-11-01",
      n: 1,
      usd: 100_000,
      small: 20_000,
      whale: 50_000,
      fills: 7,
    });
    daily(db, {
      day: "2026-11-01",
      n: 2,
      usd: 30_000,
      small: 30_000,
      fills: 5,
    });
    // 11-02 引擎停了。
    daily(db, {
      day: "2026-11-03",
      n: 1,
      usd: 12_000.6,
      small: 2_000.2,
      fills: 2,
    });
    const h = readSiteVolume(db);
    expect(h.first).toBe("2026-11-01");
    expect(h.last).toBe("2026-11-03");
    expect(h.days.map((d) => d.day)).toEqual([
      "2026-11-01",
      "2026-11-02",
      "2026-11-03",
    ]);
    expect(h.days[0]).toEqual({
      day: "2026-11-01",
      usd: 130_000,
      small: 50_000,
      mid: 30_000,
      whale: 50_000,
      fills: 12,
      markets: 2,
      short: 0,
      partial: false,
    });
    expect(h.days[1]).toEqual({
      day: "2026-11-02",
      usd: null,
      small: null,
      mid: null,
      whale: null,
      fills: null,
      markets: null,
      short: null,
      partial: false,
    });
    // 整美元;中间那档 = 全部 − 两头。
    expect(h.days[2]).toMatchObject({
      usd: 12_001,
      small: 2_000,
      mid: 10_001,
      whale: 0,
    });
  });

  it("窗口没盖住全天(截断,或者只翻到零点以后)那天是下限", () => {
    const db = openDb(":memory:");
    daily(db, { day: "2026-11-01", n: 1, usd: 5_000, truncated: true });
    daily(db, {
      day: "2026-11-02",
      n: 1,
      usd: 5_000,
      covered: start("2026-11-02") + 3600,
    });
    daily(db, { day: "2026-11-03", n: 1, usd: 5_000 });
    expect(readSiteVolume(db).days.map((d) => d.partial)).toEqual([
      true,
      true,
      false,
    ]);
  });

  it("5 分钟、15 分钟涨跌盘照算,另记一份", () => {
    const db = openDb(":memory:");
    daily(db, {
      day: "2026-11-01",
      n: 1,
      usd: 40_000,
      slug: "btc-updown-15m-1793500200",
      event: "btc-updown-15m-1793500200",
    });
    daily(db, {
      day: "2026-11-01",
      n: 2,
      usd: 10_000,
      event: "eth-updown-5m-1793500500",
    });
    daily(db, { day: "2026-11-01", n: 3, usd: 50_000 });
    expect(readSiteVolume(db).days[0]).toMatchObject({
      usd: 100_000,
      short: 50_000,
      markets: 3,
    });
  });

  it(`最多 ${VOLUME_HISTORY_MAX_DAYS} 天,到最近一天为止`, () => {
    const db = openDb(":memory:");
    daily(db, { day: "2025-01-01", n: 1, usd: 5_000 });
    daily(db, { day: "2026-11-10", n: 1, usd: 5_000 });
    const h = readSiteVolume(db);
    expect(h.first).toBe("2025-01-01");
    expect(h.days).toHaveLength(VOLUME_HISTORY_MAX_DAYS);
    expect(h.days[h.days.length - 1].day).toBe("2026-11-10");
    expect(h.days[0].day).toBe("2025-10-07");
    expect(h.days[0].usd).toBeNull();
  });
});

describe("categoryVolume", () => {
  function seed(): DB {
    const db = openDb(":memory:");
    eventCategory(db, "e-1", "Politics");
    eventCategory(db, "e-2", "Sports");
    eventCategory(db, "e-3", null);
    eventCategory(db, "e-4", "");
    daily(db, {
      day: "2026-11-01",
      n: 1,
      usd: 100_000,
      small: 10_000,
      whale: 60_000,
    });
    daily(db, { day: "2026-11-01", n: 2, usd: 20_000, small: 20_000 });
    daily(db, { day: "2026-11-01", n: 3, usd: 5_000, small: 5_000 });
    daily(db, { day: "2026-11-01", n: 4, usd: 7_000, small: 7_000 });
    // 事件还没查到品类:不算任何品类(全站照算)。
    daily(db, {
      day: "2026-11-01",
      n: 5,
      usd: 9_000,
      small: 9_000,
      event: "e-unknown",
    });
    daily(db, {
      day: "2026-11-01",
      n: 6,
      usd: 9_000,
      small: 9_000,
      event: null,
    });
    // 11-02 没聚合;11-03 只有体育,窗口截断了。
    daily(db, {
      day: "2026-11-03",
      n: 2,
      usd: 30_000,
      small: 10_000,
      whale: 0,
      truncated: true,
    });
    return db;
  }

  it("品类跟着事件走:按地址里的名字挑一个品类,和全站同一组天", () => {
    const db = seed();
    const site = readSiteVolume(db);
    const cats = readCategoryVolumes(db, site);
    const p = categoryVolume(site, cats, "politics");
    expect(p.scope).toBe("category");
    expect(p.category).toBe("Politics");
    expect(p.first).toBe("2026-11-01");
    expect(p.last).toBe("2026-11-03");
    expect(p.days.map((d) => d.usd)).toEqual([100_000, null, 0]);
    expect(p.days[0]).toMatchObject({
      small: 10_000,
      mid: 30_000,
      whale: 60_000,
      markets: 1,
    });
    // 那天这个品类没有成交是 0,下限跟着全站那一天。
    expect(p.days[2]).toMatchObject({
      usd: 0,
      fills: 0,
      markets: 0,
      partial: true,
    });
    expect(categoryVolume(site, cats, "sports").days.map((d) => d.usd)).toEqual(
      [20_000, null, 30_000],
    );
  });

  it("没有品类和空串都是「其他」,加在一起", () => {
    const db = seed();
    const site = readSiteVolume(db);
    const other = categoryVolume(site, readCategoryVolumes(db, site), "other");
    expect(other.category).toBe("other");
    expect(other.days[0]).toMatchObject({ usd: 12_000, markets: 2 });
  });

  it("日聚合里没有这个品类:category 是 null、没有天,不是错误", () => {
    const db = seed();
    const site = readSiteVolume(db);
    expect(
      categoryVolume(site, readCategoryVolumes(db, site), "crypto"),
    ).toEqual({
      scope: "category",
      first: "2026-11-01",
      last: "2026-11-03",
      category: null,
      days: [],
    });
  });
});

describe("readMarketVolume", () => {
  it("从这个市场第一次有成交的那天画起;那天没有行是 0,全站没聚合的那天是 null", () => {
    const db = openDb(":memory:");
    daily(db, { day: "2026-11-01", n: 9, usd: 5_000 });
    daily(db, {
      day: "2026-11-02",
      n: 1,
      usd: 80_000,
      small: 4_000,
      whale: 60_000,
      fills: 6,
      wallets: 4,
      maxFill: 60_000,
    });
    daily(db, { day: "2026-11-03", n: 9, usd: 5_000, truncated: true });
    // 11-04 没聚合。
    daily(db, {
      day: "2026-11-05",
      n: 1,
      usd: 3_000,
      small: 3_000,
      fills: 1,
      wallets: 1,
      maxFill: 3_000,
    });
    const site = readSiteVolume(db);
    const h = readMarketVolume(db, cid(1), site);
    expect(h.scope).toBe("market");
    expect(h.first).toBe("2026-11-01");
    expect(h.days.map((d) => d.day)).toEqual([
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
      "2026-11-05",
    ]);
    expect(h.days[0]).toEqual({
      day: "2026-11-02",
      usd: 80_000,
      small: 4_000,
      mid: 16_000,
      whale: 60_000,
      fills: 6,
      wallets: 4,
      maxFill: 60_000,
      partial: false,
    });
    expect(h.days[1]).toEqual({
      day: "2026-11-03",
      usd: 0,
      small: 0,
      mid: 0,
      whale: 0,
      fills: 0,
      wallets: 0,
      maxFill: null,
      partial: true,
    });
    expect(h.days[2].usd).toBeNull();
    expect(h.days[3]).toMatchObject({ usd: 3_000, small: 3_000, fills: 1 });
  });

  it("这个市场一次都没有:没有天", () => {
    const db = openDb(":memory:");
    daily(db, { day: "2026-11-01", n: 9, usd: 5_000 });
    const site = readSiteVolume(db);
    expect(readMarketVolume(db, cid(1), site)).toEqual({
      scope: "market",
      first: "2026-11-01",
      last: "2026-11-01",
      days: [],
    });
  });
});
