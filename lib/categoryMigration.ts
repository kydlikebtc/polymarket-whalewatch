import type Database from "better-sqlite3";
import { PRIMARY_CATEGORIES, taxonomyFromLabels } from "./categoryTaxonomy";

// 把已经存下的品类归到一级品类(下一轮优化 R4,2026-12-24)。只跑一次,按 config 里的版本号判断;
// 对照表(lib/categoryTaxonomy.ts)补了条目、要把以前归到「其他」的重新归一遍时,把版本号加一。
//
// 不丢原来的标签:
//   - event_category:原来的标签记在 category_raw,重新归的时候从它出发。
//   - market_latest、market_daily:只是这张表的副本,原来的标签可以按事件从 event_category 找回来。
//   - series_cat_1h(每个整点的分品类合计):原来的品类写成二级(「Iran」的那些行变成
//     「World」下面的「Iran」),同一个整点不会和别的行撞在一起;读的一边都按一级品类合计。

const VERSION = "1";
const KEY = "category_taxonomy_v";

type DB = Database.Database;

const PLACEHOLDERS = PRIMARY_CATEGORIES.map(() => "?").join(",");

/** 归完返回改了几行;已经归过是 0。 */
export function normalizeStoredCategories(db: DB): number {
  const done = db.prepare("SELECT value FROM config WHERE key = ?").get(KEY) as
    { value: string | null } | undefined;
  if (done?.value === VERSION) return 0;
  let changed = 0;
  db.transaction(() => {
    // ---- 事件分类缓存。subcategory 是 NULL 的老行保持 NULL:下次读到它会重新抓。
    const events = db
      .prepare(
        `SELECT DISTINCT COALESCE(category_raw, category) AS raw, category, subcategory
           FROM event_category
          WHERE category_raw IS NOT NULL
             OR (category IS NOT NULL AND category <> '' AND category NOT IN (${PLACEHOLDERS}))`,
      )
      .all(...PRIMARY_CATEGORIES) as {
      raw: string;
      category: string | null;
      subcategory: string | null;
    }[];
    const setEvent = db.prepare(
      `UPDATE event_category SET category = @cat, subcategory = @sub, category_raw = @raw
        WHERE COALESCE(category_raw, category) = @raw AND category IS @oldCat AND subcategory IS @oldSub`,
    );
    for (const e of events) {
      const tax = taxonomyFromLabels([e.raw, e.subcategory ?? ""]);
      if (!tax) continue;
      changed += setEvent.run({
        raw: e.raw,
        cat: tax.category,
        sub: e.subcategory == null ? null : tax.subcategory,
        oldCat: e.category,
        oldSub: e.subcategory,
      }).changes;
    }
    // ---- 两张副本。
    for (const table of ["market_latest", "market_daily"] as const) {
      const rows = db
        .prepare(
          `SELECT DISTINCT category, subcategory FROM ${table}
            WHERE category IS NOT NULL AND category <> '' AND category NOT IN (${PLACEHOLDERS})`,
        )
        .all(...PRIMARY_CATEGORIES) as {
        category: string;
        subcategory: string | null;
      }[];
      const set = db.prepare(
        `UPDATE ${table} SET category = ?, subcategory = ? WHERE category = ? AND subcategory IS ?`,
      );
      for (const r of rows) {
        const tax = taxonomyFromLabels([r.category, r.subcategory ?? ""]);
        if (!tax) continue;
        changed += set.run(
          tax.category || null,
          tax.subcategory || null,
          r.category,
          r.subcategory,
        ).changes;
      }
    }
    // ---- 每个整点的分品类合计。
    const cats = db
      .prepare(
        `SELECT DISTINCT category FROM series_cat_1h
          WHERE category <> '' AND category NOT IN (${PLACEHOLDERS})`,
      )
      .all(...PRIMARY_CATEGORIES) as { category: string }[];
    const move = db.prepare(
      `INSERT INTO series_cat_1h (ts, category, subcategory, markets, events, vol24, liq, oi)
       SELECT ts, @cat, @raw, SUM(markets), SUM(events), SUM(vol24), SUM(liq), SUM(oi)
         FROM series_cat_1h WHERE category = @raw GROUP BY ts
       ON CONFLICT (ts, category, subcategory) DO UPDATE SET
         markets = markets + excluded.markets,
         events = events + excluded.events,
         vol24 = CASE WHEN vol24 IS NULL THEN excluded.vol24 ELSE vol24 + COALESCE(excluded.vol24, 0) END,
         liq = CASE WHEN liq IS NULL THEN excluded.liq ELSE liq + COALESCE(excluded.liq, 0) END,
         oi = CASE WHEN oi IS NULL THEN excluded.oi ELSE oi + COALESCE(excluded.oi, 0) END`,
    );
    const drop = db.prepare("DELETE FROM series_cat_1h WHERE category = ?");
    for (const { category: raw } of cats) {
      const tax = taxonomyFromLabels([raw]);
      if (!tax) continue;
      move.run({ cat: tax.category, raw });
      changed += drop.run(raw).changes;
    }
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      KEY,
      VERSION,
    );
  }).immediate();
  if (changed > 0) {
    console.log(
      `[db] ${KEY} ${VERSION}: ${changed} row(s) moved to a main category`,
    );
  }
  return changed;
}
