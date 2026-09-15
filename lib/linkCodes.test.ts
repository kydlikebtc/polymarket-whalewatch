import { describe, it, expect } from "vitest";
import { openDb } from "./db";
import {
  LOGIN_CODE_TTL_SEC,
  consumeLoginCode,
  issueLoginCode,
  pruneLoginCodes,
} from "./linkCodes";

const NOW = 1_800_000_000;
const TG = { chatId: "12345", username: "alice" };

describe("登录码签发", () => {
  it("签发的码落库并带上签发时就确定的归属", () => {
    const db = openDb(":memory:");
    const code = issueLoginCode(db, TG, NOW);
    expect(code).toBeTruthy();
    const row = db
      .prepare("SELECT tg_chat_id, tg_username, consumed_at FROM tg_link_codes")
      .get() as {
      tg_chat_id: string;
      tg_username: string | null;
      consumed_at: number | null;
    };
    expect(row.tg_chat_id).toBe("12345");
    expect(row.tg_username).toBe("alice");
    expect(row.consumed_at).toBeNull();
  });

  it("码有足够熵 —— 不是可手输的短码", () => {
    // 深链投递让码无需人类可读,于是可以做到高熵。若有人为了「方便手输」
    // 把它改短,爆破成本会塌方(见设计 §5),这条断言就是那道闸。
    const db = openDb(":memory:");
    expect(issueLoginCode(db, TG, NOW).length).toBeGreaterThanOrEqual(16);
  });

  it("同一个码不会签发两次", () => {
    const db = openDb(":memory:");
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      seen.add(issueLoginCode(db, { chatId: String(i) }, NOW));
    }
    expect(seen.size).toBe(50);
  });

  it("同一个 chat 再次签发,旧码当场失效", () => {
    // 否则私聊里会堆着一串都能用的登录链接,每一条都是一个未过期的凭证 ——
    // 用户往上翻历史消息点到旧链接也应当登不进去。
    const db = openDb(":memory:");
    const first = issueLoginCode(db, TG, NOW);
    const second = issueLoginCode(db, TG, NOW + 1);

    expect(consumeLoginCode(db, first, NOW + 2)).toEqual({
      ok: false,
      reason: "unknown",
    });
    expect(consumeLoginCode(db, second, NOW + 2)).toMatchObject({ ok: true });
  });

  it("只作废自己的旧码,不碰别人的", () => {
    const db = openDb(":memory:");
    const other = issueLoginCode(db, { chatId: "999" }, NOW);
    issueLoginCode(db, TG, NOW);
    issueLoginCode(db, TG, NOW + 1);
    expect(consumeLoginCode(db, other, NOW + 2)).toMatchObject({ ok: true });
  });
});

describe("登录码消费", () => {
  it("消费成功后交出归属", () => {
    const db = openDb(":memory:");
    const code = issueLoginCode(db, TG, NOW);
    expect(consumeLoginCode(db, code, NOW + 10)).toEqual({
      ok: true,
      chatId: "12345",
      username: "alice",
    });
  });

  it("没有 username 的用户消费后拿到 null", () => {
    const db = openDb(":memory:");
    const code = issueLoginCode(db, { chatId: "777" }, NOW);
    expect(consumeLoginCode(db, code, NOW)).toEqual({
      ok: true,
      chatId: "777",
      username: null,
    });
  });

  it("同一个码消费两次 —— 第二次拒", () => {
    const db = openDb(":memory:");
    const code = issueLoginCode(db, TG, NOW);
    expect(consumeLoginCode(db, code, NOW)).toMatchObject({ ok: true });
    expect(consumeLoginCode(db, code, NOW)).toEqual({
      ok: false,
      reason: "consumed",
    });
  });

  it("过期码拒", () => {
    const db = openDb(":memory:");
    const code = issueLoginCode(db, TG, NOW);
    expect(consumeLoginCode(db, code, NOW + LOGIN_CODE_TTL_SEC + 1)).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  it("恰好卡在有效期最后一秒仍可用", () => {
    const db = openDb(":memory:");
    const code = issueLoginCode(db, TG, NOW);
    expect(consumeLoginCode(db, code, NOW + LOGIN_CODE_TTL_SEC)).toMatchObject({
      ok: true,
    });
  });

  it("未知码拒", () => {
    const db = openDb(":memory:");
    expect(consumeLoginCode(db, "根本不存在", NOW)).toEqual({
      ok: false,
      reason: "unknown",
    });
  });

  it("空码拒 —— 不因空串意外命中", () => {
    const db = openDb(":memory:");
    expect(consumeLoginCode(db, "", NOW)).toEqual({
      ok: false,
      reason: "unknown",
    });
  });

  it("过期后又被消费,不会把过期误报成已消费", () => {
    // reason 会直接变成给用户看的文案(「链接过期了,回 Telegram 重发
    // /login」vs「这个链接已经用过了」),报错原因串了会把人指向错误的动作。
    const db = openDb(":memory:");
    const code = issueLoginCode(db, TG, NOW);
    consumeLoginCode(db, code, NOW + LOGIN_CODE_TTL_SEC + 1);
    expect(consumeLoginCode(db, code, NOW + LOGIN_CODE_TTL_SEC + 2)).toEqual({
      ok: false,
      reason: "expired",
    });
  });
});

describe("登录码清理", () => {
  it("只删过期行,不碰仍在有效期内的", () => {
    const db = openDb(":memory:");
    issueLoginCode(db, { chatId: "1" }, NOW - LOGIN_CODE_TTL_SEC - 100);
    issueLoginCode(db, { chatId: "2" }, NOW);

    expect(pruneLoginCodes(db, NOW)).toBe(1);
    const left = db.prepare("SELECT tg_chat_id FROM tg_link_codes").all() as {
      tg_chat_id: string;
    }[];
    expect(left.map((r) => r.tg_chat_id)).toEqual(["2"]);
  });

  it("已消费的行也一并清掉 —— 它再没有用处", () => {
    const db = openDb(":memory:");
    const code = issueLoginCode(db, TG, NOW);
    consumeLoginCode(db, code, NOW);
    expect(pruneLoginCodes(db, NOW)).toBe(1);
  });

  it("没有可清的行时返回 0", () => {
    const db = openDb(":memory:");
    issueLoginCode(db, TG, NOW);
    expect(pruneLoginCodes(db, NOW)).toBe(0);
  });
});
