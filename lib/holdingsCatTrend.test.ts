import { describe, expect, it } from "vitest";
import { backfillDailyEventSlugs, openDb, type DB } from "./db";
import {
  CAT_TREND_LAYERS,
  readHoldingsCatTrend,
  readHoldingsCatTrendCached,
} from "./holdingsCatTrend";

let seq = 0;
function daily(
  db: DB,
  day: string,
  value: number,
  event: string | null,
  outcomeIndex = 0,
  cid = `0xc${(seq++).toString(16)}`,
): string {
  db.prepare(
    `INSERT INTO smart_positions_daily (day, condition_id, outcome_index, outcome, title, wallets, value_usd, cost_usd, size, cur_price, hedged, snapshot_ts, event_slug)
     VALUES (?, ?, ?, 'Yes', 'T', 2, ?, ?, 100, 0.5, 0, ?, ?)`,
  ).run(
    day,
    cid,
    outcomeIndex,
    value,
    value,
    Date.parse(`${day}T23:00:00Z`) / 1000,
    event,
  );
  return cid;
}

function category(db: DB, event: string, cat: string | null): void {
  db.prepare(
    "INSERT OR REPLACE INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, NULL, 1)",
  ).run(event, cat);
}

describe("readHoldingsCatTrend", () => {
  it("is empty without an archive", () => {
    expect(readHoldingsCatTrend(openDb(":memory:"))).toEqual({
      days: [],
      keys: [],
      values: [],
    });
  });

  it("layers the last day's biggest categories and folds the rest, no category and unknown events", () => {
    const db = openDb(":memory:");
    const cats = ["Sports", "Politics", "Crypto", "Economy", "Tech"];
    cats.forEach((c, i) => category(db, `ev-${c}`, c));
    category(db, "ev-blank", "");
    // Last day: Sports 500, Politics 400, Crypto 300, Economy 200, Tech 100.
    cats.forEach((c, i) => daily(db, "2026-11-02", 500 - i * 100, `ev-${c}`));
    daily(db, "2026-11-02", 50, "ev-blank");
    daily(db, "2026-11-02", 25, null);
    daily(db, "2026-11-02", 5, "ev-missing");
    // The day before: Tech was the biggest, it still folds (layers follow the last day).
    daily(db, "2026-11-01", 900, "ev-Tech");
    daily(db, "2026-11-01", 10.4, "ev-Sports");
    const r = readHoldingsCatTrend(db);
    expect(r.days).toEqual(["2026-11-01", "2026-11-02"]);
    expect(r.keys).toEqual(["Sports", "Politics", "Crypto", "Economy", null]);
    expect(r.keys).toHaveLength(CAT_TREND_LAYERS + 1);
    expect(r.values.map((l) => l[1])).toEqual([500, 400, 300, 200, 180]);
    expect(r.values.map((l) => l[0])).toEqual([10, 0, 0, 0, 900]);
  });

  it("leaves a day without any archive as a gap, not zero", () => {
    const db = openDb(":memory:");
    category(db, "ev-a", "Sports");
    daily(db, "2026-10-30", 100, "ev-a");
    daily(db, "2026-11-02", 300, "ev-a");
    const r = readHoldingsCatTrend(db);
    expect(r.days).toEqual([
      "2026-10-30",
      "2026-10-31",
      "2026-11-01",
      "2026-11-02",
    ]);
    expect(r.values[0]).toEqual([100, null, null, 300]);
    expect(r.values[1]).toEqual([0, null, null, 0]);
  });

  it("draws at most the kept 180 days", () => {
    const db = openDb(":memory:");
    category(db, "ev-a", "Sports");
    daily(db, "2026-01-01", 1, "ev-a");
    daily(db, "2026-11-02", 2, "ev-a");
    const r = readHoldingsCatTrend(db);
    expect(r.days).toHaveLength(180);
    expect(r.days[179]).toBe("2026-11-02");
    expect(r.values[0][0]).toBeNull();
  });

  it("the cached read recomputes when the archive's last day changes", () => {
    const db = openDb(":memory:");
    category(db, "ev-a", "Sports");
    daily(db, "2026-11-01", 100, "ev-a");
    const a = readHoldingsCatTrendCached(db);
    expect(readHoldingsCatTrendCached(db)).toBe(a);
    daily(db, "2026-11-02", 200, "ev-a");
    const b = readHoldingsCatTrendCached(db);
    expect(b).not.toBe(a);
    expect(b.values[0]).toEqual([100, 200]);
  });
});

describe("backfillDailyEventSlugs", () => {
  it("fills missing event slugs from the local tables that carry one, and leaves the rest NULL", () => {
    const db = openDb(":memory:");
    const a = daily(db, "2026-11-01", 1, null);
    const b = daily(db, "2026-11-01", 2, null);
    const c = daily(db, "2026-11-01", 3, null);
    const d = daily(db, "2026-11-01", 4, "kept");
    db.prepare(
      "INSERT INTO token_map (token_id, condition_id, event_slug) VALUES ('t1', ?, 'from-token-map')",
    ).run(a);
    db.prepare(
      `INSERT INTO smart_positions (wallet, condition_id, outcome_index, event_slug, size, cost_usd, value_usd, fetched_at)
       VALUES ('0xw', ?, 0, 'from-snapshot', 1, 1, 1, 1)`,
    ).run(b);
    db.prepare(
      "INSERT INTO token_map (token_id, condition_id, event_slug) VALUES ('t2', ?, 'other-slug')",
    ).run(d);
    backfillDailyEventSlugs(db);
    const slugOf = (cid: string) =>
      (
        db
          .prepare(
            "SELECT event_slug FROM smart_positions_daily WHERE condition_id = ?",
          )
          .get(cid) as { event_slug: string | null }
      ).event_slug;
    expect(slugOf(a)).toBe("from-token-map");
    expect(slugOf(b)).toBe("from-snapshot");
    expect(slugOf(c)).toBeNull();
    expect(slugOf(d)).toBe("kept");
  });
});
