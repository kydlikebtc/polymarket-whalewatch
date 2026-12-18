import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "../db";
import {
  listDiscordRoutes,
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
import { beat } from "../heartbeat";
import {
  drainNotificationJobs,
  NOTIFICATION_KINDS,
  WatchRuleInput,
} from "../notifications";
import { DEFAULT_TG_KINDS } from "../tgTargets";
import { grantPlan, upsertUserByTgChat } from "../users";
import {
  getPerpsWhaleRule,
  PerpsWhaleError,
  readPerpsWhaleStatus,
  runPerpsWhalePass,
  savePerpsWhaleRule,
  setPerpsWhaleAlerts,
  WHALE_PER_USER_PASS,
  whaleRuleMatches,
} from "./whaleAlerts";
import { perpsWhaleDiscordEvents } from "./whaleChannel";

// 永续大户动作推送（Y8 / T30）：个人规则、Telegram 那一条、Discord 频道事件、开关和回退。

const NOW = 1_797_600_000;
const GUILD = "123456789012345678";
const CHANNEL = "223456789012345678";
let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
  initializeDiscordSchema(db);
  db.prepare(
    "INSERT INTO perps_instruments (instrument_id, symbol, updated_at) VALUES (1, 'BTC-USDC', ?), (2, 'ETH-USDC', ?)",
  ).run(NOW, NOW);
  vi.stubEnv("DISCORD_GUILD_ID", GUILD);
  vi.stubEnv("PUBLIC_URL", "https://example.com");
});
afterEach(() => {
  db.close();
  vi.unstubAllEnvs();
});

function ev(
  round: number,
  account: string,
  o: {
    inst?: number;
    type?: string;
    side?: "long" | "short";
    usd?: number | null;
  } = {},
) {
  const inst = o.inst ?? 1;
  db.prepare(
    `INSERT INTO perps_events (round, ts, instrument_id, symbol, account, type, side, size_before, size_after, notional, price)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, ?, 100000)`,
  ).run(
    round,
    round + 5,
    inst,
    inst === 1 ? "BTC-USDC" : "ETH-USDC",
    account,
    o.type ?? "open",
    o.side ?? "long",
    o.usd === undefined ? 300_000 : o.usd,
  );
}

function paidUser(chat = "101") {
  const u = upsertUserByTgChat(db, { chatId: chat }, NOW - 10_000);
  grantPlan(db, { id: u.id, plan: "paid", days: 30 }, NOW - 10_000);
  return u.id;
}

const notices = () =>
  (
    db
      .prepare("SELECT event_key FROM user_notifications ORDER BY event_key")
      .all() as { event_key: string }[]
  ).map((r) => r.event_key);

describe("whaleRuleMatches", () => {
  const rule = {
    minUsd: 100_000,
    instruments: [] as string[],
    sides: [] as ("long" | "short")[],
    types: ["open", "close"] as ("open" | "close")[],
  };
  const e = {
    notional: 200_000,
    slug: "btc-usdc",
    side: "long" as const,
    type: "open" as const,
  };
  it("filters by minimum notional, instrument, side and event type", () => {
    expect(whaleRuleMatches(rule, e)).toBe(true);
    expect(whaleRuleMatches(rule, { ...e, notional: 99_999 })).toBe(false);
    expect(whaleRuleMatches(rule, { ...e, notional: null })).toBe(false);
    expect(whaleRuleMatches({ ...rule, instruments: ["eth-usdc"] }, e)).toBe(
      false,
    );
    expect(whaleRuleMatches({ ...rule, instruments: ["btc-usdc"] }, e)).toBe(
      true,
    );
    expect(whaleRuleMatches({ ...rule, sides: ["short"] }, e)).toBe(false);
    expect(whaleRuleMatches({ ...rule, sides: ["long"] }, e)).toBe(true);
    expect(whaleRuleMatches(rule, { ...e, type: "add" as never })).toBe(false);
  });
});

describe("perps_whale rule", () => {
  it("cannot be switched on while the site switch is off, nor by a free user", () => {
    const u = paidUser();
    expect(() =>
      savePerpsWhaleRule(db, u, { channels: ["inbox"] }, NOW),
    ).toThrowError(PerpsWhaleError);
    setPerpsWhaleAlerts(db, true, NOW);
    const free = upsertUserByTgChat(db, { chatId: "202" }, NOW);
    expect(() =>
      savePerpsWhaleRule(db, free.id, { channels: ["inbox"] }, NOW),
    ).toThrow(/会员/);
    const r = savePerpsWhaleRule(
      db,
      u,
      {
        channels: ["inbox"],
        sides: ["long", "long"],
        types: ["close", "open"],
      },
      NOW,
    );
    expect(r).toMatchObject({
      minUsd: 250_000,
      sides: ["long"],
      types: ["open", "close"],
      active: true,
    });
    expect(() =>
      savePerpsWhaleRule(db, u, { channels: ["inbox"], minUsd: 10_000 }, NOW),
    ).toThrow(/设置/);
    // 关掉随时可以，开关关着也行。
    setPerpsWhaleAlerts(db, false, NOW);
    expect(
      savePerpsWhaleRule(db, u, { channels: ["inbox"], active: false }, NOW)
        .active,
    ).toBe(false);
  });
});

