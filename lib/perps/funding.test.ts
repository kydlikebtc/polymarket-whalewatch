import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "../db";
import {
  drainNotificationJobs,
  listWatchRules,
  NOTIFICATION_KINDS,
  saveWatchRule,
  WatchRuleInput,
} from "../notifications";
import { grantPlan, upsertUserByTgChat } from "../users";
import type { PerpsTicker } from "./client";
import {
  FUNDING_COOLDOWN_SEC,
  FUNDING_GRID_HOURS,
  fundingTriggered,
  getPerpsFundingRule,
  readFundingBoard,
  readPerpsFundingStatus,
  runPerpsFundingPass,
  savePerpsFundingRule,
  setPerpsFundingAlerts,
} from "./funding";
import { hourOf, rollupHour, writeFundingHistory, writeTickers } from "./store";

// 永续资金费率看板和提醒（Y7 / T28）。

const NOW = 1_797_500_000;
let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

const tick = (
  id: number,
  symbol: string,
  rate: number | null,
): PerpsTicker => ({
  instrumentId: id,
  symbol,
  indexPrice: 100,
  markPrice: 100,
  lastPrice: 100,
  midPrice: 100,
  openInterest: 10,
  openInterestUsd: 1000 * id,
  longCount: 1,
  shortCount: 1,
  fundingRate: rate,
  nextFundingSec: null,
  atSec: null,
});

function paidUser(chat = "101") {
  const u = upsertUserByTgChat(db, { chatId: chat }, NOW - 10_000);
  grantPlan(db, { id: u.id, plan: "paid", days: 30 }, NOW - 10_000);
  return u.id;
}

describe("fundingTriggered", () => {
  it("compares the absolute rate per period with the threshold in percent", () => {
    expect(fundingTriggered(0.0005, 0.05)).toBe(true); // 正好 0.05%
    expect(fundingTriggered(-0.0006, 0.05)).toBe(true);
    expect(fundingTriggered(0.00049, 0.05)).toBe(false);
    expect(fundingTriggered(null, 0.05)).toBe(false);
    expect(fundingTriggered(0.0002, 0.01)).toBe(true);
  });
});

describe("readFundingBoard", () => {
  it("ranks positive and negative rates and leaves unread hours empty, not 0", () => {
    const h = hourOf(NOW) - 3600;
    writeTickers(
      db,
      [
        tick(1, "BTC-USD", 0.0001),
        tick(2, "ETH-USD", -0.0003),
        tick(3, "SOL-USD", 0),
      ],
      h + 1800,
    );
    rollupHour(db, h);
    writeTickers(
      db,
      [
        tick(1, "BTC-USD", 0.0002),
        tick(2, "ETH-USD", -0.0001),
        tick(3, "SOL-USD", 0.00005),
      ],
      NOW - 60,
    );
    const b = readFundingBoard(db, NOW);
    expect(b.positive.map((r) => [r.slug, r.fundingRate])).toEqual([
      ["btc-usd", 0.0002],
      ["sol-usd", 0.00005],
    ]);
    expect(b.negative.map((r) => r.slug)).toEqual(["eth-usd"]);
    expect(b.hours).toHaveLength(FUNDING_GRID_HOURS);
    expect(b.hours[b.hours.length - 1]).toBe(h);
    const btc = b.grid.find((r) => r.slug === "btc-usd")!;
    expect(btc.cells[btc.cells.length - 1]).toBe(0.0001);
    expect(btc.cells[0]).toBeNull();
    const sol = b.grid.find((r) => r.slug === "sol-usd")!;
    expect(sol.cells[sol.cells.length - 1]).toBe(0); // 读到 0 就是 0
    expect(b.grid.find((r) => r.slug === "eth-usd")!.peak).toBe(-0.0003);
    expect(b.recordedSince).toBe(h);
  });

  it("is empty on an empty database", () => {
    const b = readFundingBoard(db, NOW);
    expect(b.positive).toEqual([]);
    expect(b.grid).toEqual([]);
    expect(b.recordedSince).toBeNull();
    expect(b.historySince).toBeNull();
  });

  it("Z2: fills hours the site did not read from upstream's settlement records, never over its own reading", () => {
    const h = hourOf(NOW) - 3600;
    writeTickers(db, [tick(1, "BTC-USD", 0.0001)], h + 1800);
    rollupHour(db, h);
    writeTickers(db, [tick(1, "BTC-USD", 0.0002)], NOW - 60);
    // 上游记录：本站读到的那一小时（h）给了别的数，本站没读到的两小时前、三天前各一条，窗口外一条。
    const at = (hour: number) => (hour + 3600) * 1000 + 22;
    writeFundingHistory(db, 1, [
      { atMs: at(h), rate: 0.0009 },
      { atMs: at(h - 2 * 3600), rate: -0.0002 },
      { atMs: at(h - 72 * 3600), rate: 0.0003 },
      { atMs: at(h - FUNDING_GRID_HOURS * 3600), rate: 0.5 },
    ]);
    const b = readFundingBoard(db, NOW);
    const btc = b.grid.find((r) => r.slug === "btc-usd")!;
    const n = btc.cells.length;
    expect(btc.cells[n - 1]).toBe(0.0001); // 本站的读数优先
    expect(btc.cells[n - 2]).toBeNull(); // 两边都没有
    expect(btc.cells[n - 3]).toBe(-0.0002);
    expect(btc.cells[n - 1 - 72]).toBe(0.0003);
    expect(btc.peak).toBe(0.0003);
    expect(b.recordedSince).toBe(h);
    expect(b.historySince).toBe(h - FUNDING_GRID_HOURS * 3600);
  });
});

