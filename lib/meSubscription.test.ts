import { describe, it, expect } from "vitest";
import { openDb, type DB } from "./db";
import {
  clearMySubscription,
  getMySubscription,
  saveMySubscription,
  listAvailableStrategies,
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
    const r = saveMySubscription(db, u.id, { ...all(false), strategy: true }, NOW);
    expect(r.ok).toBe(true);

    const s = getMySubscription(db, u.id);
    expect(s.active).toBe(true);
    expect(s.kinds.strategy).toBe(true);
    expect(s.kinds.large).toBe(false);
  });

  it("二次保存是更新不是新建 —— 一个用户至多一条私聊行", () => {
    // 「换一组档位」而不是「换一个 kind」来体现更新：第一期私聊闸只放行
    // strategy，拿别的 kind 做对照会让整次保存被 402 拒掉，测不到更新路径。
    const db = openDb(":memory:");
    db.prepare(
      "UPDATE follow_strategies SET push_enabled = 1 WHERE name IN ('保守','激进')",
    ).run();
    const u = user(db, "1", "paid");

    saveMySubscription(db, u.id, { ...all(false), strategy: true }, NOW, [
      "conservative_consensus",
    ]);
    saveMySubscription(db, u.id, { ...all(false), strategy: true }, NOW, [
      "aggressive_consensus",
    ]);

    const rows = db
      .prepare("SELECT COUNT(*) AS n FROM tg_targets WHERE owner_user_id = ?")
      .get(u.id) as { n: number };
    expect(rows.n).toBe(1);
    // 覆盖而非累加。
    expect(getMySubscription(db, u.id).strategyKeys).toEqual([
      "aggressive_consensus",
    ]);
  });

  it("保存后立刻进投递解析(付费)", () => {
    const db = openDb(":memory:");
    const u = user(db, "555", "paid");
    saveMySubscription(db, u.id, { ...all(false), strategy: true }, NOW);
    const t = resolveTargets(db, { officialBotToken: "off:AAA" });
    expect(t).toHaveLength(1);
    expect(t[0].ownerUserId).toBe(u.id);
    expect(t[0].creds.botToken).toBe("off:AAA");
  });

  it("退订删行,且幂等", () => {
    const db = openDb(":memory:");
    const u = user(db, "1", "paid");
    saveMySubscription(db, u.id, { ...all(false), strategy: true }, NOW);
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
    saveMySubscription(db, a.id, { ...all(false), strategy: true }, NOW);

    expect(getMySubscription(db, a.id).active).toBe(true);
    expect(getMySubscription(db, b.id).active).toBe(false);
  });

  it("⚠️ 越权:写只影响自己的行", () => {
    const db = openDb(":memory:");
    const a = user(db, "1", "paid");
    const b = user(db, "2", "paid");
    saveMySubscription(db, a.id, { ...all(false), strategy: true }, NOW);
    saveMySubscription(db, b.id, { ...all(false), strategy: true }, NOW);

    expect(getMySubscription(db, a.id).kinds.strategy).toBe(true);
    expect(getMySubscription(db, a.id).kinds.large).toBe(false);
    expect(getMySubscription(db, b.id).kinds.strategy).toBe(true);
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
    setFreePlanKinds(db, { strategy: true }, NOW);
    const u = user(db, "1");
    expect(saveMySubscription(db, u.id, all(true), NOW).ok).toBe(true);

    const k = getMySubscription(db, u.id).kinds;
    expect(k.strategy).toBe(true);
    expect(k.large).toBe(false);
  });

  it("免费用户的行建了也不投递 —— 投递闸在 isDeliverable,与订阅意向分离", () => {
    const db = openDb(":memory:");
    setFreePlanKinds(db, { strategy: true }, NOW);
    const u = user(db, "1");
    saveMySubscription(db, u.id, all(true), NOW);
    expect(getMySubscription(db, u.id).active).toBe(true);
    expect(resolveTargets(db)).toHaveLength(0);
  });

  it("封禁用户仍能读写自己的偏好,但不投递", () => {
    // 偏好是用户的东西,封禁停的是投递,不是删他的设置。
    const db = openDb(":memory:");
    const u = user(db, "1", "paid");
    saveMySubscription(db, u.id, { ...all(false), strategy: true }, NOW);
    setStatus(db, u.id, "suspended");
    expect(getMySubscription(db, u.id).kinds.strategy).toBe(true);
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

// --- 逐档订阅(2026-09-15)-------------------------------------------------
describe("逐档订阅", () => {
  /** 开放若干档对外投递（push_enabled=1），返回它们的 code。 */
  const openTiers = (db: DB, names: string[]) => {
    db.prepare("UPDATE follow_strategies SET push_enabled = 0").run();
    for (const n of names) {
      db.prepare(
        "UPDATE follow_strategies SET push_enabled = 1 WHERE name = ?",
      ).run(n);
    }
    return listAvailableStrategies(db).map((s) => s.key);
  };

  it("可订阅档 = push_enabled 的那些（运营者的闸）", () => {
    const db = openDb(":memory:");
    openTiers(db, ["保守"]);
    const u = user(db, "1", "paid");
    const sub = getMySubscription(db, u.id);
    expect(sub.availableStrategies.map((s) => s.name)).toEqual(["保守"]);
  });

  // 认档必须用 code：follow_strategies.id 是自增行号，同一档在不同部署里
  // 可能是不同的数字（见 lib/strategyCodes.ts 头注）。
  it("⚠️ 交出的是对外稳定档位码，不是自增 id", () => {
    const db = openDb(":memory:");
    openTiers(db, ["保守"]);
    const u = user(db, "1", "paid");
    const opt = getMySubscription(db, u.id).availableStrategies[0];
    expect(opt.key).toBe("conservative_consensus");
    expect(opt.key).not.toMatch(/^\d+$/);
  });

  it("勾选的档落库并读得回来", () => {
    const db = openDb(":memory:");
    const [conservative] = openTiers(db, ["保守", "激进"]);
    const u = user(db, "1", "paid");
    const r = saveMySubscription(
      db,
      u.id,
      { ...all(false), strategy: true },
      NOW,
      [conservative],
    );
    expect(r).toMatchObject({ ok: true, strategyKeys: [conservative] });
    expect(getMySubscription(db, u.id).strategyKeys).toEqual([conservative]);
  });

  it("未设置过时为 null（= 收全部已开放的档）", () => {
    const db = openDb(":memory:");
    openTiers(db, ["保守"]);
    const u = user(db, "1", "paid");
    saveMySubscription(db, u.id, { ...all(false), strategy: true }, NOW);
    expect(getMySubscription(db, u.id).strategyKeys).toBeNull();
  });

  it("⚠️ 空数组落库为空数组，不被当成 null", () => {
    // 这两者在投递侧行为相反（null=全收 / []=全不收），混同会让退订静默失效。
    const db = openDb(":memory:");
    openTiers(db, ["保守"]);
    const u = user(db, "1", "paid");
    saveMySubscription(db, u.id, { ...all(false), strategy: true }, NOW, []);
    expect(getMySubscription(db, u.id).strategyKeys).toEqual([]);
  });

  it("⚠️ 伪造请求：勾一个没开放的档会被裁掉", () => {
    const db = openDb(":memory:");
    const [conservative] = openTiers(db, ["保守"]);
    const u = user(db, "1", "paid");
    saveMySubscription(db, u.id, { ...all(false), strategy: true }, NOW, [
      conservative,
      "aggressive_consensus", // 未开放
      "根本不存在的档",
    ]);
    expect(getMySubscription(db, u.id).strategyKeys).toEqual([conservative]);
  });

  it("⚠️ 运营者关掉某档后，用户存量订阅里那个 code 下次保存时被清掉", () => {
    // 留着它会让用户以为还订着一个早已停发的档。
    const db = openDb(":memory:");
    const codes = openTiers(db, ["保守", "激进"]);
    const u = user(db, "1", "paid");
    saveMySubscription(db, u.id, { ...all(false), strategy: true }, NOW, codes);
    expect(getMySubscription(db, u.id).strategyKeys).toHaveLength(2);

    openTiers(db, ["保守"]); // 运营者关掉「激进」
    saveMySubscription(db, u.id, { ...all(false), strategy: true }, NOW, codes);
    expect(getMySubscription(db, u.id).strategyKeys).toEqual([codes[0]]);
  });

  it("不传档位参数时不改动该列", () => {
    const db = openDb(":memory:");
    const [c] = openTiers(db, ["保守"]);
    const u = user(db, "1", "paid");
    saveMySubscription(db, u.id, { ...all(false), strategy: true }, NOW, [c]);
    // 第二次只改 kinds，不带档位
    saveMySubscription(db, u.id, { ...all(false), strategy: true }, NOW);
    expect(getMySubscription(db, u.id).strategyKeys).toEqual([c]);
  });

  it("档位白名单进入投递解析", () => {
    const db = openDb(":memory:");
    const [c] = openTiers(db, ["保守"]);
    const u = user(db, "555", "paid");
    saveMySubscription(db, u.id, { ...all(false), strategy: true }, NOW, [c]);
    const t = resolveTargets(db, { officialBotToken: "off:AAA" });
    expect(t[0].strategyKeys).toEqual([c]);
  });
});
