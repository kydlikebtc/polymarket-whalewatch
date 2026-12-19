import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "../db";
import {
  setDiscordSettings,
  upsertDiscordRoute,
  upsertDiscordTarget,
} from "../discordConfig";
import {
  enqueueDiscordEvents,
  processDiscordDeliveries,
} from "../discordDelivery";
import { listDiscordEvents } from "../discordEvents";
import { initializeDiscordSchema } from "../discordSchema";
import { GATES, type GateCtx } from "../gateDaily";
import { beat } from "../heartbeat";
import {
  drainNotificationJobs,
  NOTIFICATION_KINDS,
  WatchRuleInput,
} from "../notifications";
import { DEFAULT_TG_KINDS } from "../tgTargets";
import { grantPlan, upsertUserByTgChat } from "../users";
import {
  dryRunLiq,
  getPerpsLiqRule,
  LIQ_PER_USER_PASS,
  liqRuleMatches,
  PerpsLiqError,
  readLiqThresholds,
  readPerpsLiqStatus,
  runPerpsLiqPass,
  savePerpsLiqRule,
  setLiqThresholds,
  setPerpsLiqAlerts,
} from "./liqAlerts";
import { perpsLiqDiscordEvents } from "./liqChannel";
import { initializePerpsSchema, pruneTrades } from "./store";
import { writeTrades, type PerpsTrade } from "./trades";

// 永续爆仓提醒（Z7）：游标和开关、频道两条规则和冷却、个人规则、门槛、试算、Discord 和回退。

const NOW = 1_797_595_200; // 2026-12-18 12:00:00 UTC
const GUILD = "123456789012345678";
const CHANNEL = "223456789012345678";
let db: DB;
let nextId = 1;
beforeEach(() => {
  db = openDb(":memory:");
  initializeDiscordSchema(db);
  db.prepare(
    "INSERT INTO perps_instruments (instrument_id, symbol, display_symbol, updated_at) VALUES (6, 'BTC-USD', 'BTC', ?), (7, 'ETH-USD', 'ETH', ?)",
  ).run(NOW, NOW);
  vi.stubEnv("DISCORD_GUILD_ID", GUILD);
  vi.stubEnv("PUBLIC_URL", "https://example.com");
});
afterEach(() => {
  db.close();
  vi.unstubAllEnvs();
});

/** 一笔爆仓：成交在 ts（秒），seen 那一轮读到。 */
function liq(
  ts: number,
  usd: number,
  seen: number,
  o: { inst?: number; side?: "long" | "short"; ms?: number } = {},
): number {
  const id = nextId++;
  const side = o.side ?? "long";
  db.prepare(
    `INSERT INTO perps_liquidations (trade_id, instrument_id, ts, ts_ms, side, liq_side, price, quantity, notional, mark, method, seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'backstop', ?)`,
  ).run(
    id,
    o.inst ?? 6,
    ts,
    ts * 1000 + (o.ms ?? 0),
    side === "long" ? "short" : "long",
    side,
    side === "long" ? 99 : 101,
    usd / 100,
    usd,
    100,
    seen,
  );
  return id;
}

/** 一串：从 start 起每 30 秒一笔 each，共 n 笔。 */
function burst(
  start: number,
  n: number,
  each: number,
  seen: number,
  o: { inst?: number; side?: "long" | "short" } = {},
): number[] {
  return Array.from({ length: n }, (_, i) =>
    liq(start + i * 30, each, seen, o),
  );
}

function paidUser(chat = "101") {
  const u = upsertUserByTgChat(db, { chatId: chat }, NOW - 100_000);
  grantPlan(db, { id: u.id, plan: "paid", days: 30 }, NOW - 100_000);
  return u.id;
}

const notices = () =>
  (
    db
      .prepare(
        "SELECT owner_user_id AS u, event_key AS k, emitted_at AS t FROM user_notifications ORDER BY id",
      )
      .all() as { u: number; k: string; t: number }[]
  ).map((r) => `${r.u}:${r.k}`);
const channelRows = () =>
  db
    .prepare(
      "SELECT instrument_id AS i, liq_side AS s, rule, ts, string_usd AS usd, string_count AS n FROM perps_liq_alerts ORDER BY id",
    )
    .all();

