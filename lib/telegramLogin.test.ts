import { describe, it, expect } from "vitest";
// Bare specifier on purpose — see lib/telegram.ts 头注。
import { createHash, createHmac } from "crypto";
import { TG_LOGIN_MAX_AGE_SEC, verifyTelegramLogin } from "./telegramLogin";

const BOT_TOKEN = "123456:TEST_TOKEN";
const NOW = 1_800_000_000;

/** 按 Telegram 的算法给一组字段算出合法签名 —— 测试里"扮演 Telegram"。 */
function sign(
  fields: Record<string, string>,
  botToken = BOT_TOKEN,
): Record<string, string> {
  const checkString = Object.keys(fields)
    .sort()
    .map((k) => `${k}=${fields[k]}`)
    .join("\n");
  const secret = createHash("sha256").update(botToken).digest();
  const hash = createHmac("sha256", secret).update(checkString).digest("hex");
  return { ...fields, hash };
}

const validFields = (over: Record<string, string> = {}) => ({
  id: "6190386339",
  first_name: "Alice",
  username: "alice_tg",
  auth_date: String(NOW),
  ...over,
});

describe("Telegram Login Widget 回调校验", () => {
  it("合法签名通过，交出 chat id 与 username", () => {
    const r = verifyTelegramLogin(sign(validFields()), BOT_TOKEN, NOW);
    expect(r).toEqual({
      ok: true,
      chatId: "6190386339",
      username: "alice_tg",
    });
  });

  it("没有 username 时交出 null，不编造", () => {
    const f = validFields();
    delete (f as Record<string, string>).username;
    const r = verifyTelegramLogin(sign(f), BOT_TOKEN, NOW);
    expect(r).toMatchObject({ ok: true, username: null });
  });

  // —— 以下每一条都是「伪造登录」的具体形态 ——

  it("⚠️ 篡改任一字段即失效（签名覆盖全部字段）", () => {
    const signed = sign(validFields());
    const tampered = { ...signed, id: "999" }; // 冒充别人
    expect(verifyTelegramLogin(tampered, BOT_TOKEN, NOW)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("⚠️ 用别的 bot token 签的名不认", () => {
    const signed = sign(validFields(), "999:OTHER_BOT");
    expect(verifyTelegramLogin(signed, BOT_TOKEN, NOW)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("⚠️ a 64-character hash that isn't hex is refused, not a crash", () => {
    const signed = sign(validFields());
    for (const hash of [
      "é".repeat(64),
      "Z".repeat(64),
      signed.hash.toUpperCase(),
    ]) {
      expect(verifyTelegramLogin({ ...signed, hash }, BOT_TOKEN, NOW)).toEqual({
        ok: false,
        reason: "bad_signature",
      });
    }
  });

  it("⚠️ 裸参数（没有 hash）一律拒", () => {
    expect(verifyTelegramLogin(validFields(), BOT_TOKEN, NOW)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("⚠️ 过期的授权拒 —— 防重放", () => {
    // 抓到一次合法回调 URL 的人，不能在一天后拿它再登一次。
    const signed = sign(validFields());
    expect(
      verifyTelegramLogin(signed, BOT_TOKEN, NOW + TG_LOGIN_MAX_AGE_SEC + 1),
    ).toEqual({ ok: false, reason: "expired" });
  });

  it("有效期边界内仍通过", () => {
    const signed = sign(validFields());
    expect(
      verifyTelegramLogin(signed, BOT_TOKEN, NOW + TG_LOGIN_MAX_AGE_SEC),
    ).toMatchObject({ ok: true });
  });

  it("未来时间戳（时钟偏差）给一点宽容，但不无限", () => {
    expect(
      verifyTelegramLogin(sign(validFields()), BOT_TOKEN, NOW - 60),
    ).toMatchObject({ ok: true });
    expect(
      verifyTelegramLogin(sign(validFields()), BOT_TOKEN, NOW - 3600),
    ).toEqual({ ok: false, reason: "expired" });
  });

  it("缺 id 或 auth_date 拒", () => {
    const noId = validFields();
    delete (noId as Record<string, string>).id;
    expect(verifyTelegramLogin(sign(noId), BOT_TOKEN, NOW)).toEqual({
      ok: false,
      reason: "malformed",
    });

    const noDate = validFields();
    delete (noDate as Record<string, string>).auth_date;
    expect(verifyTelegramLogin(sign(noDate), BOT_TOKEN, NOW)).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  it("auth_date 不是数字拒", () => {
    expect(
      verifyTelegramLogin(
        sign(validFields({ auth_date: "不是数字" })),
        BOT_TOKEN,
        NOW,
      ),
    ).toEqual({ ok: false, reason: "malformed" });
  });

  it("未配置 bot token 时一律拒 —— fail closed", () => {
    expect(verifyTelegramLogin(sign(validFields()), "", NOW)).toEqual({
      ok: false,
      reason: "not_configured",
    });
  });

  // Telegram 将来可能往回调里加字段。签名必须覆盖**收到的全部字段**，
  // 只挑已知字段算会让新字段一出现就全线验签失败。
  it("Telegram 新增未知字段时仍能验过", () => {
    const withExtra = sign(
      validFields({ photo_url: "https://t.me/i/x.jpg", some_new_field: "v" }),
    );
    expect(verifyTelegramLogin(withExtra, BOT_TOKEN, NOW)).toMatchObject({
      ok: true,
    });
  });
});
