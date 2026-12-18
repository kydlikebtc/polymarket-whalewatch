import { describe, expect, it } from "vitest";
import {
  readUsageDays,
  readUsageTotals,
  pruneApiUsage,
  usageGroupOf,
  UsageMeter,
  utcDay,
  flushApiUsageForTest,
} from "./apiUsage";
import { issueApiKey } from "./apiKeys";
import { openDb, type DB } from "./db";
import { checkFeedAccess } from "./feedAuth";
import { createDevUser } from "./users";

const NOW = 1_800_000_000;
const DAY = 86400;

const sum = (db: DB) =>
  (
    db
      .prepare("SELECT COALESCE(SUM(calls), 0) AS n FROM api_usage_day")
      .get() as { n: number }
  ).n;

describe("usageGroupOf", () => {
  it("groups keyed endpoints and ignores everything else", () => {
    expect(usageGroupOf("/api/signals")).toBe("signals");
    expect(usageGroupOf("/api/signals/list")).toBe("signals");
    expect(usageGroupOf("/api/orders/abc")).toBe("signals");
    expect(usageGroupOf("/api/stream")).toBe("stream");
    expect(usageGroupOf("/api/data/markets/0x1/history")).toBe("data");
    expect(usageGroupOf("/api/wallet-card/0xabc/pnl")).toBe("wallet");
    expect(usageGroupOf("/api/wallets/intel")).toBe("wallet");
    expect(usageGroupOf("/api/market-card/0x1/holders")).toBe("market");
    expect(usageGroupOf("/api/holdings-board")).toBe("market");
    expect(usageGroupOf("/api/record")).toBeNull();
    expect(usageGroupOf("/api/signalsx")).toBeNull();
  });
});

describe("UsageMeter", () => {
  it("merges into the day table and never loses or doubles counts across flushes", () => {
    const db = openDb(":memory:");
    const m = new UsageMeter();
    let expected = 0;
    // 交替记数和落库:每次落库之后接着记的,落在下一批。
    for (let round = 0; round < 20; round++) {
      for (let i = 0; i < 37; i++) {
        m.add(1 + (i % 3), i % 2 ? "data" : "signals", NOW + round, 1);
        expected++;
      }
      if (round % 3 === 0) m.flush(db);
    }
    m.flush(db);
    expect(sum(db)).toBe(expected);
    expect(m.pending()).toBe(0);
    // 第二次落库空跑,不改数。
    expect(m.flush(db)).toBe(0);
    expect(sum(db)).toBe(expected);
    db.close();
  });

  it("two meters (two processes) writing the same rows add up", () => {
    const db = openDb(":memory:");
    const a = new UsageMeter();
    const b = new UsageMeter();
    a.add(5, "market", NOW, 3);
    b.add(5, "market", NOW, 4);
    a.flush(db);
    b.flush(db);
    expect(db.prepare("SELECT calls FROM api_usage_day").get()).toEqual({
      calls: 7,
    });
    db.close();
  });

  it("a failed write keeps the batch for the next flush", () => {
    const db = openDb(":memory:");
    const m = new UsageMeter();
    m.add(1, "data", NOW, 2);
    const broken = {
      prepare: () => {
        throw new Error("disk full");
      },
    } as unknown as DB;
    expect(() => m.flush(broken)).toThrow(/disk full/);
    m.add(1, "data", NOW, 1);
    m.flush(db);
    expect(sum(db)).toBe(3);
    db.close();
  });

  it("days roll over at UTC midnight", () => {
    const db = openDb(":memory:");
    const m = new UsageMeter();
    const midnight = Math.floor(NOW / DAY) * DAY + DAY;
    m.add(1, "data", midnight - 1);
    m.add(1, "data", midnight);
    m.flush(db);
    expect(
      db.prepare("SELECT day FROM api_usage_day ORDER BY day").all(),
    ).toEqual([{ day: utcDay(midnight - 1) }, { day: utcDay(midnight) }]);
    db.close();
  });
});

describe("readers and pruning", () => {
  it("reads 30 days with zero rows filled, totals per key, prunes past 400 days", () => {
    const db = openDb(":memory:");
    const ins = db.prepare(
      "INSERT INTO api_usage_day (key_id, day, route_group, calls) VALUES (?, ?, ?, ?)",
    );
    ins.run(1, utcDay(NOW), "signals", 10);
    ins.run(1, utcDay(NOW), "data", 5);
    ins.run(1, utcDay(NOW - 2 * DAY), "stream", 1);
    ins.run(2, utcDay(NOW), "market", 7);
    ins.run(1, utcDay(NOW - 401 * DAY), "data", 99);
    const days = readUsageDays(db, [1], 30, NOW);
    expect(days).toHaveLength(30);
    expect(days[29]).toEqual({
      day: utcDay(NOW),
      groups: { signals: 10, market: 0, wallet: 0, data: 5, stream: 0 },
      total: 15,
    });
    expect(days[27].total).toBe(1);
    expect(days[0].total).toBe(0);
    expect(readUsageTotals(db, 30, NOW)).toEqual(
      new Map([
        [1, 16],
        [2, 7],
      ]),
    );
    expect(pruneApiUsage(db, NOW)).toBe(1);
    db.close();
  });
});

describe("checkFeedAccess counts keyed calls", () => {
  it("a recognised key is counted once per call in its group; no key, nothing counted", () => {
    const db = openDb(":memory:");
    const dev = createDevUser(db, "consumer", NOW);
    const k = issueApiKey(
      db,
      { label: "a", tier: "realtime", ownerUserId: dev.id },
      NOW,
    );
    flushApiUsageForTest(db);
    db.prepare("DELETE FROM api_usage_day").run();
    const env = { NODE_ENV: "production" } as Record<string, string>;
    const req = (path: string, key?: string) =>
      new Request(`http://localhost${path}`, {
        headers: key ? { "x-feed-token": key } : {},
      });
    checkFeedAccess(req("/api/signals", k.key), db, env, NOW);
    checkFeedAccess(req("/api/signals", k.key), db, env, NOW);
    checkFeedAccess(req("/api/data/site", k.key), db, env, NOW);
    checkFeedAccess(req("/api/signals"), db, env, NOW);
    checkFeedAccess(req("/api/signals", "wlk_wrong"), db, env, NOW);
    flushApiUsageForTest(db);
    expect(
      db
        .prepare(
          "SELECT route_group, calls FROM api_usage_day ORDER BY route_group",
        )
        .all(),
    ).toEqual([
      { route_group: "data", calls: 1 },
      { route_group: "signals", calls: 2 },
    ]);
    db.close();
  });
});
