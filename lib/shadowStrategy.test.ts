import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildAdminSignalOverview } from "./adminOverview";
import { buildApiDocsStatus } from "./apiDocsStatus";
import { openDb, type DB } from "./db";
import {
  setDiscordSettings,
  upsertDiscordRoute,
  upsertDiscordTarget,
} from "./discordConfig";
import {
  enqueueDiscordEvents,
  processDiscordDeliveries,
  runDiscordCycle,
} from "./discordDelivery";
import { listDiscordEvents } from "./discordEvents";
import { initializeDiscordSchema } from "./discordSchema";
import { DEFAULT_FOLLOW_DISPLAY } from "./followDisplaySettings";
import { toPublicFollowStrategies } from "./followPublicView";
import { beat } from "./heartbeat";
import { listAvailableStrategies } from "./meSubscription";
import {
  drainNotificationJobs,
  enqueueNotifications,
  initializeNotificationsSchema,
  saveWatchRule,
} from "./notifications";
import { buildParamsSnapshot, computeParamsDigest } from "./paramsDigest";
import { buildRecordFeed } from "./recordFeed";
import { isShadowParams, pushableSql, shadowSql } from "./shadowStrategy";
import { buildSignalCatalog } from "./signalCatalog";
import { runDeliveryCycle } from "./signalDelivery";
import { strategyCode } from "./strategyCodes";
import { buildStrategyFeed } from "./strategyFeed";
import { recordStrategySignal } from "./strategySignals";
import { grantPlan, upsertUserByTgChat } from "./users";
import { buildWeeklyReport } from "./xWeekly";

// 影子档(拆单聚合 P23,验收 3):影子档不推送。管理接口打开推送答 400(见
// app/api/admin/signals/route.test.ts);这里是第二道闸 —— 手工把 push_enabled 改成 1 的库,
// 每个推送和公开信号的出口也一条不发,/record、公开的 /follow、周报、参数指纹里都没有它。
// 每条用例都放一个照常推送的「巨鲸」档做对照:同一个出口,普通档照发,影子档不发。

const SHADOW = "巨鲸（合单影子）";
const NORMAL = "巨鲸";
const NOW = 1_792_000_000;

const idOf = (db: DB, name: string): number =>
  (
    db.prepare("SELECT id FROM follow_strategies WHERE name = ?").get(name) as {
      id: number;
    }
  ).id;

/** 手工把开关改成 1(绕过管理接口,模拟手改过的库)。 */
const forcePush = (db: DB, name: string): number => {
  const id = idOf(db, name);
  db.prepare("UPDATE follow_strategies SET push_enabled = 1 WHERE id = ?").run(
    id,
  );
  return id;
};

/** 两档在同一个市场同一个方向各有一条信号(投递会把同市场同方向的多档合成一条消息)。 */
const seedPair = (
  db: DB,
  emittedAt: number,
): {
  shadowId: number;
  normalId: number;
  shadowSig: number;
  normalSig: number;
} => {
  const shadowId = forcePush(db, SHADOW);
  const normalId = forcePush(db, NORMAL);
  const sig = (strategyId: number): number => {
    const id = recordStrategySignal(db, {
      strategyId,
      positionId: null,
      conditionId: "c1",
      outcome: "Yes",
      outcomeIndex: 0,
      asset: "tok",
      title: "Shadow test market",
      slug: "s",
      eventSlug: "e",
      formationTs: emittedAt - 60,
      referencePrice: 0.4,
      walletCount: 1,
      totalNetUsd: 60_000,
      entryPrice: 0.41,
      sizeUsd: 500,
      emittedAt,
    });
    if (id == null) throw new Error("seedPair: UNIQUE 命中");
    return id;
  };
  return {
    shadowId,
    normalId,
    shadowSig: sig(shadowId),
    normalSig: sig(normalId),
  };
};

const settle = (db: DB, signalId: number, ts: number): void => {
  db.prepare(
    "UPDATE strategy_signals SET settled = 1, settled_ts = ?, exit_price = 1, won = 1, realized_pnl = 900 WHERE id = ?",
  ).run(ts, signalId);
};