describe("seen_at and the schema", () => {
  it("writeTrades stamps the round on each liquidation; a pre-Z7 table gets the column and its old rows never count", () => {
    const t: PerpsTrade = {
      tradeId: 900,
      instrumentId: 6,
      tsMs: (NOW - 10) * 1000,
      side: "short",
      price: 99,
      quantity: 3000,
      notional: 297_000,
      settlement: false,
      liq: { mark: 100, method: "backstop" },
    };
    db.transaction(() => writeTrades(db, [t], NOW))();
    expect(db.prepare("SELECT seen_at FROM perps_liquidations").get()).toEqual({
      seen_at: NOW,
    });

    const old = openDb(":memory:");
    try {
      old.exec(
        "DROP INDEX IF EXISTS idx_perps_liquidations_seen; DROP TABLE perps_liquidations; CREATE TABLE perps_liquidations (trade_id INTEGER PRIMARY KEY, instrument_id INTEGER NOT NULL, ts INTEGER NOT NULL, ts_ms INTEGER NOT NULL, side TEXT NOT NULL, liq_side TEXT NOT NULL, price REAL NOT NULL, quantity REAL NOT NULL, notional REAL NOT NULL, mark REAL, method TEXT)",
      );
      old
        .prepare(
          "INSERT INTO perps_liquidations VALUES (1, 6, ?, ?, 'short', 'long', 99, 5000, 495000, 100, 'backstop')",
        )
        .run(NOW, NOW * 1000);
      initializePerpsSchema(old);
      expect(
        (
          old.prepare("PRAGMA table_info(perps_liquidations)").all() as {
            name: string;
          }[]
        ).map((c) => c.name),
      ).toContain("seen_at");
      setPerpsLiqAlerts(old, true, NOW - 100);
      expect(runPerpsLiqPass(old, NOW).result.skipped).toBe("first");
      expect(runPerpsLiqPass(old, NOW + 1).result.skipped).toBe("no_fresh");
      expect(
        old.prepare("SELECT COUNT(*) AS n FROM perps_liq_alerts").get(),
      ).toEqual({ n: 0 });
    } finally {
      old.close();
    }
  });
});