describe("runPerpsWhalePass", () => {
  it("sends nothing while the switch is off and never back-fills once it opens", () => {
    const u = paidUser();
    expect(runPerpsWhalePass(db, NOW).result.skipped).toBe("first");
    ev(NOW + 300, "0xa1");
    const off = runPerpsWhalePass(db, NOW + 310);
    expect(off.result.skipped).toBe("switch_off");
    expect(off.telegram).toBeNull();
    setPerpsWhaleAlerts(db, true, NOW + 320);
    savePerpsWhaleRule(db, u, { channels: ["inbox"] }, NOW + 320);
    expect(runPerpsWhalePass(db, NOW + 330).result.skipped).toBe("no_events");
    ev(NOW + 600, "0xa2");
    const on = runPerpsWhalePass(db, NOW + 610);
    expect(on.result).toMatchObject({ events: 1, notices: 1 });
    expect(notices()).toEqual([`perpswhale:${NOW + 600}:1:0xa2`]);
    expect(on.telegram).toContain("BTC-USDC 多头 开仓 $300,000");
    // 同一轮再跑不会重复。
    expect(runPerpsWhalePass(db, NOW + 620).result.skipped).toBe("no_events");
    expect(notices()).toHaveLength(1);
  });

  it("applies each rule's filters and the per-user cap", () => {
    const a = paidUser("101");
    const b = paidUser("102");
    setPerpsWhaleAlerts(db, true, NOW - 100);
    runPerpsWhalePass(db, NOW - 50);
    savePerpsWhaleRule(
      db,
      a,
      { channels: ["inbox"], minUsd: 50_000, instruments: ["ETH-USDC"] },
      NOW - 10,
    );
    savePerpsWhaleRule(
      db,
      b,
      {
        channels: ["inbox"],
        minUsd: 50_000,
        types: ["close"],
        sides: ["short"],
      },
      NOW - 10,
    );
    const R = NOW + 300;
    for (let i = 0; i < WHALE_PER_USER_PASS + 3; i++)
      ev(R, `0xe${i}`, { inst: 2, usd: 60_000 + i });
    ev(R, "0xc1", { type: "close", side: "short", usd: 70_000 });
    ev(R, "0xc2", { type: "close", side: "long", usd: 70_000 });
    const r = runPerpsWhalePass(db, R + 10).result;
    expect(r.matched).toBe(WHALE_PER_USER_PASS + 3 + 1);
    expect(r.capped).toBe(3);
    expect(r.notices).toBe(WHALE_PER_USER_PASS + 1);
    const byUser = db
      .prepare(
        "SELECT owner_user_id AS u, COUNT(*) AS n FROM user_notifications GROUP BY owner_user_id ORDER BY u",
      )
      .all();
    expect(byUser).toEqual([
      { u: a, n: WHALE_PER_USER_PASS },
      { u: b, n: 1 },
    ]);
    // 名义价值大的先：被丢掉的是最小的三条。
    expect(notices()).not.toContain(`perpswhale:${R}:2:0xe0`);
    expect(notices()).toContain(`perpswhale:${R}:2:0xe12`);
    // 都不到 $250k，Telegram 不发。
    expect(runPerpsWhalePass(db, R + 20).telegram).toBeNull();
    expect(readPerpsWhaleStatus(db, R + 30)).toMatchObject({
      open: true,
      rules: 2,
      users: 2,
    });
  });

  it("puts the 10 largest events of at least $250k in the Telegram message", () => {
    setPerpsWhaleAlerts(db, true, NOW - 100);
    runPerpsWhalePass(db, NOW - 50);
    for (let i = 0; i < 12; i++) ev(NOW + 300, `0xb${i}`, { usd: 300_000 + i });
    ev(NOW + 300, "0xsmall", { usd: 249_999 });
    const p = runPerpsWhalePass(db, NOW + 310);
    expect(p.result.channelEvents).toBe(10);
    expect(p.telegram).toContain("永续大户动作（10 条）");
    expect(p.telegram).not.toContain("0xsmall");
    expect(p.telegram).toContain("https://example.com/perps/flow");
    expect(DEFAULT_TG_KINDS.perps_whale).toBe(false);
  });
});

