// Bare specifier on purpose: the worktree/webpack dev fallback can't resolve
// the "node:" scheme in server bundles (UnhandledSchemeError), while bare
// builtin names work in webpack AND turbopack.
import { createHash, randomBytes, randomInt, timingSafeEqual } from "crypto";
import type { EnvLike } from "./apiGuard";
import type { DB } from "./db";
import { EmailError, emailStatus, sendEmail, type EmailMessage } from "./email";
import { verifySession } from "./sessions";
import {
  linkEmailIdentity,
  loginWithEmailIdentity,
  normalizeEmail,
} from "./userIdentities";
import { getUser, type UserRow } from "./users";

// 邮箱验证码登录和绑定(R18,2026-12-24)。
//
// 流程:填邮箱 → 发一封带 6 位数字的邮件 → 在**同一个浏览器**里填进来。
//
// 为什么绑浏览器:要码的那一刻给浏览器一个随机的 cookie,库里只存它的哈希,和「cookie + 数字」
// 的哈希。于是:
//   - 光有邮件里的数字没用(转发、截图、被人看到肩膀后面),得是要码的那个浏览器;
//   - 替别人的邮箱要码也没用,数字到不了要码的人手里;
//   - 库被人看到也认不出数字:6 位数字能穷举,但哈希里掺着只在浏览器里的那一截。
// 邮件里不放链接:点链接的浏览器往往不是要码的那个(手机邮件 App 的内置浏览器),也省得教人点
// 邮件里的登录链接。
//
// 猜数字:一个码最多试 5 次,一个邮箱一小时最多要 5 个码,所以一小时最多猜 25 次、共一百万种。
//
// 发信额度:一个邮箱 60 秒一封、一小时 5 封;全站 24 小时 EMAIL_DAILY_LIMIT 封(默认 90,Resend
// 免费档一天 100 封)。到顶时如实说,Telegram 和 Discord 照常能登录。

export const EMAIL_LOGIN_COOKIE = "ww_email_login";
export const EMAIL_CODE_TTL_SEC = 600;
export const EMAIL_CODE_ATTEMPTS = 5;
const COOLDOWN_SEC = 60;
const HOUR_SEC = 3600;
const PER_EMAIL_HOUR = 5;
const DAY_SEC = 86_400;
const DEFAULT_DAILY_LIMIT = 90;

export type EmailLoginMode = "login" | "link";
export type EmailLang = "zh" | "en";

export type EmailStartResult =
  | { ok: true; cookie: string }
  | { ok: false; reason: "email_cooldown"; retryAfterSec: number }
  | {
      ok: false;
      reason:
        | "email_unavailable"
        | "invalid_email"
        | "email_quota"
        | "email_send_failed"
        | "already_logged_in"
        | "login_required";
    };

export type EmailVerifyResult =
  | { ok: true; user: UserRow; mode: EmailLoginMode }
  | { ok: false; reason: "email_code_invalid"; attemptsLeft: number }
  | { ok: false; reason: "email_code_expired" };

const hash = (raw: string) => createHash("sha256").update(raw).digest("hex");

export function emailDailyLimit(env: EnvLike = process.env): number {
  const n = Number(env.EMAIL_DAILY_LIMIT);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_DAILY_LIMIT;
}

export function emailCodeMessage(
  to: string,
  code: string,
  mode: EmailLoginMode,
  lang: EmailLang,
): EmailMessage {
  const zh = lang === "zh";
  const lead = zh
    ? mode === "login"
      ? "你的 WhaleWatch 登录验证码："
      : "把这个邮箱绑定到你的 WhaleWatch 账户，验证码："
    : mode === "login"
      ? "Your WhaleWatch sign-in code:"
      : "Your code to link this email to your WhaleWatch account:";
  const rest = zh
    ? "10 分钟内有效，只能在你要码的那个浏览器里使用。如果不是你本人操作，忽略这封邮件即可，不会发生任何事。我们不会向你索要这个验证码。"
    : "It is valid for 10 minutes and works only in the browser that asked for it. If this wasn't you, ignore this email and nothing will happen. We will never ask you for this code.";
  return {
    to,
    subject: zh
      ? `${code} 是你的 WhaleWatch 验证码`
      : `${code} is your WhaleWatch code`,
    text: `${lead}\n\n${code}\n\n${rest}\n`,
    html: `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;line-height:1.7;color:#17212b;max-width:460px"><p>${lead}</p><p style="font-size:30px;font-weight:600;letter-spacing:6px;margin:20px 0">${code}</p><p style="color:#5b6875;font-size:13px">${rest}</p></div>`,
  };
}

interface StartInput {
  mode: EmailLoginMode;
  email: string;
  lang: EmailLang;
  sessionToken: string;
}
interface Deps {
  nowSec?: number;
  env?: EnvLike;
  send?: typeof sendEmail;
}