describe("runPerpsLiqPass and the switch", () => {
  it("first run only sets the cursor; with the switch off it moves the cursor and sends nothing", () => {
    burst(NOW - 600, 5, 100_000, NOW - 500);
    expect(runPerpsLiqPass(db, NOW - 400).result.skipped).toBe("first");
    burst(NOW - 300, 5, 100_000, NOW - 200);
    const off = runPerpsLiqPass(db, NOW - 190);
    expect(off.result.skipped).toBe("switch_off");
    expect(off.telegram).toBeNull();
    expect(channelRows()).toEqual([]);
    // 打开以后不补：开之前读到的、开之前成交的都不推。
    setPerpsLiqAlerts(db, true, NOW);
    expect(runPerpsLiqPass(db, NOW + 5).result.skipped).toBe("no_fresh");
    burst(NOW - 130, 4, 100_000, NOW + 120);
    const late = runPerpsLiqPass(db, NOW + 125);
    expect(late.result).toMatchObject({ skipped: "no_fresh" });
    expect(channelRows()).toEqual([]);
  });

  it("with the switch on: records a run of ≥ $250k, sends one Telegram message, then waits for new rows", () => {
    setPerpsLiqAlerts(db, true, NOW);
    runPerpsLiqPass(db, NOW);
    burst(NOW + 10, 3, 100_000, NOW + 120);
    liq(NOW + 20, 50_000, NOW + 120, { inst: 7, side: "short" });
    const p = runPerpsLiqPass(db, NOW + 125);
    expect(p.result).toMatchObject({
      skipped: null,
      fresh: 4,
      groups: 2,
      channelFires: 1,
      channelCapped: 0,
    });
    expect(channelRows()).toEqual([
      { i: 6, s: "long", rule: "burst", ts: NOW + 70, usd: 300_000, n: 3 },
    ]);
    expect(p.telegram).toBe(
      [
        "💥 永续爆仓（1 串）",
        "• BTC 多头被强平 $300,000 · 3 笔 · 12:00–12:01 UTC · 成交价 99 · 标记价 100",
        "上游标出的爆仓（只有保险基金接管的那部分，是下限）；同一品种同一方向相隔 60 秒以内的连成一串。只陈述读数，不是交易建议。",
        "https://example.com/perps/liquidations",
      ].join("\n"),
    );
    expect(runPerpsLiqPass(db, NOW + 130).result.skipped).toBe("no_fresh");
    expect(DEFAULT_TG_KINDS.perps_liquidation).toBe(false);
  });

  it("keeps 15 minutes of cooldown per instrument and side across rounds", () => {
    setPerpsLiqAlerts(db, true, NOW);
    runPerpsLiqPass(db, NOW);
    burst(NOW + 10, 3, 100_000, NOW + 120);
    expect(runPerpsLiqPass(db, NOW + 125).result.channelFires).toBe(1);
    // 同一串接着爆（每 30 秒一笔），下一轮读到：冷却里不发。
    burst(NOW + 100, 3, 100_000, NOW + 240);
    expect(runPerpsLiqPass(db, NOW + 245).result.channelFires).toBe(0);
    // 另一边、另一个品种不受影响。
    burst(NOW + 200, 3, 100_000, NOW + 360, { side: "short" });
    burst(NOW + 200, 3, 100_000, NOW + 360, { inst: 7 });
    expect(runPerpsLiqPass(db, NOW + 365).result.channelFires).toBe(2);
    // 一串连着爆到 16 分钟后：再发一条，合计写整串（一小时以内的都算）。
    for (let t = NOW + 190; t <= NOW + 1000; t += 30)
      liq(t, 20_000, NOW + 1080);
    const again = runPerpsLiqPass(db, NOW + 1085);
    expect(again.result.channelFires).toBe(1);
    const last = channelRows().at(-1) as { ts: number; usd: number; n: number };
    expect(last.ts).toBeGreaterThanOrEqual(NOW + 70 + 900);
    expect(last.n).toBe(6 + 28);
    expect(last.usd).toBe(600_000 + 28 * 20_000);
  });

  it("fires on 5 minutes of total, and the thresholds change from /manage", () => {
    setPerpsLiqAlerts(db, true, NOW);
    runPerpsLiqPass(db, NOW);
    // 每 65 秒一笔 $240k：每笔自成一串、都不够 $250k；第四笔时 5 分钟合计 $960k，第五笔到 $1.2M。
    for (let i = 0; i < 5; i++) liq(NOW + i * 65, 240_000, NOW + 400);
    const p = runPerpsLiqPass(db, NOW + 405);
    expect(channelRows()).toEqual([
      { i: 6, s: "long", rule: "window", ts: NOW + 260, usd: 240_000, n: 1 },
    ]);
    expect(p.telegram).toContain("5 分钟内合计 $1,200,000");

    expect(() => setLiqThresholds(db, { burstUsd: 10 })).toThrow(PerpsLiqError);
    expect(setLiqThresholds(db, { burstUsd: 200_000 })).toEqual({
      burstUsd: 200_000,
      windowUsd: 1_000_000,
    });
    expect(readLiqThresholds(db).burstUsd).toBe(200_000);
    expect(
      db
        .prepare(
          "SELECT key, from_value, to_value FROM switch_log WHERE key LIKE 'perps_liq_%' ORDER BY id",
        )
        .all(),
    ).toEqual([
      { key: "perps_liq_alerts", from_value: "关", to_value: "开" },
      { key: "perps_liq_burst_usd", from_value: "250000", to_value: "200000" },
    ]);
    burst(NOW + 2000, 2, 100_000, NOW + 2100, { inst: 7 });
    expect(runPerpsLiqPass(db, NOW + 2105).result.channelFires).toBe(1);
  });

  it("caps the channel at 10 a round, largest first", () => {
    setPerpsLiqAlerts(db, true, NOW);
    runPerpsLiqPass(db, NOW);
    const ids = Array.from({ length: 12 }, (_, i) => 100 + i);
    for (const i of ids) {
      db.prepare(
        "INSERT INTO perps_instruments (instrument_id, symbol, updated_at) VALUES (?, ?, ?)",
      ).run(i, `X${i}-USD`, NOW);
      liq(NOW + 10, 300_000 + i, NOW + 120, { inst: i });
    }
    const p = runPerpsLiqPass(db, NOW + 125);
    expect(p.result).toMatchObject({ channelFires: 10, channelCapped: 2 });
    expect(p.telegram).toContain("永续爆仓（10 串）");
    expect(p.telegram).not.toContain("X100-USD ");
    expect(p.telegram).toContain("X111-USD 多头被强平 $300,111");
  });
});

