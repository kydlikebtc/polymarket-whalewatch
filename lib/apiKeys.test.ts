import { describe, it, expect } from "vitest";
import { openDb, type DB } from "./db";
import { createDevUser, listUsers } from "./users";
import {
  countOwnerlessKeys,
  migrateKeysToDevUsers,
  issueApiKey,
  listApiKeys,
  revokeApiKey,
  verifyApiKey,
  parseBusTypes,
  keyAllows,
  endpointPushes,
  KEY_SCOPES,
  PUSHABLE_TYPES,
} from "./apiKeys";

// 对外信号批次 2:多租户只读密钥。明文只在签发瞬间存在(库里只有 sha256),
// 单 key 可吊销 —— 这正是放弃「env 单 token 管全部订户」的原因。

describe("apiKeys — 签发/校验/吊销", () => {
  it("签发返回明文一次,verify 往返成功并更新 last_used_at", () => {
    const db = openDb(":memory:");
    createDevUser(db, "test-consumer", 1000);
    const issued = issueApiKey(db, { label: "订户A", tier: "realtime", ownerUserId: 1 }, 1000);
    expect(issued.key).toMatch(/^wlk_/);
    const info = verifyApiKey(db, issued.key, 2000);
    // 未指定订阅范围 = 不限(busTypes: null)。
    expect(info).toEqual({
      id: issued.id,
      label: "订户A",
      tier: "realtime",
      busTypes: null,
    });
    const row = db
      .prepare("SELECT last_used_at, key_hash FROM api_keys WHERE id = ?")
      .get(issued.id) as { last_used_at: number; key_hash: string };
    expect(row.last_used_at).toBe(2000);
    // 库里绝无明文。
    expect(row.key_hash).not.toContain(issued.key);
    expect(row.key_hash).toHaveLength(64); // sha256 hex
    db.close();
  });

  it("错 token / 空 token → null;两次签发的 key 互不相同", () => {
    const db = openDb(":memory:");
    createDevUser(db, "test-consumer", 1000);
    const a = issueApiKey(db, { label: "a", tier: "delayed", ownerUserId: 1 }, 1000);
    const b = issueApiKey(db, { label: "b", tier: "delayed", ownerUserId: 1 }, 1000);
    expect(a.key).not.toBe(b.key);
    expect(verifyApiKey(db, "wlk_不存在", 2000)).toBeNull();
    expect(verifyApiKey(db, "", 2000)).toBeNull();
    db.close();
  });

  it("吊销即失效;重复吊销/未知 id 返回 false", () => {
    const db = openDb(":memory:");
    createDevUser(db, "test-consumer", 1000);
    const issued = issueApiKey(db, { label: "a", tier: "delayed", ownerUserId: 1 }, 1000);
    expect(verifyApiKey(db, issued.key, 1500)).not.toBeNull();
    expect(revokeApiKey(db, issued.id, 2000)).toBe(true);
    expect(verifyApiKey(db, issued.key, 2500)).toBeNull();
    expect(revokeApiKey(db, issued.id, 3000)).toBe(false);
    expect(revokeApiKey(db, 999, 3000)).toBe(false);
    db.close();
  });

  it("未知 tier 值按 delayed 兜底(宁降级不越权)", () => {
    const db = openDb(":memory:");
    createDevUser(db, "test-consumer", 1000);
    const issued = issueApiKey(db, { label: "a", tier: "realtime", ownerUserId: 1 }, 1000);
    db.prepare("UPDATE api_keys SET tier = 'vip???' WHERE id = ?").run(
      issued.id,
    );
    expect(verifyApiKey(db, issued.key, 2000)?.tier).toBe("delayed");
    db.close();
  });

  it("listApiKeys:无明文无 hash,含 tier/吊销态/使用时间", () => {
    const db = openDb(":memory:");
    createDevUser(db, "test-consumer", 1000);
    const a = issueApiKey(db, { label: "a", tier: "realtime", ownerUserId: 1 }, 1000);
    issueApiKey(db, { label: "b", tier: "delayed", ownerUserId: 1 }, 1100);
    revokeApiKey(db, a.id, 1200);
    const rows = listApiKeys(db);
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(JSON.stringify(r)).not.toContain("wlk_");
      expect(
        Object.keys(r as unknown as Record<string, unknown>),
      ).not.toContain("key_hash");
    }
    const ra = rows.find((r) => r.label === "a");
    expect(ra?.revokedAt).toBe(1200);
    db.close();
  });
});

