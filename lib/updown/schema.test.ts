import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import { initializeUpdownSchema } from "./schema";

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

  it("同一连接上重跑 initializeUpdownSchema:不抛,已有行还在", () => {
    // 两个 :memory: 是互不相干的库;只有在已建表的同一连接上重跑 DDL 才钉得住 IF NOT EXISTS。
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO updown_cycles (condition_id, variant, coin, duration, window_start, notional, shares, created_at) VALUES ('c1','stop10_keep','btc','5m',0,20,20,0)",
    ).run();
    expect(() => initializeUpdownSchema(db)).not.toThrow();
    const n = (db.prepare("SELECT COUNT(*) AS n FROM updown_cycles WHERE condition_id = 'c1' AND variant = 'stop10_keep'").get() as { n: number }).n;
    expect(n).toBe(1);
    db.close();
  });

  it("唯一键是 (condition_id, variant) 复合:同市场换变体、同变体换市场都能插,完全重复才被忽略", () => {
    const db = openDb(":memory:");
    const ins = db.prepare(
      "INSERT OR IGNORE INTO updown_cycles (condition_id, variant, coin, duration, window_start, notional, shares, created_at) VALUES (?, ?, 'btc', '5m', 0, 20, 20, 0)",
    );
    expect(ins.run("c1", "stop10_keep").changes).toBe(1);
    expect(ins.run("c1", "stop05_keep").changes).toBe(1);
    expect(ins.run("c2", "stop10_keep").changes).toBe(1);
    expect(ins.run("c1", "stop10_keep").changes).toBe(0);
    db.close();
  });
});