describe("perps_funding rule", () => {
  it("cannot be switched on while the site switch is off, nor by a free user", () => {
    const u = paidUser();
    expect(() =>
      savePerpsFundingRule(db, u, { channels: ["inbox"] }, NOW),
    ).toThrow(/还没开放/);
    // 关着的规则可以存
    expect(
      savePerpsFundingRule(db, u, { channels: ["inbox"], active: false }, NOW)
        .active,
    ).toBe(false);
    setPerpsFundingAlerts(db, true);
    const free = upsertUserByTgChat(db, { chatId: "202" }, NOW).id;
    expect(() =>
      savePerpsFundingRule(db, free, { channels: ["inbox"] }, NOW),
    ).toThrow(/会员/);
    const r = savePerpsFundingRule(
      db,
      u,
      { channels: ["inbox", "telegram"], instruments: ["BTC-USD"], pct: 0.1 },
      NOW,
    );
    expect(r).toMatchObject({
      pct: 0.1,
      instruments: ["btc-usd"],
      active: true,
    });
    expect(() =>
      savePerpsFundingRule(db, u, { channels: ["inbox"], pct: 5 }, NOW),
    ).toThrow(/设置不对/);
  });

  it("fires at the default 0.05% per period, once per instrument per 6 hours, and not when off", () => {
    const u = paidUser();
    writeTickers(
      db,
      [
        tick(1, "BTC-USD", 0.0006),
        tick(2, "ETH-USD", 0.0001),
        tick(3, "SOL-USD", -0.0007),
      ],
      NOW - 60,
    );
    expect(runPerpsFundingPass(db, NOW).skipped).toBe("switch_off");
    setPerpsFundingAlerts(db, true);
    savePerpsFundingRule(db, u, { channels: ["inbox"] }, NOW - 100);
    const first = runPerpsFundingPass(db, NOW);
    expect(first).toMatchObject({ rules: 1, over: 2, notices: 2 });
    const rows = db
      .prepare(
        "SELECT event_key, kind FROM user_notifications ORDER BY event_key",
      )
      .all() as { event_key: string; kind: string }[];
    expect(rows.map((r) => r.kind)).toEqual(["perps_funding", "perps_funding"]);
    // 一小时后还在门槛上：冷却里，不再推
    writeTickers(
      db,
      [tick(1, "BTC-USD", 0.0006), tick(3, "SOL-USD", -0.0007)],
      NOW + 3600 - 60,
    );
    expect(runPerpsFundingPass(db, NOW + 3600)).toMatchObject({
      over: 2,
      cooled: 2,
      notices: 0,
    });
    // 6 小时过后再推
    const later = NOW + FUNDING_COOLDOWN_SEC + 60;
    writeTickers(db, [tick(1, "BTC-USD", 0.0006)], later - 60);
    expect(runPerpsFundingPass(db, later).notices).toBe(1);
  });

  it("only watches the named instruments and the rule's own threshold", () => {
    const u = paidUser();
    setPerpsFundingAlerts(db, true);
    savePerpsFundingRule(
      db,
      u,
      { channels: ["inbox"], instruments: ["eth-usd"], pct: 0.01 },
      NOW - 100,
    );
    writeTickers(
      db,
      [tick(1, "BTC-USD", 0.001), tick(2, "ETH-USD", 0.0001)],
      NOW - 60,
    );
    const r = runPerpsFundingPass(db, NOW);
    expect(r.notices).toBe(1);
    const ev = JSON.parse(
      (
        db.prepare("SELECT event_json FROM user_notifications").get() as {
          event_json: string;
        }
      ).event_json,
    );
    expect(ev.title).toContain("ETH");
    expect(ev.content).toContain("0.01%");
  });

  it("skips a stale market read and reports its status", () => {
    const u = paidUser();
    setPerpsFundingAlerts(db, true);
    savePerpsFundingRule(db, u, { channels: ["inbox"] }, NOW - 100);
    writeTickers(db, [tick(1, "BTC-USD", 0.01)], NOW - 3600);
    expect(runPerpsFundingPass(db, NOW).skipped).toBe("stale");
    const s = readPerpsFundingStatus(db, NOW);
    expect(s).toMatchObject({ open: true, rules: 1, users: 1 });
  });
});