describe("订阅范围(bus_types)", () => {
  it("签发时可指定订阅类型,校验时原样取回", () => {
    const db = openDb(":memory:");
    createDevUser(db, "test-consumer", 1000);
    const k = issueApiKey(db, {
      label: "只要大单和共识",
      tier: "realtime",
      busTypes: ["large", "consensus"],
      ownerUserId: 1,
    });
    expect(verifyApiKey(db, k.key)?.busTypes).toEqual(["large", "consensus"]);
  });

  it("不指定 / 空数组 = 不限(既有 key 升级后语义不变)", () => {
    const db = openDb(":memory:");
    createDevUser(db, "test-consumer", 1000);
    const a = issueApiKey(db, { label: "全量", tier: "realtime", ownerUserId: 1 });
    const b = issueApiKey(db, { label: "空数组", tier: "delayed", busTypes: [], ownerUserId: 1 });
    expect(verifyApiKey(db, a.key)?.busTypes).toBeNull();
    // 「没勾任何类型」只能理解为「不限」——存成空数组会变成什么都收不到。
    expect(verifyApiKey(db, b.key)?.busTypes).toBeNull();
  });

  it("坏值回落不限 —— 宁可多给,也不让存坏的字段静默切断数据流", () => {
    expect(parseBusTypes("not-json{")).toBeNull();
    expect(parseBusTypes('{"a":1}')).toBeNull();
    expect(parseBusTypes("[]")).toBeNull();
    expect(parseBusTypes('["large",7,"consensus"]')).toEqual([
      "large",
      "consensus",
    ]);
  });

  it("keyAllows:不限放行一切,指定则只放行列内", () => {
    expect(keyAllows(null, "large")).toBe(true);
    expect(keyAllows([], "large")).toBe(true);
    expect(keyAllows(["large"], "large")).toBe(true);
    expect(keyAllows(["large"], "consensus")).toBe(false);
    expect(keyAllows(["strategy"], "strategy")).toBe(true);
  });

  it("endpointPushes:与 keyAllows 同一判断,但域不同", () => {
    expect(endpointPushes(null, "large")).toBe(true);
    expect(endpointPushes(["large"], "consensus")).toBe(false);
  });
});

// --- 两个域必须分开(2026-08-21)---------------------------------------------
//
// 「这把 key 能访问什么」与「这个 webhook 端点推什么事件」实现恰好相同(列表包含
// 判断),于是长期共用一个函数。但域早就分叉了:深度卡是 key 能访问的能力,却
// **没有事件可推** —— 当初把 market 塞进来时的别扭、以及 /manage 里范围清单被迫
// 拆成两份,根源都在这里。

describe("权限域", () => {
  it("market 是 key 范围,但不是可推送事件类型", () => {
    expect(KEY_SCOPES).toContain("market");
    expect(PUSHABLE_TYPES).not.toContain("market");
  });

  it("可推送类型全部也是 key 范围 —— 反过来不成立", () => {
    // key 能授予的 ⊇ 能推送的:能推给你的,必然得先允许你拿。
    for (const t of PUSHABLE_TYPES) {
      expect(KEY_SCOPES).toContain(t);
    }
    expect(KEY_SCOPES.length).toBeGreaterThan(PUSHABLE_TYPES.length);
  });

  it("可推送类型 = bus 三类 + 策略信号 —— 与 webhook 端点的实际值域对齐", () => {
    expect([...PUSHABLE_TYPES].sort()).toEqual([
      "consensus",
      "discovery",
      "large",
      "strategy",
    ]);
  });
});

// --- T11 存量 key 收编到 dev 用户(2026-09-15 批次 3)----------------------
describe("存量 key 迁移到 dev 用户", () => {
  const seedOrphan = (db: DB, label: string) =>
    db
      .prepare(
        "INSERT INTO api_keys (key_hash, label, tier, created_at) VALUES (?, ?, 'realtime', 1)",
      )
      .run(`hash_${label}`, label);

  it("每个存量 key 迁出一个同名 dev 用户", () => {
    const db = openDb(":memory:");
    seedOrphan(db, "mm-mobile");
    seedOrphan(db, "另一个消费者");

    expect(migrateKeysToDevUsers(db, 1_800_000_000)).toBe(2);

    const users = listUsers(db);
    expect(users).toHaveLength(2);
    expect(users.every((u) => u.plan === "dev")).toBe(true);
    expect(users.map((u) => u.label).sort()).toEqual(
      ["mm-mobile", "另一个消费者"].sort(),
    );
  });

  it("迁移后没有无主 key —— 这条断言也在运行时跑", () => {
    const db = openDb(":memory:");
    seedOrphan(db, "mm-mobile");
    migrateKeysToDevUsers(db, 1_800_000_000);
    expect(countOwnerlessKeys(db)).toBe(0);
  });

  it("幂等:重复执行不再产生新用户", () => {
    const db = openDb(":memory:");
    seedOrphan(db, "mm-mobile");
    migrateKeysToDevUsers(db, 1_800_000_000);
    expect(migrateKeysToDevUsers(db, 1_800_000_000)).toBe(0);
    expect(listUsers(db)).toHaveLength(1);
  });

  it("上次跑到一半中断:同 label 的 dev 用户被复用,不建第二个", () => {
    const db = openDb(":memory:");
    seedOrphan(db, "mm-mobile");
    migrateKeysToDevUsers(db, 1_800_000_000);
    // 再来一个同 label 的存量 key（同一消费者换发的新 key）
    db.prepare(
      "INSERT INTO api_keys (key_hash, label, tier, created_at) VALUES ('h2', 'mm-mobile', 'realtime', 1)",
    ).run();
    migrateKeysToDevUsers(db, 1_800_000_000);
    expect(listUsers(db)).toHaveLength(1);
    expect(countOwnerlessKeys(db)).toBe(0);
  });

  it("空库是 no-op", () => {
    const db = openDb(":memory:");
    expect(migrateKeysToDevUsers(db, 1_800_000_000)).toBe(0);
  });

  it("新签发的 key 必须带 owner —— 迁移后不再有无主 key 的入口", () => {
    const db = openDb(":memory:");
    const dev = createDevUser(db, "新消费者", 1_800_000_000);
    issueApiKey(db, { label: "k", tier: "realtime", ownerUserId: dev.id });
    expect(countOwnerlessKeys(db)).toBe(0);
    expect(listApiKeys(db, dev.id)).toHaveLength(1);
    expect(listApiKeys(db, 999)).toHaveLength(0);
  });
});