/** 发一个码。先占额度再发信:发信失败就把这一行删掉,人可以马上重试。 */
export async function startEmailLogin(
  db: DB,
  input: StartInput,
  deps: Deps = {},
): Promise<EmailStartResult> {
  const env = deps.env ?? process.env;
  const nowSec = deps.nowSec ?? Math.floor(Date.now() / 1000);
  if (!emailStatus(env).configured) {
    return { ok: false, reason: "email_unavailable" };
  }
  const email = normalizeEmail(input.email);
  if (!email) return { ok: false, reason: "invalid_email" };
  const user = verifySession(db, input.sessionToken, nowSec);
  if (input.mode === "login" && user) {
    return { ok: false, reason: "already_logged_in" };
  }
  if (input.mode === "link" && !user) {
    return { ok: false, reason: "login_required" };
  }

  const cookie = randomBytes(32).toString("base64url");
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const refused = db
    .transaction((): EmailStartResult | null => {
      // 一天之前的行没有用处了:码 10 分钟就过期,额度只看 24 小时。
      db.prepare("DELETE FROM email_login_codes WHERE created_at <= ?").run(
        nowSec - DAY_SEC,
      );
      const mine = db
        .prepare(
          `SELECT COUNT(*) AS n, MIN(created_at) AS first, MAX(created_at) AS last
             FROM email_login_codes WHERE email = ? AND created_at > ?`,
        )
        .get(email, nowSec - HOUR_SEC) as {
        n: number;
        first: number | null;
        last: number | null;
      };
      const wait = Math.max(
        mine.last == null ? 0 : mine.last + COOLDOWN_SEC - nowSec,
        mine.n < PER_EMAIL_HOUR ? 0 : mine.first! + HOUR_SEC - nowSec,
      );
      if (wait > 0) {
        return { ok: false, reason: "email_cooldown", retryAfterSec: wait };
      }
      const all = db
        .prepare("SELECT COUNT(*) AS n FROM email_login_codes")
        .get() as { n: number };
      if (all.n >= emailDailyLimit(env)) {
        return { ok: false, reason: "email_quota" };
      }
      db.prepare(
        `INSERT INTO email_login_codes
           (browser_hash, code_hash, email, mode, user_id, session_hash, attempts, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      ).run(
        hash(cookie),
        hash(`${cookie}:${code}`),
        email,
        input.mode,
        input.mode === "link" ? user!.id : null,
        input.mode === "link" ? hash(input.sessionToken) : null,
        nowSec,
        nowSec + EMAIL_CODE_TTL_SEC,
      );
      return null;
    })
    .immediate();
  if (refused) {
    if (!refused.ok && refused.reason === "email_quota") {
      console.warn(
        `[email] daily limit of ${emailDailyLimit(env)} sign-in emails reached; raise EMAIL_DAILY_LIMIT if the mail plan allows more`,
      );
    }
    return refused;
  }

  try {
    await (deps.send ?? sendEmail)(
      emailCodeMessage(email, code, input.mode, input.lang),
      env,
    );
  } catch (e) {
    if (!(e instanceof EmailError)) throw e;
    db.prepare("DELETE FROM email_login_codes WHERE browser_hash = ?").run(
      hash(cookie),
    );
    return { ok: false, reason: "email_send_failed" };
  }
  return { ok: true, cookie };
}

interface CodeRow {
  code_hash: string;
  email: string;
  mode: EmailLoginMode;
  user_id: number | null;
  session_hash: string | null;
  attempts: number;
}

/**
 * 核对数字。对了就登录(没有账户的新建一个免费的)或者绑到当前账户。
 *
 * 绑定被拒(这个邮箱已经属于别的账户、账户停用)时抛 IdentityError,码照样作废。
 */
export function verifyEmailLogin(
  db: DB,
  input: { cookie: string; code: string; sessionToken: string },
  nowSec = Math.floor(Date.now() / 1000),
): EmailVerifyResult {
  const expired = { ok: false, reason: "email_code_expired" } as const;
  if (!/^[A-Za-z0-9_-]{43}$/.test(input.cookie)) return expired;
  const browser = hash(input.cookie);
  // 核对和作废在一个事务里;登录、绑定在它外面,那边抛错时「码已用掉」不会跟着回滚。
  const checked = db
    .transaction((): CodeRow | EmailVerifyResult => {
      const row = db
        .prepare(
          `SELECT code_hash, email, mode, user_id, session_hash, attempts
             FROM email_login_codes
            WHERE browser_hash = ? AND consumed_at IS NULL AND expires_at > ? AND attempts < ?`,
        )
        .get(browser, nowSec, EMAIL_CODE_ATTEMPTS) as CodeRow | undefined;
      if (!row) return expired;
      const current = verifySession(db, input.sessionToken, nowSec);
      if (
        row.mode === "link"
          ? !current ||
            current.id !== row.user_id ||
            hash(input.sessionToken) !== row.session_hash
          : current != null
      ) {
        return expired;
      }
      const given = Buffer.from(hash(`${input.cookie}:${input.code.trim()}`));
      if (!timingSafeEqual(given, Buffer.from(row.code_hash))) {
        db.prepare(
          "UPDATE email_login_codes SET attempts = attempts + 1 WHERE browser_hash = ?",
        ).run(browser);
        const attemptsLeft = EMAIL_CODE_ATTEMPTS - row.attempts - 1;
        return attemptsLeft > 0
          ? { ok: false, reason: "email_code_invalid", attemptsLeft }
          : expired;
      }
      db.prepare(
        "UPDATE email_login_codes SET consumed_at = ? WHERE browser_hash = ?",
      ).run(nowSec, browser);
      return row;
    })
    .immediate();
  if ("ok" in checked) return checked;
  if (checked.mode === "link") {
    linkEmailIdentity(db, checked.user_id!, checked.email, nowSec);
    return { ok: true, mode: "link", user: getUser(db, checked.user_id!)! };
  }
  return {
    ok: true,
    mode: "login",
    user: loginWithEmailIdentity(db, checked.email, nowSec),
  };
}

export function emailLoginCookie(value: string, secure: boolean): string {
  return `${EMAIL_LOGIN_COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/api/auth/email; Max-Age=${value ? EMAIL_CODE_TTL_SEC : 0}${secure ? "; Secure" : ""}`;
}

export function readEmailLoginCookie(req: Request): string {
  const values = (req.headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim().split("="))
    .filter(([name]) => name === EMAIL_LOGIN_COOKIE);
  return values.length === 1 ? values[0].slice(1).join("=") : "";
}
