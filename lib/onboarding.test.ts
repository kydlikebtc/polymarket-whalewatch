import { createECDH } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { saveWatchRule } from "./notifications";
import {
  loadActivation,
  onboardingState,
  recordOnboarding,
} from "./onboarding";
import { linkDiscordIdentity } from "./userIdentities";
import { grantPlan, upsertUserByTgChat } from "./users";
import { generateVapidKeys, savePushSubscription } from "./webPush";

// 首访三步引导(下一轮脑暴 W17):记到哪一步,激活率怎么算。

const NOW = 1_791_612_000;
const DAY = 86_400;
const KEYS = generateVapidKeys();
let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
  vi.stubEnv("WEB_PUSH_PUBLIC_KEY", KEYS.publicKey);
  vi.stubEnv("WEB_PUSH_PRIVATE_KEY", KEYS.privateKey);
});
afterEach(() => {
  db.close();
  vi.unstubAllEnvs();
});

/** 一个只有 Discord 身份、没有 Telegram 的账户(Discord 登录建的)。 */
function plainUser(createdAt: number): number {
  return Number(
    db
      .prepare(
        "INSERT INTO users(plan, status, created_at) VALUES('free', 'active', ?)",
      )
      .run(createdAt).lastInsertRowid,
  );
}

function device(userId: number, n = 1) {
  const k = createECDH("prime256v1");
  k.generateKeys();
  savePushSubscription(
    db,
    userId,
    {
      endpoint: `https://fcm.googleapis.com/fcm/send/u${userId}-${n}`,
      keys: {
        p256dh: k.getPublicKey().toString("base64url"),
        auth: Buffer.from("0123456789abcdef").toString("base64url"),
      },
    },
    { nowSec: NOW },
  );
}

describe("记到哪一步", () => {
  it("只记第一次;watch / dismiss 之前没挂过的补上 shown", () => {
    recordOnboarding(db, 7, "watch", NOW);
    recordOnboarding(db, 7, "shown", NOW + 10);
    recordOnboarding(db, 7, "watch", NOW + 20);
    recordOnboarding(db, 7, "dismiss", NOW + 30);
    recordOnboarding(db, 7, "dismiss", NOW + 40);
    expect(db.prepare("SELECT * FROM user_onboarding").all()).toEqual([
      { user_id: 7, shown_at: NOW, watch_at: NOW, dismissed_at: NOW + 30 },
    ]);
  });

  it("账户的状态:规则条数、Telegram、Discord、浏览器推送设备", () => {
    const tg = upsertUserByTgChat(db, { chatId: "101" }, NOW);
    expect(onboardingState(db, tg.id)).toEqual({
      rules: 0,
      telegram: true,
      discord: false,
      pushDevices: 0,
      ruleDone: false,
      channelDone: true,
    });

    const plain = plainUser(NOW);
    expect(onboardingState(db, plain)).toMatchObject({
      ruleDone: false,
      channelDone: false,
    });
    device(plain);
    expect(onboardingState(db, plain)).toMatchObject({
      pushDevices: 1,
      channelDone: true,
    });

    const dc = plainUser(NOW);
    linkDiscordIdentity(
      db,
      dc,
      { id: "923456789012345678", username: "d" },
      NOW,
    );
    saveWatchRule(
      db,
      dc,
      { name: "R", kinds: ["large"], channels: ["inbox"], active: false },
      NOW,
    );
    expect(onboardingState(db, dc)).toEqual({
      rules: 1,
      telegram: false,
      discord: true,
      pushDevices: 0,
      ruleDone: true,
      channelDone: true,
    });
  });
});

describe("激活率", () => {
  it("按注册时间分三批;激活 = 有规则又接通了推送;真推得出去要一条开着的外部规则", () => {
    // 3 天前:Telegram 账户,会员,一条推 Telegram 的规则 → 全有。
    const a = upsertUserByTgChat(db, { chatId: "201" }, NOW - 3 * DAY);
    grantPlan(db, { id: a.id, plan: "paid", days: 30 }, NOW - 3 * DAY);
    saveWatchRule(
      db,
      a.id,
      { name: "TG", kinds: ["large"], channels: ["telegram"] },
      NOW - 3 * DAY,
    );
    // 10 天前:只有一条站内规则,没接推送。
    const b = plainUser(NOW - 10 * DAY);
    saveWatchRule(
      db,
      b,
      { name: "Inbox", kinds: ["large"], channels: ["inbox"] },
      NOW - 10 * DAY,
    );
    // 40 天前:会员,开了浏览器推送,规则勾了浏览器推送。
    const c = plainUser(NOW - 40 * DAY);
    grantPlan(db, { id: c, plan: "paid", days: 60 }, NOW - 40 * DAY);
    device(c);
    saveWatchRule(
      db,
      c,
      { name: "Push", kinds: ["large"], channels: ["inbox"], webPush: true },
      NOW - 40 * DAY,
    );
    // 2 天前:什么都没做。停用的账户不数。
    plainUser(NOW - 2 * DAY);
    const gone = plainUser(NOW - DAY);
    db.prepare("UPDATE users SET status = 'suspended' WHERE id = ?").run(gone);

    const r = loadActivation(db, NOW);
    expect(r.cohorts).toEqual([
      { days: 7, accounts: 2, rule: 1, channel: 1, activated: 1, pushing: 1 },
      { days: 30, accounts: 3, rule: 2, channel: 1, activated: 1, pushing: 1 },
      {
        days: null,
        accounts: 4,
        rule: 3,
        channel: 2,
        activated: 2,
        pushing: 2,
      },
    ]);
    expect(r.card).toEqual({
      accounts: 0,
      rule: 0,
      channel: 0,
      activated: 0,
      pushing: 0,
      watch: 0,
      dismissed: 0,
      since: null,
    });
  });

  it("首页卡片:看到过卡片的账户各走到哪一步(停用的账户不数)", () => {
    const a = upsertUserByTgChat(db, { chatId: "301" }, NOW);
    const b = plainUser(NOW);
    const gone = plainUser(NOW);
    saveWatchRule(
      db,
      a.id,
      { name: "R", kinds: ["large"], channels: ["inbox"] },
      NOW,
    );
    recordOnboarding(db, a.id, "watch", NOW + 5);
    recordOnboarding(db, b, "shown", NOW + 1);
    recordOnboarding(db, b, "dismiss", NOW + 9);
    recordOnboarding(db, gone, "watch", NOW);
    db.prepare("UPDATE users SET status = 'suspended' WHERE id = ?").run(gone);
    expect(loadActivation(db, NOW + 10).card).toEqual({
      accounts: 2,
      rule: 1,
      channel: 1,
      activated: 1,
      pushing: 0,
      watch: 1,
      dismissed: 1,
      since: NOW,
    });
  });
});