describe("personal rules", () => {
  it("needs the site switch, a paid plan and a valid rule", () => {
    const u = paidUser();
    expect(() => savePerpsLiqRule(db, u, { channels: ["inbox"] }, NOW)).toThrow(
      /还没开放/,
    );
    setPerpsLiqAlerts(db, true, NOW);
    const free = upsertUserByTgChat(db, { chatId: "202" }, NOW);
    expect(() =>
      savePerpsLiqRule(db, free.id, { channels: ["inbox"] }, NOW),
    ).toThrow(/会员/);
    expect(() =>
      savePerpsLiqRule(db, u, { channels: ["inbox"], minUsd: 10_000 }, NOW),
    ).toThrow(/设置/);
    expect(() =>
      savePerpsLiqRule(db, u, { channels: ["discord"] }, NOW),
    ).toThrow(/Discord/);
    expect(
      savePerpsLiqRule(
        db,
        u,
        {
          channels: ["inbox"],
          instruments: ["BTC-USD"],
          sides: ["short", "short"],
        },
        NOW,
      ),
    ).toMatchObject({
      minUsd: 250_000,
      instruments: ["btc-usd"],
      sides: ["short"],
      channels: ["inbox"],
      active: true,
      startsAt: NOW,
    });
    setPerpsLiqAlerts(db, false, NOW);
    expect(
      savePerpsLiqRule(db, u, { channels: ["inbox"], active: false }, NOW)
        .active,
    ).toBe(false);
    expect(
      liqRuleMatches(
        { instruments: [], sides: [] },
        { slug: "eth-usd", side: "long" },
      ),
    ).toBe(true);
    expect(
      liqRuleMatches(
        { instruments: ["btc-usd"], sides: [] },
        { slug: "eth-usd", side: "long" },
      ),
    ).toBe(false);
    expect(
      liqRuleMatches(
        { instruments: [], sides: ["short"] },
        { slug: "eth-usd", side: "long" },
      ),
    ).toBe(false);
  });

  it("each user gets only the instruments, sides and amount they chose, with their own cooldown", () => {
    const a = paidUser("101");
    const b = paidUser("102");
    setPerpsLiqAlerts(db, true, NOW - 100);
    runPerpsLiqPass(db, NOW - 100);
    savePerpsLiqRule(
      db,
      a,
      { channels: ["inbox"], instruments: ["eth-usd"], minUsd: 100_000 },
      NOW - 50,
    );
    savePerpsLiqRule(
      db,
      b,
      { channels: ["inbox"], sides: ["short"], minUsd: 1_000_000 },
      NOW - 50,
    );
    const btc = burst(NOW + 10, 3, 100_000, NOW + 120);
    const eth = burst(NOW + 10, 2, 60_000, NOW + 120, { inst: 7 });
    const ethShort = burst(NOW + 10, 2, 600_000, NOW + 120, {
      inst: 7,
      side: "short",
    });
    const p = runPerpsLiqPass(db, NOW + 125);
    expect(p.result).toMatchObject({ rules: 2, matched: 3, notices: 3 });
    expect(notices()).toEqual([
      // 合计大的先。
      `${a}:perpsliq:7:short:${ethShort[0]}`,
      `${a}:perpsliq:7:long:${eth[1]}`,
      `${b}:perpsliq:7:short:${ethShort[1]}`,
    ]);
    expect(notices().some((n) => n.includes(`:${btc[2]}`))).toBe(false);
    // 频道照常（BTC 和 ETH 空头两串过 $250k）。
    expect(p.result.channelFires).toBe(2);
    // 自己的冷却：同一串接着爆，下一轮不再提醒同一个人。
    burst(NOW + 70, 2, 600_000, NOW + 240, { inst: 7, side: "short" });
    const q = runPerpsLiqPass(db, NOW + 245);
    expect(q.result.notices).toBe(0);
    const content = (
      db.prepare("SELECT event_json FROM user_notifications LIMIT 1").get() as {
        event_json: string;
      }
    ).event_json;
    expect(JSON.parse(content)).toMatchObject({
      kind: "perps_liquidation",
      title: "永续爆仓：ETH 空头 $1,200,000",
      url: "https://example.com/perps/liquidations?instrument=eth-usd",
      usd: 1_200_000,
    });
  });

  it("skips liquidations traded before the rule was saved, and caps each user at 10 a round", () => {
    const u = paidUser();
    setPerpsLiqAlerts(db, true, NOW - 100);
    runPerpsLiqPass(db, NOW - 100);
    savePerpsLiqRule(db, u, { channels: ["inbox"], minUsd: 50_000 }, NOW + 15);
    // 存之前成交的只当上下文：BTC 这一串在 NOW+15 之后那一笔才够格。
    const before = burst(NOW, 2, 40_000, NOW + 120);
    const ids = Array.from(
      { length: LIQ_PER_USER_PASS + 2 },
      (_, i) => 200 + i,
    );
    for (const i of ids) {
      db.prepare(
        "INSERT INTO perps_instruments (instrument_id, symbol, updated_at) VALUES (?, ?, ?)",
      ).run(i, `Y${i}-USD`, NOW);
      liq(NOW + 60, 60_000 + i, NOW + 120, { inst: i });
    }
    const p = runPerpsLiqPass(db, NOW + 125);
    expect(p.result.matched).toBe(LIQ_PER_USER_PASS + 2 + 1);
    expect(p.result.capped).toBe(3);
    expect(p.result.notices).toBe(LIQ_PER_USER_PASS);
    expect(notices().some((n) => n.endsWith(`:${before[0]}`))).toBe(false);
    expect(notices()[0]).toBe(`${u}:perpsliq:6:long:${before[1]}`);
    // 最小的那几条被丢掉。
    expect(notices().some((n) => n.includes("perpsliq:200:"))).toBe(false);
  });
});

