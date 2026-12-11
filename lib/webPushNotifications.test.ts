import { createECDH } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { grantPlan, upsertUserByTgChat } from "./users";
import {
  drainNotificationJobs,
  enqueueNotifications,
  listWatchRules,
  saveWatchRule,
  WatchRuleInput,
} from "./notifications";
import { runNotificationsCycle } from "./notificationDelivery";
import {
  countPushDevices,
  generateVapidKeys,
  removePushSubscription,
  savePushSubscription,
} from "./webPush";

// 浏览器推送(下一轮脑暴 W14)接进个人规则:规则的 webPush 一项、webpush 投递任务、收件人和发送。

const NOW = 1_791_612_000;
const KEYS = generateVapidKeys();
let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "");
  vi.stubEnv("DISCORD_BOT_TOKEN", "");
  vi.stubEnv("WEB_PUSH_PUBLIC_KEY", KEYS.publicKey);
  vi.stubEnv("WEB_PUSH_PRIVATE_KEY", KEYS.privateKey);
  vi.stubEnv("WEB_PUSH_SUBJECT", "https://whalewatch.example");
});
afterEach(() => {
  db.close();
  vi.unstubAllEnvs();
});

function device(endpoint = "https://fcm.googleapis.com/fcm/send/dev1") {
  const ua = createECDH("prime256v1");
  ua.generateKeys();
  return {
    endpoint,
    keys: {
      p256dh: ua.getPublicKey().toString("base64url"),
      auth: Buffer.from("0123456789abcdef").toString("base64url"),
    },
  };
}

const event = {
  eventKey: "large:1",
  kind: "large" as const,
  emittedAt: NOW + 1,
  title: "Market A",
  content: "Whale bought Yes",
  url: "https://whalewatch.example/market/0xabc",
  conditionId: "market-a",
  wallets: ["0xabc"],
  category: "politics",
  usd: 50_000,
  walletCount: 1,
  strategyId: null,
};

function paidUser(chatId = "101") {
  const user = upsertUserByTgChat(db, { chatId }, NOW);
  grantPlan(db, { id: user.id, plan: "paid", days: 30 }, NOW);
  return user;
}

describe("规则的浏览器推送一项", () => {
  it("老规则没有这一项按关读;channels 里不收 webpush(回退时旧代码读得动规则)", () => {
    expect(
      WatchRuleInput.parse({
        name: "Old",
        kinds: ["large"],
        channels: ["inbox"],
      }).webPush,
    ).toBe(false);
    expect(
      WatchRuleInput.safeParse({
        name: "Bad",
        kinds: ["large"],
        channels: ["webpush"],
      }).success,
    ).toBe(false);
  });

  it("要会员、要服务器开通、要这个账户至少有一台设备", () => {
    const free = upsertUserByTgChat(db, { chatId: "202" }, NOW);
    savePushSubscription(
      db,
      free.id,
      device("https://fcm.googleapis.com/fcm/send/free"),
      { nowSec: NOW },
    );
    expect(() =>
      saveWatchRule(
        db,
        free.id,
        { name: "P", kinds: ["large"], channels: ["inbox"], webPush: true },
        NOW,
      ),
    ).toThrow("会员");

    const user = paidUser();
    expect(() =>
      saveWatchRule(
        db,
        user.id,
        { name: "P", kinds: ["large"], channels: ["inbox"], webPush: true },
        NOW,
      ),
    ).toThrow("账号连接");
    savePushSubscription(db, user.id, device(), { nowSec: NOW });
    vi.stubEnv("WEB_PUSH_PRIVATE_KEY", "");
    expect(() =>
      saveWatchRule(
        db,
        user.id,
        { name: "P", kinds: ["large"], channels: ["inbox"], webPush: true },
        NOW,
      ),
    ).toThrow("还没开通");
    vi.stubEnv("WEB_PUSH_PRIVATE_KEY", KEYS.privateKey);
    const rule = saveWatchRule(
      db,
      user.id,
      { name: "P", kinds: ["large"], channels: ["inbox"], webPush: true },
      NOW,
    );
    expect(rule.webPush).toBe(true);
    expect(listWatchRules(db, user.id)[0].webPush).toBe(true);
    // 停用的规则不查设备。
    removePushSubscription(
      db,
      user.id,
      "https://fcm.googleapis.com/fcm/send/dev1",
    );
    expect(
      saveWatchRule(db, user.id, { ...rule, active: false }, NOW).active,
    ).toBe(false);
  });
});

