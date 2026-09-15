import { describe, it, expect } from "vitest";
import { openDb, type DB } from "./db";
import {
  clearMySubscription,
  getMySubscription,
  saveMySubscription,
} from "./meSubscription";
import { setFreePlanKinds } from "./freePlanKinds";
import { createDevUser, setPlan, setStatus, upsertUserByTgChat } from "./users";
import { resolveTargets, DEFAULT_TG_KINDS, type TgKinds } from "./tgTargets";

const NOW = 1_800_000_000;
const all = (v: boolean): TgKinds =>
  Object.fromEntries(
    Object.keys(DEFAULT_TG_KINDS).map((k) => [k, v]),
  ) as TgKinds;

const user = (db: DB, chatId: string, plan: "free" | "paid" = "free") => {
  const u = upsertUserByTgChat(db, { chatId, username: `u${chatId}` }, NOW);
  if (plan !== "free") setPlan(db, u.id, plan);
  return u;
};

describe("我的订阅 · 读写", () => {
  it("没订阅过时全 false 且 active=false", () => {
    const db = openDb(":memory:");
    const u = user(db, "1", "paid");
    const s = getMySubscription(db, u.id);
    expect(s.active).toBe(false);
    expect(Object.values(s.kinds).some(Boolean)).toBe(false);
  });

  it("付费用户勾选后落库,再读回是同一份", () => {
    const db = openDb(":memory:");
    const u = user(db, "1", "paid");
    const r = saveMySubscription(db, u.id, { ...all(false), large: true }, NOW);
    expect(r.ok).toBe(true);

    const s = getMySubscription(db, u.id);
    expect(s.active).toBe(true);
    expect(s.kinds.large).toBe(true);
    expect(s.kinds.consensus).toBe(false);
  });

  it("二次保存是更新不是新建 —— 一个用户至多一条私聊行", () => {
    const db = openDb(":memory:");
    const u = user(db, "1", "paid");
    saveMySubscription(db, u.id, { ...all(false), large: true }, NOW);
    saveMySubscription(db, u.id, { ...all(false), consensus: true }, NOW);

    const rows = db
      .prepare("SELECT COUNT(*) AS n FROM tg_targets WHERE owner_user_id = ?")
      .get(u.id) as { n: number };
    expect(rows.n).toBe(1);
    expect(getMySubscription(db, u.id).kinds.large).toBe(false);
  });

  it("保存后立刻进投递解析(付费)", () => {
    const db = openDb(":memory:");
    const u = user(db, "555", "paid");
    saveMySubscription(db, u.id, { ...all(false), large: true }, NOW);
    const t = resolveTargets(db, { officialBotToken: "off:AAA" });
    expect(t).toHaveLength(1);
    expect(t[0].ownerUserId).toBe(u.id);
    expect(t[0].creds.botToken).toBe("off:AAA");
  });

  it("退订删行,且幂等", () => {
    const db = openDb(":memory:");
    const u = user(db, "1", "paid");
    saveMySubscription(db, u.id, { ...all(false), large: true }, NOW);
    clearMySubscription(db, u.id);
    clearMySubscription(db, u.id);
    expect(getMySubscription(db, u.id).active).toBe(false);
    expect(resolveTargets(db)).toHaveLength(0);
  });
});

describe("我的订阅 · 红线", () => {
  it("⚠️ 越权:只能读到自己的订阅", () => {
    const db = openDb(":memory:");
    const a = user(db, "1", "paid");
    const b = user(db, "2", "paid");
    saveMySubscription(db, a.id, { ...all(false), large: true }, NOW);

    expect(getMySubscription(db, a.id).active).toBe(true);
    expect(getMySubscription(db, b.id).active).toBe(false);
  });

  it("⚠️ 越权:写只影响自己的行", () => {
    const db = openDb(":memory:");
    const a = user(db, "1", "paid");
    const b = user(db, "2", "paid");
    saveMySubscription(db, a.id, { ...all(false), large: true }, NOW);
    saveMySubscription(db, b.id, { ...all(false), consensus: true }, NOW);

    expect(getMySubscription(db, a.id).kinds.large).toBe(true);
    expect(getMySubscription(db, a.id).kinds.consensus).toBe(false);
    expect(getMySubscription(db, b.id).kinds.consensus).toBe(true);
  });

  it("⚠️ ops:请求体里带 ops:true 也落不进库", () => {
    const db = openDb(":memory:");
    const u = user(db, "1", "paid");
    saveMySubscription(
      db,
      u.id,
      { ...all(false), large: true, ops: true },
      NOW,
    );
    expect(getMySubscription(db, u.id).kinds.ops).toBe(false);
  });

  it("免费用户在白名单为空时被拒(402),且不建行", () => {
    const db = openDb(":memory:");
    const u = user(db, "1");
    const r = saveMySubscription(db, u.id, all(true), NOW);
    expect(r).toMatchObject({ ok: false, status: 402 });
    expect(getMySubscription(db, u.id).active).toBe(false);
  });

  it("免费用户只能落白名单内的项", () => {
    const db = openDb(":memory:");
    setFreePlanKinds(db, { large: true }, NOW);
    const u = user(db, "1");
    expect(saveMySubscription(db, u.id, all(true), NOW).ok).toBe(true);

    const k = getMySubscription(db, u.id).kinds;
    expect(k.large).toBe(true);
    expect(k.strategy).toBe(false);
  });

  it("免费用户的行建了也不投递 —— 投递闸在 isDeliverable,与订阅意向分离", () => {
    const db = openDb(":memory:");
    setFreePlanKinds(db, { large: true }, NOW);
    const u = user(db, "1");
    saveMySubscription(db, u.id, all(true), NOW);
    expect(getMySubscription(db, u.id).active).toBe(true);
    expect(resolveTargets(db)).toHaveLength(0);
  });

  it("封禁用户仍能读写自己的偏好,但不投递", () => {
    // 偏好是用户的东西,封禁停的是投递,不是删他的设置。
    const db = openDb(":memory:");
    const u = user(db, "1", "paid");
    saveMySubscription(db, u.id, { ...all(false), large: true }, NOW);
    setStatus(db, u.id, "suspended");
    expect(getMySubscription(db, u.id).kinds.large).toBe(true);
    expect(resolveTargets(db)).toHaveLength(0);
  });

  it("dev 用户没有 Telegram 时建不了私聊行", () => {
    const db = openDb(":memory:");
    const dev = createDevUser(db, "mm-mobile", NOW);
    expect(saveMySubscription(db, dev.id, all(true), NOW)).toMatchObject({
      ok: false,
      status: 404,
    });
  });

  it("不存在的用户返回 404", () => {
    const db = openDb(":memory:");
    expect(saveMySubscription(db, 999, all(true), NOW)).toMatchObject({
      ok: false,
      status: 404,
    });
  });
});