describe("rollback safety, Discord and the switch", () => {
  it("leaves the watch-rule kinds alone", () => {
    expect(NOTIFICATION_KINDS as readonly string[]).not.toContain(
      "perps_liquidation",
    );
    expect(
      WatchRuleInput.safeParse({
        name: "x",
        kinds: ["perps_liquidation"],
        channels: ["inbox"],
      }).success,
    ).toBe(false);
  });

  it("drops queued notices once the switch is off or the rule is gone", async () => {
    const u = paidUser();
    setPerpsLiqAlerts(db, true, NOW - 100);
    runPerpsLiqPass(db, NOW - 100);
    savePerpsLiqRule(db, u, { channels: ["inbox", "telegram"] }, NOW - 50);
    burst(NOW + 10, 3, 100_000, NOW + 120);
    expect(runPerpsLiqPass(db, NOW + 125).result.notices).toBe(1);
    setPerpsLiqAlerts(db, false, NOW + 126);
    const sent: string[] = [];
    await drainNotificationJobs(db, async (c) => void sent.push(c), NOW + 127);
    expect(sent).toEqual([]);
    setPerpsLiqAlerts(db, true, NOW + 128);
    burst(NOW + 2000, 3, 100_000, NOW + 2100);
    expect(runPerpsLiqPass(db, NOW + 2105).result.notices).toBe(1);
    db.prepare("DELETE FROM perps_liq_rules").run();
    await drainNotificationJobs(db, async (c) => void sent.push(c), NOW + 2106);
    expect(sent).toEqual([]);
    expect(getPerpsLiqRule(db, u)).toBeNull();
  });

  it("lists Discord events from the channel record only while the switch is on", () => {
    setPerpsLiqAlerts(db, true, NOW);
    runPerpsLiqPass(db, NOW);
    burst(NOW + 10, 3, 100_000, NOW + 120);
    runPerpsLiqPass(db, NOW + 125);
    const list = listDiscordEvents(db, NOW, NOW + 200).filter(
      (e) => e.kind === "perps_liquidation",
    );
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      emittedAt: NOW + 125,
      usd: 300_000,
      url: "https://example.com/perps/liquidations?instrument=btc-usd",
      title: "永续爆仓：BTC 多头",
    });
    expect(list[0].eventKey).toMatch(/^perps_liquidation:\d+$/);
    expect(list[0].content).toContain("不是交易建议");
    setPerpsLiqAlerts(db, false, NOW + 201);
    expect(perpsLiqDiscordEvents(db, NOW, NOW + 202)).toEqual([]);
  });

  it("does not deliver a queued Discord job after the switch is turned off", async () => {
    setDiscordSettings(db, { enabled: true });
    vi.stubEnv("DISCORD_BOT_TOKEN", "never-print-this-token");
    vi.stubEnv("DISCORD_APPLICATION_ID", "323456789012345678");
    beat(db, "alert", NOW + 400);
    const target = upsertDiscordTarget(
      db,
      {
        label: "Signals",
        guildId: GUILD,
        channelId: CHANNEL,
        audience: "member",
      },
      NOW - 1000,
    );
    upsertDiscordRoute(
      db,
      { targetId: target, kind: "perps_liquidation" },
      NOW - 1000,
    );
    setPerpsLiqAlerts(db, true, NOW);
    runPerpsLiqPass(db, NOW);
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      return new Response(JSON.stringify({ id: "923456789012345678" }), {
        status: 200,
      });
    }) as unknown as typeof fetch;
    burst(NOW + 10, 3, 100_000, NOW + 120);
    runPerpsLiqPass(db, NOW + 125);
    expect(
      enqueueDiscordEvents(
        db,
        perpsLiqDiscordEvents(db, NOW, NOW + 400),
        NOW + 400,
      ),
    ).toBe(1);
    await processDiscordDeliveries(db, { nowSec: NOW + 401, fetchFn });
    expect(calls).toBe(1);
    burst(NOW + 2000, 3, 100_000, NOW + 2100);
    runPerpsLiqPass(db, NOW + 2105);
    expect(
      enqueueDiscordEvents(
        db,
        perpsLiqDiscordEvents(db, NOW + 500, NOW + 2200),
        NOW + 2200,
      ),
    ).toBe(1);
    setPerpsLiqAlerts(db, false, NOW + 2201);
    beat(db, "alert", NOW + 2201);
    await processDiscordDeliveries(db, { nowSec: NOW + 2202, fetchFn });
    expect(calls).toBe(1);
  });
});

