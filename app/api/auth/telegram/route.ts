import { openDb } from "../../../../lib/db";
import { redirectLocal } from "../../../../lib/httpRedirect";
import { verifyTelegramLogin } from "../../../../lib/telegramLogin";
import { SESSION_COOKIE, issueSession } from "../../../../lib/sessions";
import { upsertUserByTgChat } from "../../../../lib/users";
import { isPublicDeployment } from "../../../../lib/apiGuard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DB_PATH = process.env.DASH_DB || "data.sqlite";

// Telegram Login Widget 的回调端点(2026-09-15)。
//
// ⚠️ **2026-09-16 起本端点没有站内入口**:登录页的 Login Widget 已按产品
// 决定移除(app/login/LoginView.tsx),而 Widget 是唯一会把浏览器带到这里的
// 东西。保留它是因为 HMAC 验签那套(lib/telegramLogin.ts + 测试)完整可用,
// 想恢复 Widget 时只要把组件加回去;没有入口也不构成风险 —— 没有 Telegram
// 的有效签名,本端点只会 302 回 /login。
// 要彻底下线的话,连 lib/telegramLogin.ts 及其测试一起删。
//
// 与 /api/auth/login(bot 发码)是两条并存路径,**共用同一个落点**:
// upsertUserByTgChat + issueSession。Widget 回调里的 `id` 就是 tg_chat_id,
// 于是同一个人无论从哪条路径进来都是同一个账号,不会分裂成两个。
//
// 提权红线同样适用:这条路径也**只产出 plan='free'**(由 upsertUserByTgChat
// 保证,它从不碰既有行的 plan/status)。

function fail(reason: string): Response {
  return redirectLocal("/login", { e: reason });
}

export async function GET(req: Request) {
  // 收下**全部** query 参数 —— 签名覆盖收到的所有字段,挑着取会让 Telegram
  // 新增字段的那天全线验签失败。
  const fields: Record<string, string> = {};
  new URL(req.url).searchParams.forEach((v, k) => {
    fields[k] = v;
  });

  const nowSec = Math.floor(Date.now() / 1000);
  const r = verifyTelegramLogin(
    fields,
    process.env.TELEGRAM_BOT_TOKEN ?? "",
    nowSec,
  );
  if (!r.ok) {
    // 校验失败的四种原因里,只有 expired 对用户是可行动的("重试一次")。
    // 其余(伪造签名/字段残缺/未配置)都归到通用无效 —— 不向可能的攻击者
    // 反馈"你差在哪一步"。
    return fail(r.reason === "expired" ? "expired" : "unknown");
  }

  const db = openDb(DB_PATH);
  try {
    const user = upsertUserByTgChat(
      db,
      { chatId: r.chatId, username: r.username ?? undefined },
      nowSec,
    );
    const token = issueSession(db, user.id, nowSec);

    const parts = [
      `${SESSION_COOKIE}=${token}`,
      "HttpOnly",
      "SameSite=Lax",
      "Path=/",
      "Max-Age=2592000",
    ];
    if (isPublicDeployment()) parts.push("Secure");

    return redirectLocal("/me", undefined, { "Set-Cookie": parts.join("; ") });
  } finally {
    db.close();
  }
}