describe("投递", () => {
  it("勾了浏览器推送的规则排一条 webpush 任务;收件人是用户编号;设备都没了就取消", async () => {
    const user = paidUser();
    savePushSubscription(db, user.id, device(), { nowSec: NOW });
    saveWatchRule(
      db,
      user.id,
      { name: "Push", kinds: ["large"], channels: ["inbox"], webPush: true },
      NOW,
    );
    saveWatchRule(
      db,
      user.id,
      { name: "Inbox", kinds: ["large"], channels: ["inbox"] },
      NOW,
    );
    enqueueNotifications(
      db,
      [event, { ...event, eventKey: "large:2" }],
      NOW + 2,
    );
    expect(
      db
        .prepare(
          "SELECT channel, COUNT(*) AS n FROM notification_jobs GROUP BY channel",
        )
        .all(),
    ).toEqual([{ channel: "webpush", n: 2 }]);

    // 默认的渠道单子(旧调用方)不碰 webpush 任务。
    const calls: [string, string][] = [];
    await drainNotificationJobs(
      db,
      async (channel, id) => void calls.push([channel, id]),
      NOW + 3,
    );
    expect(calls).toEqual([]);

    await drainNotificationJobs(
      db,
      async (channel, id) => {
        calls.push([channel, id]);
        removePushSubscription(
          db,
          user.id,
          "https://fcm.googleapis.com/fcm/send/dev1",
        );
      },
      NOW + 3,
      ["telegram", "discord", "webpush"],
    );
    expect(calls).toEqual([["webpush", String(user.id)]]);
    expect(countPushDevices(db, user.id)).toBe(0);
    expect(
      db.prepare("SELECT status FROM notification_jobs ORDER BY id").all(),
    ).toEqual([{ status: "sent" }, { status: "cancelled" }]);
  });

  it("只有 inbox 的规则不排 webpush;关掉规则的浏览器推送后排着的任务取消", async () => {
    const user = paidUser();
    savePushSubscription(db, user.id, device(), { nowSec: NOW });
    const rule = saveWatchRule(
      db,
      user.id,
      { name: "Push", kinds: ["large"], channels: ["inbox"], webPush: true },
      NOW,
    );
    enqueueNotifications(db, [event], NOW + 2);
    saveWatchRule(db, user.id, { ...rule, webPush: false }, NOW + 2);
    enqueueNotifications(
      db,
      [{ ...event, eventKey: "large:2", emittedAt: NOW + 3 }],
      NOW + 4,
    );
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM notification_jobs").get(),
    ).toEqual({ n: 1 });
    let sends = 0;
    await drainNotificationJobs(db, async () => void sends++, NOW + 5, [
      "webpush",
    ]);
    expect(sends).toBe(0);
    expect(db.prepare("SELECT status FROM notification_jobs").get()).toEqual({
      status: "cancelled",
    });
  });

  it("整轮投递:加密后发到推送服务;410 删设备,任务算永久失败;429 按 retry-after 再排", async () => {
    const user = paidUser();
    savePushSubscription(db, user.id, device(), { nowSec: NOW });
    saveWatchRule(
      db,
      user.id,
      { name: "Push", kinds: ["large"], channels: ["inbox"], webPush: true },
      NOW,
    );
    enqueueNotifications(db, [event], NOW + 2);

    const seen: { url: string; headers: Headers; bytes: number }[] = [];
    let status = 201;
    const fetchFn = (async (url: RequestInfo | URL, init?: RequestInit) => {
      seen.push({
        url: String(url),
        headers: new Headers(init?.headers),
        bytes: (init?.body as Uint8Array).byteLength,
      });
      return new Response(null, {
        status,
        headers: status === 429 ? { "retry-after": "120" } : {},
      });
    }) as typeof fetch;

    expect(
      (
        await runNotificationsCycle(db, {
          nowSec: NOW + 3,
          fetchFn,
          healthy: true,
        })
      ).sent,
    ).toBe(1);
    expect(seen[0].url).toBe("https://fcm.googleapis.com/fcm/send/dev1");
    expect(seen[0].headers.get("content-encoding")).toBe("aes128gcm");
    expect(seen[0].headers.get("authorization")).toMatch(/^vapid t=.+, k=/);

    status = 429;
    enqueueNotifications(
      db,
      [{ ...event, eventKey: "large:2", emittedAt: NOW + 4 }],
      NOW + 5,
    );
    await runNotificationsCycle(db, {
      nowSec: NOW + 6,
      fetchFn,
      healthy: true,
    });
    expect(
      db
        .prepare(
          "SELECT status, due_at FROM notification_jobs ORDER BY id DESC LIMIT 1",
        )
        .get(),
    ).toEqual({ status: "pending", due_at: NOW + 6 + 120 });

    status = 410;
    await runNotificationsCycle(db, {
      nowSec: NOW + 200,
      fetchFn,
      healthy: true,
    });
    expect(countPushDevices(db, user.id)).toBe(0);
    expect(
      db
        .prepare(
          "SELECT status FROM notification_jobs ORDER BY id DESC LIMIT 1",
        )
        .get(),
    ).toEqual({ status: "failed" });
  });

  it("服务器没配钥匙:不排进投递渠道,任务留着等", async () => {
    const user = paidUser();
    savePushSubscription(db, user.id, device(), { nowSec: NOW });
    saveWatchRule(
      db,
      user.id,
      { name: "Push", kinds: ["large"], channels: ["inbox"], webPush: true },
      NOW,
    );
    enqueueNotifications(db, [event], NOW + 2);
    vi.stubEnv("WEB_PUSH_PUBLIC_KEY", "");
    const fetchFn = vi.fn() as unknown as typeof fetch;
    expect(
      (
        await runNotificationsCycle(db, {
          nowSec: NOW + 3,
          fetchFn,
          healthy: true,
        })
      ).sent,
    ).toBe(0);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(db.prepare("SELECT status FROM notification_jobs").get()).toEqual({
      status: "pending",
    });
  });
});