describe("isShadowParams / shadowSql:只有明确写成 true 才是影子档", () => {
  const cases: [string | null, boolean][] = [
    [null, false],
    ["", false],
    ["{", false],
    ["null", false],
    ["true", false],
    ["[true]", false],
    ['"shadow"', false],
    ["{}", false],
    ['{"shadow":true}', true],
    [
      '{"source":"heavy_order","minOrderUsd":50000,"sizeUsd":500,"shadow":true}',
      true,
    ],
    ['{"shadow":false}', false],
    ['{"shadow":1}', false],
    ['{"shadow":"true"}', false],
    ['{"shadow":null}', false],
    ['{"SHADOW":true}', false],
    ['{"a":{"shadow":true}}', false],
  ];

  it("JS 判据", () => {
    for (const [raw, want] of cases) {
      expect([raw, isShadowParams(raw)]).toEqual([raw, want]);
    }
    expect(isShadowParams(undefined)).toBe(false);
  });

  it("SQL 判据和 JS 判据逐条一致,而且从不是 NULL(坏 JSON 也不报错)", () => {
    const db = openDb(":memory:");
    try {
      const stmt = db.prepare(
        `SELECT ${shadowSql("t")} AS v FROM (SELECT ? AS params_json) t`,
      );
      for (const [raw, want] of cases) {
        const v = (stmt.get(raw) as { v: number | null }).v;
        expect([raw, v]).toEqual([raw, want ? 1 : 0]);
      }
    } finally {
      db.close();
    }
  });

  it("pushableSql:开关是 1 而且不是影子档才算能推送", () => {
    const db = openDb(":memory:");
    try {
      const stmt = db.prepare(
        `SELECT ${pushableSql("t")} AS v FROM (SELECT ? AS push_enabled, ? AS params_json) t`,
      );
      const v = (push: number, raw: string | null): number =>
        (stmt.get(push, raw) as { v: number }).v;
      expect(v(1, "{}")).toBe(1);
      expect(v(1, null)).toBe(1);
      expect(v(0, "{}")).toBe(0);
      expect(v(1, '{"shadow":true}')).toBe(0);
      expect(v(0, '{"shadow":true}')).toBe(0);
      expect(v(1, '{"shadow":1}')).toBe(1);
    } finally {
      db.close();
    }
  });

  it("种子里的影子档:判据认它,其余 26 档一个都不认", () => {
    const db = openDb(":memory:");
    try {
      const rows = db
        .prepare(
          `SELECT name, params_json, push_enabled, ${shadowSql("st")} AS s FROM follow_strategies st ORDER BY id`,
        )
        .all() as {
        name: string;
        params_json: string;
        push_enabled: number;
        s: number;
      }[];
      expect(rows).toHaveLength(27);
      const shadow = rows.filter((r) => r.s === 1);
      expect(shadow.map((r) => r.name)).toEqual([SHADOW]);
      expect(shadow[0].push_enabled).toBe(0);
      expect(rows.filter((r) => isShadowParams(r.params_json))).toEqual(shadow);
    } finally {
      db.close();
    }
  });
});

