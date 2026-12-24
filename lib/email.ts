// 发邮件(R18,2026-12-24)。眼下只有登录验证码用它。
//
// 走 Resend 的 HTTPS 接口,不走 SMTP:不少云主机封了发信端口,而 HTTPS 一定出得去,也不用多装
// 一个依赖。两项环境变量都配了才算开通;没配时登录页上不出现邮箱这一栏,别的都照常。
//
//   RESEND_API_KEY  re_… 开头的钥匙,只给「发送」权限就够
//   EMAIL_FROM      发件人,要用在 Resend 里验证过的域名,如 WhaleWatch <login@your-site.example>
//
// 日志里只写状态码和对方给的错误名,不写收件人、主题和正文:正文里有验证码。

import type { EnvLike } from "./apiGuard";

const ENDPOINT = "https://api.resend.com/emails";
const TIMEOUT_MS = 10_000;

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export class EmailError extends Error {
  constructor(readonly code: "not_configured" | "send_failed") {
    super(code);
    this.name = "EmailError";
  }
}

/** `名字 <a@b.c>` 或 `a@b.c`,不含换行。 */
const FROM =
  /^(?:[^<>\r\n]{1,100}<[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>|[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)$/;

export function emailStatus(env: EnvLike = process.env): {
  configured: boolean;
  missing: string[];
} {
  const missing: string[] = [];
  if (!env.RESEND_API_KEY?.trim()) missing.push("RESEND_API_KEY");
  if (!FROM.test(env.EMAIL_FROM?.trim() ?? "")) missing.push("EMAIL_FROM");
  return { configured: missing.length === 0, missing };
}

/** 对方收下了才返回;没配、超时、被拒都抛 EmailError。不重试:人会自己再点一次。 */
export async function sendEmail(
  message: EmailMessage,
  env: EnvLike = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  if (!emailStatus(env).configured) throw new EmailError("not_configured");
  let response: Response;
  try {
    response = await fetchFn(ENDPOINT, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        authorization: `Bearer ${env.RESEND_API_KEY!.trim()}`,
        "content-type": "application/json",
        // 不带 User-Agent 的请求会被拒(403)。
        "user-agent": "whalewatch",
      },
      body: JSON.stringify({
        from: env.EMAIL_FROM!.trim(),
        to: [message.to],
        subject: message.subject,
        text: message.text,
        html: message.html,
      }),
    });
  } catch (e) {
    console.error(
      `[email] send failed: ${e instanceof Error ? e.name : "unknown"}`,
    );
    throw new EmailError("send_failed");
  }
  if (response.ok) return;
  const body = (await response.json().catch(() => null)) as {
    name?: unknown;
  } | null;
  const name =
    typeof body?.name === "string" && /^[a-z_]{1,60}$/.test(body.name)
      ? body.name
      : "unknown";
  console.error(`[email] send refused: HTTP ${response.status} ${name}`);
  throw new EmailError("send_failed");
}