describe("rollback safety and the switch", () => {
  it("leaves the watch-rule kinds alone", () => {
    expect(NOTIFICATION_KINDS as readonly string[]).not.toContain(
      "perps_whale",
    );
    expect(
      WatchRuleInput.safeParse({
        name: "x",
        kinds: ["perps_whale"],
        channels: ["inbox"],
      }).success,
    ).toBe(false);
  });

  it("drops queued notices once the switch is off or the rule table is gone", async () => {
    const u = paidUser();
    setPerpsWhaleAlerts(db, true, NOW - 100);
    runPerpsWhalePass(db, NOW - 50);
    savePerpsWhaleRule(db, u, { channels: ["inbox", "telegram"] }, NOW - 10);
    ev(NOW + 300, "0xa1");
    ev(NOW + 300, "0xa2", { inst: 2 });
    expect(runPerpsWhalePass(db, NOW + 310).result.notices).toBe(2);
    setPerpsWhaleAlerts(db, false, NOW + 311);
    const sent: string[] = [];
    await drainNotificationJobs(db, async (c) => void sent.push(c), NOW + 312);
    expect(sent).toEqual([]);
    setPerpsWhaleAlerts(db, true, NOW + 313);
    ev(NOW + 600, "0xa3");
    runPerpsWhalePass(db, NOW + 610);
    db.exec(
      "DROP TRIGGER trg_perps_whale_rules_user_gone; DROP TABLE perps_whale_rules",
    );
    await drainNotificationJobs(db, async (c) => void sent.push(c), NOW + 612);
    expect(sent).toEqual([]);
    expect(getPerpsWhaleRule).toBeTypeOf("function");
  });

  it("lists Discord events only while the switch is on and only after it opened", () => {
    ev(NOW + 300, "0xa1");
    expect(perpsWhaleDiscordEvents(db, NOW, NOW + 400)).toEqual([]);
    setPerpsWhaleAlerts(db, true, NOW + 500);
    ev(NOW + 600, "0xa2", { usd: 1_000_000 });
    ev(NOW + 600, "0xa3", { usd: 100_000 });
    const list = listDiscordEvents(db, NOW, NOW + 700).filter(
      (e) => e.kind === "perps_whale",
    );
    expect(list.map((e) => e.eventKey)).toEqual([
      `perps_whale:${NOW + 600}:1:0xa2`,
    ]);
    expect(list[0]).toMatchObject({
      usd: 1_000_000,
      url: "https://example.com/perps/flow?account=0xa2",
    });
    expect(list[0].content).toContain("不是交易建议");
    setPerpsWhaleAlerts(db, false, NOW + 701);
    expect(
      listDiscordEvents(db, NOW, NOW + 702).filter(
        (e) => e.kind === "perps_whale",
      ),
    ).toEqual([]);
  });

  it("an unknown Discord route kind is skipped, not an error (what code from before T30 does with a perps_whale route)", () => {
    setDiscordSettings(db, { enabled: true });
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
    upsertDiscordRoute(db, { targetId: target, kind: "large" }, NOW - 1000);
    db.prepare(
      "INSERT INTO discord_routes (target_id, kind, enabled, created_at) VALUES (?, 'kind_from_the_future', 1, ?)",
    ).run(target, NOW - 1000);
    expect(listDiscordRoutes(db).map((r) => r.kind)).toEqual([
      "large",
      "kind_from_the_future",
    ]);
    const base = {
      emittedAt: NOW,
      title: "t",
      content: "c",
      url: null,
      conditionId: null,
      wallets: [],
      category: null,
      usd: 1_000_000,
      walletCount: null,
      strategyId: null,
    };
    expect(
      enqueueDiscordEvents(
        db,
        [
          { ...base, eventKey: "large:1", kind: "large" },
          { ...base, eventKey: "perps_whale:1", kind: "perps_whale" },
        ],
        NOW,
      ),
    ).toBe(1);
    expect(db.prepare("SELECT kind FROM discord_jobs").all()).toEqual([
      { kind: "large" },
    ]);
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
      { targetId: target, kind: "perps_whale" },
      NOW - 1000,
    );
    setPerpsWhaleAlerts(db, true, NOW);
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      return new Response(JSON.stringify({ id: "923456789012345678" }), {
        status: 200,
      });
    }) as unknown as typeof fetch;
    ev(NOW + 300, "0xa1");
    expect(
      enqueueDiscordEvents(
        db,
        perpsWhaleDiscordEvents(db, NOW, NOW + 400),
        NOW + 400,
      ),
    ).toBe(1);
    await processDiscordDeliveries(db, { nowSec: NOW + 401, fetchFn });
    expect(calls).toBe(1);
    ev(NOW + 600, "0xa2");
    expect(
      enqueueDiscordEvents(
        db,
        perpsWhaleDiscordEvents(db, NOW + 500, NOW + 700),
        NOW + 700,
      ),
    ).toBe(1);
    setPerpsWhaleAlerts(db, false, NOW + 701);
    await processDiscordDeliveries(db, { nowSec: NOW + 702, fetchFn });
    expect(calls).toBe(1);
  });
});
