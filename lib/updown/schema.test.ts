import { describe, expect, it } from "vitest";
import { openDb } from "../db";

describe("updown schema", () => {
  it("openDb 建出四张表,重复 openDb 幂等", () => {
    const db = openDb(":memory:");
    const names = (
      db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'updown_%' ORDER BY name").all() as { name: string }[]
    ).map((r) => r.name);
    expect(names).toEqual(["updown_cycles", "updown_daily", "updown_markets", "updown_sessions"]);
    expect(() => openDb(":memory:")).not.toThrow();
    db.close();
  });

  it("updown_cycles 对 (condition_id, variant) 唯一", () => {
    const db = openDb(":memory:");
    const ins = db.prepare(
      "INSERT OR IGNORE INTO updown_cycles (condition_id, variant, coin, duration, window_start, notional, shares, created_at) VALUES ('c1','stop10_keep','btc','5m',0,20,20,0)",
    );
    expect(ins.run().changes).toBe(1);
    expect(ins.run().changes).toBe(0);
    db.close();
  });
});
