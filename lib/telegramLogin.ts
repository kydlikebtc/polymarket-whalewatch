// Bare specifier on purpose: the worktree/webpack dev fallback can't resolve
// the "node:" scheme in server bundles (UnhandledSchemeError), while bare
// builtin names work in webpack AND turbopack.
import { createHash, createHmac, timingSafeEqual } from "crypto";

// Telegram Login Widget 的回调校验(2026-09-15)。
//
// 与 bot 发码流程(lib/linkCodes.ts)是**两条并存的登录路径**,不是替换:
//
//   Widget —— 生产主路径。全程不离开浏览器,一次点击。要求 bot 在 BotFather
//     里 /setdomain 绑定了本站域名,**localhost 不被接受**。
//   bot 发码 —— 本地开发的唯一可用路径,也是 Widget 被浏览器扩展拦掉时的兜底;
//     对本来就在 Telegram 里的频道用户反而更近。
//
// 为什么 Widget 不需要防会话固定:它没有「码已签发、归属未定」的中间态。
// Telegram 直接把签名结果回调到**发起授权的那个浏览器**,签名用 bot token
// 派生的密钥算出,第三方既伪造不出也插不进来。
//
// 算法(Telegram 官方 https://core.telegram.org/widgets/login#checking-authorization):
//   data_check_string = 除 hash 外的所有字段按 key 字母序排,"k=v" 用 \n 连接
//   secret_key        = SHA256(bot_token)
//   expected          = HMAC_SHA256(data_check_string, secret_key)

/**
 * 授权结果的可用时长。
 *
 * Telegram 官方示例用 86400s,那是给「验证用户身份」的宽松场景。这里是**登录**:
 * 回调 URL 带着完整签名,落进浏览器历史、日志、Referer 都可能,放一天等于给了
 * 一天的重放窗口。5 分钟足够任何真实的授权往返。
 */
export const TG_LOGIN_MAX_AGE_SEC = 300;

/** 允许的时钟超前量 —— 服务器比 Telegram 慢时 auth_date 会落在"未来"。 */
const CLOCK_SKEW_SEC = 120;

export type TgLoginResult =
  | { ok: true; chatId: string; username: string | null }
  | {
      ok: false;
      reason: "not_configured" | "malformed" | "bad_signature" | "expired";
    };

/**
 * 校验一次 Login Widget 回调。
 *
 * `fields` 是回调 query 的**全部**参数(含 hash)。签名覆盖收到的所有字段 ——
 * 只挑已知字段计算,会在 Telegram 新增回调字段的那天让全站登录一起失效。
 */
export function verifyTelegramLogin(
  fields: Record<string, string>,
  botToken: string,
  nowSec: number,
): TgLoginResult {
  if (!botToken.trim()) return { ok: false, reason: "not_configured" };

  const { hash, ...rest } = fields;
  if (!hash) return { ok: false, reason: "bad_signature" };

  const checkString = Object.keys(rest)
    .sort()
    .map((k) => `${k}=${rest[k]}`)
    .join("\n");

  const secret = createHash("sha256").update(botToken).digest();
  const expected = createHmac("sha256", secret)
    .update(checkString)
    .digest("hex");

  // 常量时间比较:两串都是 64 个十六进制字符才比。只比字符数不够 —— 64 个
  // 多字节字符的 Buffer 更长,timingSafeEqual 会抛错,伪造的请求就成了 500。
  if (
    !/^[0-9a-f]{64}$/.test(hash) ||
    !timingSafeEqual(Buffer.from(hash), Buffer.from(expected))
  ) {
    return { ok: false, reason: "bad_signature" };
  }

  // —— 签名有效之后才看内容:先证明数据来自 Telegram,再解释它。 ——
  const id = rest.id;
  const authDate = Number(rest.auth_date);
  if (!id || !rest.auth_date || !Number.isFinite(authDate)) {
    return { ok: false, reason: "malformed" };
  }

  const age = nowSec - authDate;
  if (age > TG_LOGIN_MAX_AGE_SEC || age < -CLOCK_SKEW_SEC) {
    return { ok: false, reason: "expired" };
  }

  return { ok: true, chatId: id, username: rest.username || null };
}
