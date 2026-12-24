import { z } from "zod";
import { readSessionCookie } from "../../../../lib/actor";
import { guardExpensive, isPublicDeployment } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  emailLoginCookie,
  readEmailLoginCookie,
  startEmailLogin,
  verifyEmailLogin,
} from "../../../../lib/emailLogin";
import { sameOrigin } from "../../../../lib/sameOrigin";
import {
  SESSION_COOKIE,
  SESSION_TTL_SEC,
  issueSession,
} from "../../../../lib/sessions";
import { IdentityError } from "../../../../lib/userIdentities";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 邮箱验证码(R18,规则在 lib/emailLogin.ts):
//   POST {action:"start", mode:"login"|"link", email, lang}  发一封带 6 位数字的邮件
//   POST {action:"verify", code}                             核对,登录或绑定
//
// 不管这个邮箱注册过没有,start 的回答都一样:登录和注册本来就是同一件事。

const Body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("start"),
    mode: z.enum(["login", "link"]),
    email: z.string().max(320),
    lang: z.enum(["zh", "en"]),
  }),
  z.object({ action: z.literal("verify"), code: z.string().max(20) }),
]);

// 每分钟;发信另有按邮箱和按天的上限。
const LIMITS = { perIp: 15, global: 120 };

const STATUS: Record<string, number> = {
  email_unavailable: 503,
  email_send_failed: 502,
  email_quota: 503,
  email_cooldown: 429,
  already_logged_in: 409,
  login_required: 401,
};

function json(
  body: unknown,
  status = 200,
  headers: [string, string][] = [],
): Response {
  return Response.json(body, {
    status,
    headers: [["cache-control", "no-store"], ...headers],
  });
}

export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: "invalid_origin" }, 403);
  const type = (req.headers.get("content-type") ?? "").toLowerCase();
  if (!type.startsWith("application/json")) {
    return json({ error: "invalid_content_type" }, 415);
  }
  const limited = guardExpensive(req, "auth-email", LIMITS, {});
  if (limited) return json({ error: "too_many_requests" }, 429);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "invalid_request" }, 400);

  const secure = isPublicDeployment();
  const db = openDb(process.env.DASH_DB || "data.sqlite");
  try {
    const sessionToken = readSessionCookie(req);
    if (parsed.data.action === "start") {
      const started = await startEmailLogin(db, {
        ...parsed.data,
        sessionToken,
      });
      if (started.ok) {
        return json({ ok: true }, 200, [
          ["set-cookie", emailLoginCookie(started.cookie, secure)],
        ]);
      }
      const { reason } = started;
      return json(
        {
          error: reason,
          ...("retryAfterSec" in started
            ? { retryAfterSec: started.retryAfterSec }
            : {}),
        },
        STATUS[reason] ?? 400,
      );
    }

    const verified = verifyEmailLogin(db, {
      cookie: readEmailLoginCookie(req),
      code: parsed.data.code,
      sessionToken,
    });
    if (!verified.ok) {
      return json(
        {
          error: verified.reason,
          ...("attemptsLeft" in verified
            ? { attemptsLeft: verified.attemptsLeft }
            : {}),
        },
        400,
      );
    }
    const headers: [string, string][] = [
      ["set-cookie", emailLoginCookie("", secure)],
    ];
    if (verified.mode === "login") {
      const token = issueSession(
        db,
        verified.user.id,
        Math.floor(Date.now() / 1000),
      );
      headers.push([
        "set-cookie",
        `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_SEC}${secure ? "; Secure" : ""}`,
      ]);
    }
    return json({ ok: true, mode: verified.mode }, 200, headers);
  } catch (e) {
    if (e instanceof IdentityError) return json({ error: e.code }, 409);
    console.error(
      "[/api/auth/email] failed:",
      e instanceof Error ? e.message : String(e),
    );
    return json({ error: "unavailable" }, 500);
  } finally {
    db.close();
  }
}
