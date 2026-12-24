import { beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeStoredCategories } from "./categoryMigration";
import { openDb, type DB } from "./db";

// 已经存下的品类归到一级品类(下一轮优化 R4):只跑一次、原来的标签找得回来、合计不变。

let db: DB;
beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  db = openDb(":memory:");
  // 新库在 openDb 里已经记成归过了:退回去,当作升级之前的库。
  db.prepare("DELETE FROM config WHERE key = 'category_taxonomy_v'").run();
});

const event = (slug: string, category: string, subcategory: string | null) =>
  db
    .prepare(
      "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, ?, 1)",
    )
    .run(slug, category, subcategory);

const events = () =>
  db
    .prepare(
      "SELECT event_slug, category, subcategory, category_raw FROM event_category ORDER BY event_slug",
    )
    .raw()
    .all();

describe("normalizeStoredCategories", () => {
  it("事件:原始标签归到一级品类并记下来;一级品类、没有品类的不动;没回填二级的保持 NULL", () => {
    event("a", "Iran Regime", "");
    event("b", "putin", "Geopolitics");
    event("c", "Something New", "");
    event("d", "Sports", "NBA");
    event("e", "", "");
    event("f", "Oil", null);
    expect(normalizeStoredCategories(db)).toBe(4);
    expect(events()).toEqual([
      ["a", "World", "Iran", "Iran Regime"],
      ["b", "World", "Geopolitics", "putin"],
      ["c", "", "", "Something New"],
      ["d", "Sports", "NBA", null],
      ["e", "", "", null],
      ["f", "Finance", null, "Oil"],
    ]);
  });

  it("行情快照和每日成交里的副本一起归;不认得的变成没有品类", () => {
    db.prepare(
      `INSERT INTO market_latest (condition_id, market_id, rank, seen_at, title, category, subcategory)
       VALUES ('0x1', 1, 1, 1, 'M', 'Cuba', NULL), ('0x2', 2, 2, 1, 'N', 'Something New', NULL)`,
    ).run();
    db.prepare(
      `INSERT INTO market_daily (day, condition_id, category, subcategory, trades, volume_usd, wallet_count)
       VALUES ('2026-12-01', '0x1', 'Cuba', NULL, 1, 1, 1)`,
    ).run();
    normalizeStoredCategories(db);
    expect(
      db
        .prepare(
          "SELECT category, subcategory FROM market_latest ORDER BY rank",
        )
        .raw()
        .all(),
    ).toEqual([
      ["World", "Cuba"],
      [null, null],
    ]);
    expect(
      db.prepare("SELECT category, subcategory FROM market_daily").raw().all(),
    ).toEqual([["World", "Cuba"]]);
  });

  it("每个整点的合计:原来的品类变成二级,每个整点的总数不变,撞在一起的相加", () => {
    const ins = db.prepare(
      `INSERT INTO series_cat_1h (ts, category, subcategory, markets, events, vol24, liq, oi)
       VALUES (?, ?, ?, ?, 1, ?, NULL, ?)`,
    );
    ins.run(3600, "World", "", 4, 100, 10);
    ins.run(3600, "World", "Iran", 1, 5, null);
    ins.run(3600, "Iran", "", 8, 200, 20);
    ins.run(3600, "Iran", "Geopolitics", 1, 7, 3);
    ins.run(3600, "Something New", "", 1, null, 1);
    ins.run(7200, "Iran", "", 9, 300, 30);
    const total = () =>
      db
        .prepare(
          "SELECT ts, SUM(markets), SUM(vol24), SUM(oi) FROM series_cat_1h GROUP BY ts",
        )
        .raw()
        .all();
    const before = total();
    normalizeStoredCategories(db);
    expect(total()).toEqual(before);
    expect(
      db
        .prepare(
          "SELECT ts, category, subcategory, markets, vol24, liq, oi FROM series_cat_1h ORDER BY ts, category, subcategory",
        )
        .raw()
        .all(),
    ).toEqual([
      [3600, "", "Something New", 1, null, null, 1],
      [3600, "World", "", 4, 100, null, 10],
      [3600, "World", "Iran", 10, 212, null, 23],
      [7200, "World", "Iran", 9, 300, null, 30],
    ]);
  });

  it("归过以后再打开什么都不写", () => {
    event("a", "Iran", "");
    normalizeStoredCategories(db);
    event("z", "Cuba", "");
    const changes = () =>
      (db.prepare("SELECT total_changes() AS n").get() as { n: number }).n;
    const before = changes();
    expect(normalizeStoredCategories(db)).toBe(0);
    expect(changes()).toBe(before);
  });
});