describe("推送出口:开关手工改成 1,影子档也不发", () => {
  it("TG 和 webhook:开仓不发,不和同市场同方向的普通档合成一条;结算也不认账", async () => {
    const db = openDb(":memory:");
    try {
      const { shadowSig, normalSig } = seedPair(db, NOW);
      const texts: string[] = [];
      const hooked: number[] = [];
      const channels = [
        {
          key: "tg_paid",
          minEmitAgeSec: 0,
          send: vi.fn(async (html: string) => {
            texts.push(html);
          }),
        },
        {
          key: "webhook:1",
          minEmitAgeSec: 0,
          sendEvent: vi.fn(async (rows: { id: number }[]) => {
            hooked.push(...rows.map((r) => r.id));
          }),
        },
      ];
      const r1 = await runDeliveryCycle({
        db,
        channels,
        nowSec: NOW + 10,
        sleep: async () => {},
      });
      expect(r1.sent).toBe(2);
      expect(texts).toHaveLength(1);
      expect(texts[0]).toContain(NORMAL);
      expect(texts[0]).not.toContain("合单影子");
      expect(hooked).toEqual([normalSig]);
      const rows = () =>
        db
          .prepare(
            "SELECT signal_id, event, channel, status FROM signal_deliveries ORDER BY signal_id, event, channel",
          )
          .all() as { signal_id: number }[];
      expect(rows().every((r) => r.signal_id === normalSig)).toBe(true);

      // 结算:哪怕库里有一条影子档的「已发开仓」(手改过的库、或者别的版本发过),也不认账。
      db.prepare(
        "INSERT INTO signal_deliveries(signal_id, event, channel, delivered_at, status) VALUES (?, 'entry', 'tg_paid', ?, 'sent')",
      ).run(shadowSig, NOW);
      settle(db, shadowSig, NOW + 100);
      settle(db, normalSig, NOW + 100);
      texts.length = 0;
      hooked.length = 0;
      await runDeliveryCycle({
        db,
        channels,
        nowSec: NOW + 200,
        sleep: async () => {},
      });
      expect(texts).toHaveLength(1);
      expect(texts[0]).not.toContain("合单影子");
      expect(hooked).toEqual([normalSig]);
      expect(
        db
          .prepare(
            "SELECT COUNT(*) AS n FROM signal_deliveries WHERE signal_id = ? AND event = 'settle'",
          )
          .get(shadowSig),
      ).toEqual({ n: 0 });
    } finally {
      db.close();
    }
  });

  describe("Discord", () => {
    let db: DB;
    beforeEach(() => {
      db = openDb(":memory:");
      initializeDiscordSchema(db);
      beat(db, "alert", NOW);
      vi.stubEnv("DISCORD_APPLICATION_ID", "323456789012345678");
      vi.stubEnv("DISCORD_GUILD_ID", "123456789012345678");
      vi.stubEnv("DISCORD_BOT_TOKEN", "never-print-this-token");
      vi.stubEnv("PUBLIC_URL", "https://example.com");
    });
    afterEach(() => {
      db.close();
      vi.unstubAllEnvs();
    });

    const CHANNEL = "223456789012345678";
    const network = () => {
      const posts: string[] = [];
      const fetchFn = (async (
        url: string | URL | Request,
        init?: RequestInit,
      ) => {
        const path = String(url);
        if (init?.method === "GET" && path.endsWith(`/channels/${CHANNEL}`))
          return Response.json({
            id: CHANNEL,
            guild_id: "123456789012345678",
            type: 0,
            permission_overwrites: [
              { id: "123456789012345678", type: 0, deny: "1024", allow: "0" },
              { id: "423456789012345678", type: 0, allow: "1024", deny: "0" },
            ],
          });
        posts.push(String(init?.body ?? ""));
        return Response.json({ id: "923456789012345678" });
      }) as typeof fetch;
      return { posts, fetchFn };
    };
    const target = (): void => {
      setDiscordSettings(db, {
        enabled: true,
        memberRoleId: "423456789012345678",
      });
      const id = upsertDiscordTarget(
        db,
        {
          label: "Signals",
          guildId: "123456789012345678",
          channelId: CHANNEL,
          audience: "member",
        },
        NOW - 1000,
      );
      for (const kind of ["strategy_entry", "strategy_settle"] as const)
        upsertDiscordRoute(db, { targetId: id, kind }, NOW - 1000);
    };

    it("事件清单里没有影子档;排进队列的影子档任务到点也被取消,一条不发", async () => {
      target();
      const { shadowId, shadowSig, normalSig } = seedPair(db, NOW - 200);
      const events = listDiscordEvents(db, NOW - 300, NOW);
      expect(events.filter((e) => e.kind === "strategy_entry")).toHaveLength(1);
      expect(events.some((e) => e.strategyId === shadowId)).toBe(false);
      expect(
        events.some((e) => e.eventKey === `strategy:${shadowSig}:entry`),
      ).toBe(false);

      const net = network();
      await runDiscordCycle(db, { nowSec: NOW + 1, fetchFn: net.fetchFn });
      await runDiscordCycle(db, { nowSec: NOW + 61, fetchFn: net.fetchFn });
      expect(
        db
          .prepare("SELECT event_key, status FROM discord_jobs ORDER BY id")
          .all(),
      ).toEqual([{ event_key: `strategy:${normalSig}:entry`, status: "sent" }]);
      expect(net.posts).toHaveLength(1);
      expect(net.posts[0]).not.toContain("合单影子");

      // 第二道闸:一条已经排进队列的影子档任务(手改过的库、或者别的版本排的),发之前被拦下。
      const normal = events.find((e) => e.kind === "strategy_entry")!;
      enqueueDiscordEvents(
        db,
        [
          {
            ...normal,
            eventKey: `strategy:${shadowSig}:entry`,
            strategyId: shadowId,
            signalId: shadowSig,
          },
        ],
        NOW + 62,
      );
      const before = net.posts.length;
      await processDiscordDeliveries(db, {
        nowSec: NOW + 63,
        fetchFn: net.fetchFn,
      });
      expect(net.posts.length).toBe(before);
      expect(
        db
          .prepare("SELECT status FROM discord_jobs WHERE event_key = ?")
          .get(`strategy:${shadowSig}:entry`),
      ).toEqual({ status: "cancelled" });
    });
  });

  it("个人提醒:排进队列的影子档提醒到点被取消,普通档照发", async () => {
    const db = openDb(":memory:");
    try {
      initializeNotificationsSchema(db);
      const user = upsertUserByTgChat(db, { chatId: "101" }, NOW);
      grantPlan(db, { id: user.id, plan: "paid", days: 1 }, NOW);
      const shadowId = forcePush(db, SHADOW);
      const normalId = forcePush(db, NORMAL);
      saveWatchRule(
        db,
        user.id,
        { name: "Entries", kinds: ["strategy_entry"], channels: ["telegram"] },
        NOW,
      );
      const base = {
        kind: "strategy_entry" as const,
        emittedAt: NOW + 1,
        title: "Shadow test market",
        content: "entry",
        url: null,
        conditionId: "c1",
        wallets: [],
        category: null,
        usd: 60_000,
        walletCount: 1,
      };
      enqueueNotifications(
        db,
        [
          { ...base, eventKey: "strategy:1:entry", strategyId: shadowId },
          { ...base, eventKey: "strategy:2:entry", strategyId: normalId },
        ],
        NOW + 2,
      );
      const sentFor: (number | null | undefined)[] = [];
      await drainNotificationJobs(
        db,
        async (_ch, _to, event) => {
          sentFor.push(event.strategyId);
        },
        NOW + 3,
      );
      expect(sentFor).toEqual([normalId]);
    } finally {
      db.close();
    }
  });
});