describe("dry run, status, gate and pruning", () => {
  it("counts what the thresholds would have sent over 7 days and reads the gate", () => {
    const gate = GATES.find((g) => g.id === "perps_liq_alerts")!;
    const ctx = (nowSec: number): GateCtx => ({
      db,
      nowSec,
      env: {},
      memo: new Map(),
    });
    expect(gate.manual).toBe(true);
    expect(gate.read(ctx(NOW)).verdict).toBe("thin");
    db.prepare(
      "INSERT INTO perps_trade_hour (instrument_id, hour, trades) VALUES (6, ?, 1)",
    ).run(NOW - 3 * 86_400);
    const wait = gate.read(ctx(NOW));
    expect(wait).toMatchObject({ verdict: "wait", state: "off", waitDays: 4 });
    burst(NOW - 5 * 3600, 3, 100_000, NOW - 5 * 3600);
    burst(NOW - 2 * 3600, 2, 100_000, NOW - 2 * 3600, { side: "short" });
    burst(NOW - 8 * 86_400, 3, 100_000, NOW - 8 * 86_400);
    const d = dryRunLiq(db, NOW, readLiqThresholds(db));
    expect(d).toMatchObject({
      days: 7,
      liqs: 5,
      usd: 500_000,
      alerts: 1,
      burst: 1,
      window: 0,
    });
    expect(d.top[0]).toMatchObject({
      display: "BTC",
      side: "long",
      stringUsd: 300_000,
    });
    db.prepare(
      "INSERT INTO perps_trade_hour (instrument_id, hour, trades) VALUES (6, ?, 1)",
    ).run(NOW - 9 * 86_400);
    const ready = gate.read(ctx(NOW));
    expect(ready.verdict).toBe("ready");
    expect(ready.text).toContain("成交流水攒了 9 天");
    expect(ready.text).toContain("会发 1 条");
    const s = readPerpsLiqStatus(db, NOW);
    expect(s).toMatchObject({
      open: false,
      onAt: null,
      thresholds: { burstUsd: 250_000, windowUsd: 1_000_000 },
      rules: 0,
      users: 0,
      lastRun: null,
      recent: [],
      data: { since: NOW - 9 * 86_400, days: 9 },
    });
  });

  it("prunes channel alerts after 90 days with the other trade rows", () => {
    db.prepare(
      `INSERT INTO perps_liq_alerts (created_at, instrument_id, liq_side, rule, trade_id, ts, fire_usd, string_usd, string_count, string_from, string_to, price_low, price_high, mark, window_usd)
       VALUES (?, 6, 'long', 'burst', 1, ?, 1, 1, 1, ?, ?, 1, 1, 1, 1), (?, 6, 'long', 'burst', 2, ?, 1, 1, 1, ?, ?, 1, 1, 1, 1)`,
    ).run(
      NOW - 91 * 86_400,
      NOW - 91 * 86_400,
      NOW - 91 * 86_400,
      NOW - 91 * 86_400,
      NOW - 89 * 86_400,
      NOW - 89 * 86_400,
      NOW - 89 * 86_400,
      NOW - 89 * 86_400,
    );
    expect(pruneTrades(db, NOW)).toBe(1);
    expect(db.prepare("SELECT trade_id FROM perps_liq_alerts").all()).toEqual([
      { trade_id: 2 },
    ]);
  });
});
