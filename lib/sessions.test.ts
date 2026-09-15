import { describe, it, expect, vi } from "vitest";
import { openDb, type DB } from "./db";
import {
  SESSION_TTL_SEC,
  issueSession,
  pruneSessions,
  revokeSession,
  verifySession,
} from "./sessions";
import { createDevUser, setStatus, upsertUserByTgChat } from "./users";

const NOW = 1_800_000_000;

const seedUser = (db: DB, chatId = "100") =>
  upsertUserByTgChat(db, { chatId, username: "alice" }, NOW);

describe("会话签发", () => {
  it("签发后能校验回同一个用户", () => {
    const db = openDb(":memory:");
    const u = seedUser(db);
    const token = issueSession(db, u.id, NOW);
    expect(verifySession(db, token, NOW)?.id).toBe(u.id);
  });

  it("库里存的是摘要,不是原文", () => {
    // 库被读走时(备份泄露、SQL 注入)不能等于所有人的会话被接管。
    const db = openDb(":memory:");
    const u = seedUser(db);
    const token = issueSession(db, u.id, NOW);
    const stored = db.prepare("SELECT token_hash FROM sessions").get() as {
      token_hash: string;
    };
    expect(stored.token_hash).not.toBe(token);
    expect(stored.token_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("每次签发都是不同的 token", () => {
    const db = openDb(":memory:");
    const u = seedUser(db);
    const seen = new Set<string>();
    for (let i = 0; i < 30; i++) seen.add(issueSession(db, u.id, NOW));
    expect(seen.size).toBe(30);
  });

  it("同一用户可有多个并存的会话 —— 多设备登录", () => {
    const db = openDb(":memory:");
    const u = seedUser(db);
    const a = issueSession(db, u.id, NOW);
    const b = issueSession(db, u.id, NOW);
    expect(verifySession(db, a, NOW)?.id).toBe(u.id);
    expect(verifySession(db, b, NOW)?.id).toBe(u.id);
  });
});

describe("会话校验", () => {
  // T6:这是本模块最要紧的一条纪律。session 是**每个请求**都要校验的,
  // 若像 verifyApiKey 那样顺手更新 last_used_at,每一次页面浏览都会变成一次
  // WAL 写事务。api_keys 是低频调用所以无所谓,session 不是。
  it("校验命中时不产生任何写事务", () => {
    const db = openDb(":memory:");
    const u = seedUser(db);
    const token = issueSession(db, u.id, NOW);

    const spy = vi.spyOn(db, "prepare");
    expect(verifySession(db, token, NOW)?.id).toBe(u.id);

    const writes = spy.mock.calls
      .map(([sql]) => String(sql))
      .filter((sql) => /\b(INSERT|UPDATE|DELETE)\b/i.test(sql));
    expect(writes).toEqual([]);
  });

  it("过期会话拒", () => {
    const db = openDb(":memory:");
    const u = seedUser(db);
    const token = issueSession(db, u.id, NOW);
    expect(verifySession(db, token, NOW + SESSION_TTL_SEC + 1)).toBeNull();
  });

  it("有效期最后一秒仍可用", () => {
    const db = openDb(":memory:");
    const u = seedUser(db);
    const token = issueSession(db, u.id, NOW);
    expect(verifySession(db, token, NOW + SESSION_TTL_SEC)?.id).toBe(u.id);
  });

  it("未知 token 与空 token 都拒", () => {
    const db = openDb(":memory:");
    seedUser(db);
    expect(verifySession(db, "伪造的", NOW)).toBeNull();
    expect(verifySession(db, "", NOW)).toBeNull();
  });

  it("吊销后立刻失效", () => {
    const db = openDb(":memory:");
    const u = seedUser(db);
    const token = issueSession(db, u.id, NOW);
    revokeSession(db, token);
    expect(verifySession(db, token, NOW)).toBeNull();
  });

  it("吊销一个不影响同用户的其他会话", () => {
    const db = openDb(":memory:");
    const u = seedUser(db);
    const a = issueSession(db, u.id, NOW);
    const b = issueSession(db, u.id, NOW);
    revokeSession(db, a);
    expect(verifySession(db, a, NOW)).toBeNull();
    expect(verifySession(db, b, NOW)?.id).toBe(u.id);
  });

  // 封禁必须**立刻**生效。若这里把封禁用户交还给调用方,那么每一个消费
  // session 的地方都得自己记得查 status —— 漏掉任何一处,封禁就形同虚设。
  it("被封禁用户的会话当场失效,无需等它过期", () => {
    const db = openDb(":memory:");
    const u = seedUser(db);
    const token = issueSession(db, u.id, NOW);
    setStatus(db, u.id, "suspended");
    expect(verifySession(db, token, NOW)).toBeNull();
  });

  it("解封后原会话恢复可用", () => {
    const db = openDb(":memory:");
    const u = seedUser(db);
    const token = issueSession(db, u.id, NOW);
    setStatus(db, u.id, "suspended");
    setStatus(db, u.id, "active");
    expect(verifySession(db, token, NOW)?.id).toBe(u.id);
  });

  it("用户行被删后,遗留会话不再能换出身份", () => {
    const db = openDb(":memory:");
    const u = seedUser(db);
    const token = issueSession(db, u.id, NOW);
    db.prepare("DELETE FROM users WHERE id = ?").run(u.id);
    expect(verifySession(db, token, NOW)).toBeNull();
  });

  it("dev 用户若被授予会话也能校验通过", () => {
    const db = openDb(":memory:");
    const dev = createDevUser(db, "mm-mobile", NOW);
    const token = issueSession(db, dev.id, NOW);
    expect(verifySession(db, token, NOW)?.plan).toBe("dev");
  });
});

describe("会话清理", () => {
  it("只删过期行", () => {
    const db = openDb(":memory:");
    const u = seedUser(db);
    issueSession(db, u.id, NOW - SESSION_TTL_SEC - 100);
    const fresh = issueSession(db, u.id, NOW);

    expect(pruneSessions(db, NOW)).toBe(1);
    expect(verifySession(db, fresh, NOW)?.id).toBe(u.id);
  });

  it("没有可清的行时返回 0", () => {
    const db = openDb(":memory:");
    const u = seedUser(db);
    issueSession(db, u.id, NOW);
    expect(pruneSessions(db, NOW)).toBe(0);
  });
});
