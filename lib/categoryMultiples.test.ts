import { describe, expect, it } from "vitest";
import { readCategoryMultiples } from "./categoryMultiples";
import {
  CATEGORY_MULTIPLES_OI_DAYS,
  CATEGORY_MULTIPLES_VOL_DAYS,
} from "./categoryRules";
import { openDb, type DB } from "./db";
import { HOUR_SEC } from "./seriesRollup";

const cid = (n: number): string => "0x" + n.toString(16).padStart(64, "0");
const start = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 1000;

function daily(
  db: DB,
  day: string,
  n: number,
  usd: number,
  event: string,
  opts: { truncated?: boolean } = {},
): void {
  db.prepare(
    `INSERT INTO market_daily
       (day, condition_id, title, slug, event_slug, trades, volume_usd, wallet_count,
        small_usd, whale_usd, covered_from_sec, truncated, max_fill_usd)
     VALUES (?, ?, ?, ?, ?, 1, ?, 1, 0, 0, ?, ?, NULL)`,
  ).run(
    day,
    cid(n),
    `Market ${n}?`,
    `m-${n}`,
    event,
    usd,
    start(day),
    opts.truncated ? 1 : 0,
  );
}

function eventCategory(db: DB, event: string, category: string | null): void {
  db.prepare(
    "INSERT OR REPLACE INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, NULL, 0)",
  ).run(event, category);
}

function catHour(
  db: DB,
  ts: number,
  category: string,
  subcategory: string,
  oi: number | null,
): void {
  db.prepare(
    `INSERT INTO series_cat_1h (ts, category, subcategory, markets, events, vol24, liq, oi)
     VALUES (?, ?, ?, 1, 1, 0, 0, ?)`,
  ).run(ts, category, subcategory, oi);
}

describe("readCategoryMultiples", () => {
  it("新库:两样都是 null", () => {
    const db = openDb(":memory:");
    expect(readCategoryMultiples(db)).toEqual({ vol: null, oi: null });
  });

  it("成交:按事件品类每天加;没聚合的那天是 null,品类那天没成交是 0;下限那天标出来", () => {
    const db = openDb(":memory:");
    eventCategory(db, "e-pol", "Politics");
    eventCategory(db, "e-spo", "Sports");
    eventCategory(db, "e-none", null);
    // 11-10 有聚合;11-11 一行都没有(引擎停了);11-12 窗口没盖住全天。
    daily(db, "2026-11-10", 1, 5_000, "e-pol");
    daily(db, "2026-11-10", 2, 3_000, "e-pol");
    daily(db, "2026-11-10", 3, 7_000, "e-none");
    daily(db, "2026-11-12", 4, 9_000, "e-spo", { truncated: true });
    // 事件没有分类缓存行:哪个品类都不算。
    daily(db, "2026-11-12", 5, 1_000, "e-unknown");

    const { vol } = readCategoryMultiples(db);
    expect(vol).not.toBeNull();
    if (!vol) return;
    expect(vol.days).toEqual(["2026-11-10", "2026-11-11", "2026-11-12"]);
    expect(vol.known).toEqual([true, false, true]);
    expect(vol.partial).toEqual([false, false, true]);
    expect(vol.byCat).toEqual({
      Politics: [8_000, null, 0],
      other: [7_000, null, 0],
      Sports: [0, null, 9_000],
    });
  });

  it(`成交最多往回 ${CATEGORY_MULTIPLES_VOL_DAYS} 个 UTC 日`, () => {
    const db = openDb(":memory:");
    eventCategory(db, "e", "Politics");
    daily(db, "2026-09-01", 1, 1_000, "e");
    daily(db, "2026-11-12", 1, 2_000, "e");
    const { vol } = readCategoryMultiples(db);
    expect(vol?.days).toHaveLength(CATEGORY_MULTIPLES_VOL_DAYS);
    expect(vol?.days[CATEGORY_MULTIPLES_VOL_DAYS - 1]).toBe("2026-11-12");
    expect(vol?.byCat.Politics[CATEGORY_MULTIPLES_VOL_DAYS - 1]).toBe(2_000);
  });

  it(`未平仓量:最近 ${CATEGORY_MULTIPLES_OI_DAYS} 天每个整点,二级品类加起来;没拍到是 null,拍到了没这个品类是 0`, () => {
    const db = openDb(":memory:");
    const last = Date.UTC(2026, 10, 13, 9) / 1000;
    const n = CATEGORY_MULTIPLES_OI_DAYS * 24;
    const t0 = last - (n - 1) * HOUR_SEC;
    catHour(db, t0 - HOUR_SEC, "Politics", "", 1); // 窗口以前,不算
    catHour(db, t0, "Politics", "US", 100);
    catHour(db, t0, "Politics", "", 50);
    catHour(db, t0, "", "", 20);
    // 第二个整点只有一行,而且没有 oi 读数:当成没拍到。
    catHour(db, t0 + HOUR_SEC, "Politics", "", null);
    catHour(db, last, "Sports", "", 300);

    const { oi } = readCategoryMultiples(db);
    expect(oi).not.toBeNull();
    if (!oi) return;
    expect(oi.t0).toBe(t0);
    expect(oi.step).toBe(HOUR_SEC);
    expect(oi.known).toHaveLength(n);
    expect(oi.known.filter(Boolean)).toHaveLength(2);
    expect(oi.known[0]).toBe(true);
    expect(oi.known[1]).toBe(false);
    expect(oi.known[n - 1]).toBe(true);
    expect(oi.byCat.Politics[0]).toBe(150);
    expect(oi.byCat.Politics[1]).toBeNull();
    expect(oi.byCat.Politics[n - 1]).toBe(0);
    expect(oi.byCat.other[0]).toBe(20);
    expect(oi.byCat.Sports[0]).toBe(0);
    expect(oi.byCat.Sports[n - 1]).toBe(300);
  });
});
