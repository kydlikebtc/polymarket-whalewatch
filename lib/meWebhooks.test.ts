import { describe, it, expect } from "vitest";
import { openDb, type DB } from "./db";
import {
  checkKeyForWebhook,
  listMyWebhooks,
  ownsWebhook,
  scopeConflict,
} from "./meWebhooks";
import { issueApiKey, revokeApiKey } from "./apiKeys";
import { registerWebhook } from "./webhookDelivery";
import { setPlan, upsertUserByTgChat } from "./users";

const NOW = 1_800_000_000;

const paidUser = (db: DB, chatId: string) => {
  const u = upsertUserByTgChat(db, { chatId, username: `u${chatId}` }, NOW);
  setPlan(db, u.id, "paid");
  return u;
};

const keyFor = (
  db: DB,
  userId: number,
  over: { tier?: "realtime" | "delayed"; busTypes?: string[] | null } = {},
) =>
  issueApiKey(db, {
    label: `key-${userId}`,
    tier: over.tier ?? "realtime",
    ownerUserId: userId,
    busTypes: over.busTypes ?? ["large", "consensus"],
  });

describe("我的 webhook · 列表与归属", () => {
  it("只列出自己名下的端点", () => {
    const db = openDb(":memory:");
    const a = paidUser(db, "1");
    const b = paidUser(db, "2");
    const ka = keyFor(db, a.id);
    const kb = keyFor(db, b.id);
    registerWebhook(
      db,
      { apiKeyId: ka.id, url: "https://a.example/hook", secret: "sa" },
      NOW,
    );
    registerWebhook(
      db,
      { apiKeyId: kb.id, url: "https://b.example/hook", secret: "sb" },
      NOW,
    );

    expect(listMyWebhooks(db, a.id).map((w) => w.url)).toEqual([
      "https://a.example/hook",
    ]);
    expect(listMyWebhooks(db, b.id).map((w) => w.url)).toEqual([
      "https://b.example/hook",
    ]);
  });

  // 签名密钥只在注册那一次交给用户；沿用 TgTargetRow 不回显 bot_token 的纪律。
  it("⚠️ 列表不回显 secret", () => {
    const db = openDb(":memory:");
    const u = paidUser(db, "1");
    const k = keyFor(db, u.id);
    registerWebhook(
      db,
      { apiKeyId: k.id, url: "https://a/h", secret: "超级机密" },
      NOW,
    );

    // 经 unknown 中转:MyWebhookRow 本来就没有 secret 字段,直接断言
    // row.secret 会被类型系统判成不可能 —— 而这里要验的正是**运行时**
    // 确实没有它(SELECT 漏写一列就会把它带出来)。
    const row = listMyWebhooks(db, u.id)[0] as unknown as Record<
      string,
      unknown
    >;
    expect(JSON.stringify(row)).not.toContain("超级机密");
    expect(row.secret).toBeUndefined();
  });

  it("⚠️ 越权：别人的端点 ownsWebhook 为 false", () => {
    const db = openDb(":memory:");
    const a = paidUser(db, "1");
    const b = paidUser(db, "2");
    const id = registerWebhook(
      db,
      { apiKeyId: keyFor(db, a.id).id, url: "https://a/h", secret: "s" },
      NOW,
    );
    expect(ownsWebhook(db, a.id, id)).toBe(true);
    expect(ownsWebhook(db, b.id, id)).toBe(false);
  });

  it("不存在的端点 ownsWebhook 为 false", () => {
    const db = openDb(":memory:");
    const u = paidUser(db, "1");
    expect(ownsWebhook(db, u.id, 999)).toBe(false);
  });

  it("端点带上它挂的 key 名，便于用户分辨", () => {
    const db = openDb(":memory:");
    const u = paidUser(db, "7");
    const k = keyFor(db, u.id);
    registerWebhook(
      db,
      { apiKeyId: k.id, url: "https://a/h", secret: "s" },
      NOW,
    );
    expect(listMyWebhooks(db, u.id)[0].keyLabel).toBe("key-" + u.id);
  });
});

describe("我的 webhook · 挂端点前的三道闸", () => {
  it("自己的 realtime key 放行，并交出它的范围", () => {
    const db = openDb(":memory:");
    const u = paidUser(db, "1");
    const k = keyFor(db, u.id, { busTypes: ["large"] });
    expect(checkKeyForWebhook(db, u.id, k.id)).toEqual({
      ok: true,
      scopes: ["large"],
    });
  });

  it("⚠️ 越权：别人的 key 报「不存在」而不是「无权」", () => {
    // 报「无权」等于确认这个 id 真实存在。
    const db = openDb(":memory:");
    const a = paidUser(db, "1");
    const b = paidUser(db, "2");
    const kb = keyFor(db, b.id);
    expect(checkKeyForWebhook(db, a.id, kb.id)).toEqual({
      ok: false,
      error: "key 不存在",
    });
  });

  it("已吊销的 key 拒", () => {
    const db = openDb(":memory:");
    const u = paidUser(db, "1");
    const k = keyFor(db, u.id);
    revokeApiKey(db, k.id);
    expect(checkKeyForWebhook(db, u.id, k.id)).toMatchObject({ ok: false });
  });

  it("delayed tier 拒 —— webhook 只服务 realtime", () => {
    const db = openDb(":memory:");
    const u = paidUser(db, "1");
    const k = keyFor(db, u.id, { tier: "delayed" });
    const r = checkKeyForWebhook(db, u.id, k.id);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("realtime");
  });
});

describe("我的 webhook · 范围不越界", () => {
  it("勾选落在 key 范围内 → 无冲突", () => {
    expect(scopeConflict(["large", "consensus"], ["large"])).toEqual([]);
  });

  // 与订阅裁剪的处置刻意相反：那边静默丢弃（越界只可能是伪造请求），
  // 这边点名报错（用户拿窄 key 挂宽端点是真实误操作，静默会变成
  //「登记成功、永远不投」这种最难排查的配置错误）。
  it("⚠️ 越界项被点名，而不是静默丢弃", () => {
    expect(scopeConflict(["large"], ["large", "consensus"])).toEqual([
      "consensus",
    ]);
  });

  it("合单事件（order）按 large 判：有 large 的 key 能勾，没有的点名报错", () => {
    expect(scopeConflict(["large"], ["order"])).toEqual([]);
    expect(
      scopeConflict(["strategy", "consensus"], ["order", "large"]),
    ).toEqual(["order", "large"]);
    expect(scopeConflict(null, ["order"])).toEqual([]);
  });

  it("key 范围为 null（=全部）时任何勾选都放行", () => {
    expect(scopeConflict(null, ["large", "discovery"])).toEqual([]);
  });

  it("没有勾选时无冲突", () => {
    expect(scopeConflict(["large"], null)).toEqual([]);
    expect(scopeConflict(["large"], [])).toEqual([]);
  });
});