describe("rollback safety", () => {
  it("leaves the watch-rule kinds alone, so old code still parses every rule", () => {
    expect(NOTIFICATION_KINDS as readonly string[]).not.toContain(
      "perps_funding",
    );
    expect(
      WatchRuleInput.safeParse({
        name: "x",
        kinds: ["perps_funding"],
        channels: ["inbox"],
      }).success,
    ).toBe(false);
    const u = paidUser();
    saveWatchRule(
      db,
      u,
      { name: "大额", kinds: ["large"], channels: ["inbox"] },
      NOW,
    );
    setPerpsFundingAlerts(db, true);
    savePerpsFundingRule(db, u, { channels: ["inbox"] }, NOW);
    expect(listWatchRules(db, u).map((r) => r.kinds)).toEqual([["large"]]);
    expect(getPerpsFundingRule(db, u)?.active).toBe(true);
  });

  it("drops a queued funding notice once the rule table is gone (code from before T28 never sends it)", async () => {
    const u = paidUser();
    setPerpsFundingAlerts(db, true);
    savePerpsFundingRule(db, u, { channels: ["inbox", "telegram"] }, NOW - 100);
    writeTickers(db, [tick(1, "BTC-USD", 0.001)], NOW - 60);
    expect(runPerpsFundingPass(db, NOW).notices).toBe(1);
    db.exec(
      "DROP TRIGGER trg_perps_funding_rules_user_gone; DROP TABLE perps_funding_rules",
    );
    const sent: string[] = [];
    await drainNotificationJobs(db, async (c) => void sent.push(c), NOW + 1);
    expect(sent).toEqual([]);
    expect(db.prepare("SELECT status FROM notification_jobs").get()).toEqual({
      status: "cancelled",
    });
  });

  it("sends a queued funding notice while the rule is on", async () => {
    const u = paidUser();
    setPerpsFundingAlerts(db, true);
    savePerpsFundingRule(db, u, { channels: ["inbox", "telegram"] }, NOW - 100);
    writeTickers(db, [tick(1, "BTC-USD", 0.001)], NOW - 60);
    runPerpsFundingPass(db, NOW);
    const sent: string[] = [];
    await drainNotificationJobs(db, async (c) => void sent.push(c), NOW + 1);
    expect(sent).toEqual(["telegram"]);
  });
});
