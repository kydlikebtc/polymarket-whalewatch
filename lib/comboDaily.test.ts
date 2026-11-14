import { describe, expect, it } from "vitest";
import { readComboDaily, readComboDailyCached } from "./comboDaily";
import { COMBO_KEEP_DAYS } from "./comboRules";
import { openDb, type DB } from "./db";

const NOW = Date.parse("2026-11-14T10:00:00Z") / 1000;
let seq = 0;
function fill(
  db: DB,
  iso: string,
  usd: number,
  wallet = "0xa",
  side: "BUY" | "SELL" = "BUY",
): void {
  seq++;
  db.prepare(
    `INSERT INTO combo_fills (key, tx_hash, wallet, combo_id, position_id, side, size, price, usd, ts, title, name)
     VALUES (?, ?, ?, 'c1', 'p1', ?, ?, 0.1, ?, ?, NULL, NULL)`,
  ).run(
    `k${seq}`,
    `0xtx${seq}`,
    wallet,
    side,
    usd * 10,
    usd,
    Date.parse(iso) / 1000,
  );
}

describe("readComboDaily", () => {
  it("is empty without fills", () => {
    expect(readComboDaily(openDb(":memory:"), NOW)).toEqual({
      days: [],
      fills: [],
      usd: [],
      wallets: [],
      partial: [],
    });
  });

  it("counts buys per UTC day from the first one to today, zero in between, sells left out", () => {
    const db = openDb(":memory:");
    fill(db, "2026-11-11T23:59:00Z", 1_000.4, "0xa");
    fill(db, "2026-11-11T01:00:00Z", 2_000, "0xa");
    fill(db, "2026-11-11T02:00:00Z", 3_000, "0xb");
    fill(db, "2026-11-11T03:00:00Z", 9_000, "0xc", "SELL");
    fill(db, "2026-11-14T00:00:00Z", 5_000, "0xd");
    const r = readComboDaily(db, NOW);
    expect(r.days).toEqual([
      "2026-11-11",
      "2026-11-12",
      "2026-11-13",
      "2026-11-14",
    ]);
    expect(r.fills).toEqual([3, 0, 0, 1]);
    expect(r.usd).toEqual([6_000, 0, 0, 5_000]);
    expect(r.wallets).toEqual([2, 0, 0, 1]);
    expect(r.partial).toEqual([0, 3]);
  });

  it("goes back at most the kept days and ignores fills dated after today", () => {
    const db = openDb(":memory:");
    fill(db, "2026-01-01T00:00:00Z", 1_000);
    fill(db, "2026-11-13T00:00:00Z", 1_000);
    fill(db, "2026-11-15T00:30:00Z", 1_000);
    const r = readComboDaily(db, NOW);
    expect(r.days).toEqual(["2026-11-13", "2026-11-14"]);
    fill(db, "2026-08-17T12:00:00Z", 1_000);
    const r2 = readComboDaily(db, NOW);
    expect(r2.days).toHaveLength(COMBO_KEEP_DAYS);
    expect(r2.days[0]).toBe("2026-08-17");
    expect(r2.fills[0]).toBe(1);
  });

  it("a single day is one partial cell", () => {
    const db = openDb(":memory:");
    fill(db, "2026-11-14T08:00:00Z", 1_000);
    expect(readComboDaily(db, NOW).partial).toEqual([0]);
  });

  it("the cached read recomputes when fills change", () => {
    const db = openDb(":memory:");
    fill(db, "2026-11-14T08:00:00Z", 1_000);
    const a = readComboDailyCached(db, NOW);
    expect(readComboDailyCached(db, NOW)).toBe(a);
    fill(db, "2026-11-14T09:00:00Z", 2_000);
    const b = readComboDailyCached(db, NOW);
    expect(b).not.toBe(a);
    expect(b.usd).toEqual([3_000]);
  });
});