describe("公开读数:/api/signals、名录、接入文档、订阅清单、/record、公开 /follow、周报、指纹", () => {
  it("开关手工改成 1 也一处不露", async () => {
    const db = openDb(":memory:");
    try {
      const { shadowId, normalId, normalSig } = seedPair(db, NOW);
      const shadowCode = strategyCode(SHADOW);
      expect(shadowCode).toBe("whale_follow_order_shadow");

      const feed = buildStrategyFeed(db, { nowSec: NOW + 10 });
      expect(feed.active.map((s) => s.id)).toEqual([normalSig]);
      expect(JSON.stringify(feed)).not.toContain(shadowCode);

      const catalog = buildSignalCatalog(db, { scopes: null });
      expect(catalog.strategy.map((s) => s.code)).toContain(
        strategyCode(NORMAL),
      );
      expect(catalog.strategy.map((s) => s.code)).not.toContain(shadowCode);

      const docs = buildApiDocsStatus(db);
      expect(docs.strategies.map((s) => s.id)).toEqual([normalId]);

      const options = listAvailableStrategies(db);
      expect(options.map((o) => o.name)).toEqual([NORMAL]);

      // /record 只列真的发出去过的信号:投递循环不发影子档,它就进不了 /record。
      await runDeliveryCycle({
        db,
        channels: [{ key: "tg_paid", minEmitAgeSec: 0, send: async () => {} }],
        nowSec: NOW + 10,
        sleep: async () => {},
      });
      const record = buildRecordFeed(db, { nowSec: NOW + 10 });
      expect(record.strategies.map((s) => s.name)).toEqual([NORMAL]);
      expect(JSON.stringify(record)).not.toContain(shadowCode);

      const overview = buildAdminSignalOverview(db, {
        nowSec: NOW + 10,
        channels: [{ key: "tg_public", minEmitAgeSec: 0 }],
      });
      // 积压只数能推送的档:普通档那条还没进公开通道(1),影子档那条不算。
      expect(overview.ops.channels).toEqual([
        { key: "tg_public", minEmitAgeSec: 0, pendingEntries: 1 },
      ]);
      // 管理视图照列影子档,只有它这一行带 shadow 键。
      const marked = overview.strategies.filter((s) => "shadow" in s);
      expect(marked.map((s) => [s.id, s.shadow])).toEqual([[shadowId, true]]);
      expect(overview.strategies).toHaveLength(27);
    } finally {
      db.close();
    }
  });

  it("公开 /follow:白名单点了影子档的码也剔除;带令牌的管理视图不走这个函数", () => {
    const strategies = [
      { id: 1, name: NORMAL, params: { source: "heavy", minNetUsd: 50_000 } },
      {
        id: 26,
        name: SHADOW,
        params: { source: "heavy_order", minOrderUsd: 50_000, shadow: true },
      },
    ];
    expect(
      toPublicFollowStrategies(strategies, DEFAULT_FOLLOW_DISPLAY).map(
        (s) => s.name,
      ),
    ).toEqual([NORMAL]);
    expect(
      toPublicFollowStrategies(strategies, {
        ...DEFAULT_FOLLOW_DISPLAY,
        showParams: true,
        visibleCodes: ["whale_follow_order_shadow"],
      }),
    ).toEqual([]);
    expect(
      toPublicFollowStrategies(strategies, {
        ...DEFAULT_FOLLOW_DISPLAY,
        visibleCodes: ["whale_follow_order_shadow", strategyCode(NORMAL)!],
      }).map((s) => s.name),
    ).toEqual([NORMAL]);
  });

  it("周报:影子档本周的结算不进行,也不进合计", () => {
    const db = openDb(":memory:");
    try {
      const shadowId = idOf(db, SHADOW);
      const normalId = idOf(db, NORMAL);
      const pos = db.prepare(
        `INSERT INTO follow_positions(strategy_id, condition_id, outcome, size_usd, status, entry_ts, exit_ts, realized_pnl)
         VALUES (?, ?, 'Yes', 500, 'settled', ?, ?, ?)`,
      );
      pos.run(normalId, "c1", NOW - 5 * 86_400, NOW - 86_400, 120);
      pos.run(shadowId, "c1", NOW - 5 * 86_400, NOW - 86_400, 900);
      pos.run(shadowId, "c2", NOW - 5 * 86_400, NOW - 86_400, -500);
      const report = buildWeeklyReport(db, NOW);
      expect(report.rows.map((r) => r.name)).toEqual([NORMAL]);
      expect(report.settled).toBe(1);
      expect(report.pnlUsd).toBe(120);
      expect(JSON.stringify(report)).not.toContain("Order Shadow");
    } finally {
      db.close();
    }
  });

  it("参数指纹:影子档不进指纹,开关手改成 1 也不变;删掉影子档那一行指纹一个字都不变", () => {
    const db = openDb(":memory:");
    try {
      const entries = buildParamsSnapshot(db);
      expect(entries.filter((e) => e.kind === "strategy")).toHaveLength(26);
      expect(JSON.stringify(entries)).not.toContain("heavy_order");
      const digest = computeParamsDigest(entries);
      forcePush(db, SHADOW);
      expect(computeParamsDigest(buildParamsSnapshot(db))).toBe(digest);
      db.prepare("DELETE FROM follow_strategies WHERE name = ?").run(SHADOW);
      expect(computeParamsDigest(buildParamsSnapshot(db))).toBe(digest);
    } finally {
      db.close();
    }
  });
});
