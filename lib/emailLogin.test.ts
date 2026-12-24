import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { EmailError, type EmailMessage } from "./email";
import {
  EMAIL_CODE_TTL_SEC,
  startEmailLogin,
  verifyEmailLogin,
  type EmailLoginMode,
} from "./emailLogin";
import { issueSession } from "./sessions";
import { getUserEmail, loginWithDiscordIdentity } from "./userIdentities";
import { getUser, listUsers, setPlan, setStatus } from "./users";

const NOW = 1_800_000_000;
const ENV: Record<string, string> = {
  RESEND_API_KEY: "re_k",
  EMAIL_FROM: "a@ww.example",
};
let db: DB;
let sent: EmailMessage[];
beforeEach(() => {
  db = openDb(":memory:");
  sent = [];
});
afterEach(() => {
  db.close();
  vi.restoreAllMocks();
});

const send = async (m: EmailMessage) => {
  sent.push(m);
};
function start(
  email: string,
  nowSec = NOW,
  over: { mode?: EmailLoginMode; sessionToken?: string; env?: typeof ENV } = {},
) {
  return startEmailLogin(
    db,
    {
      mode: over.mode ?? "login",
      email,
      lang: "en",
      sessionToken: over.sessionToken ?? "",
    },
    { nowSec, env: over.env ?? ENV, send },
  );
}
async function ask(
  email: string,
  nowSec = NOW,
  over: Parameters<typeof start>[2] = {},
) {
  const r = await start(email, nowSec, over);
  if (!r.ok) throw new Error(r.reason);
  return { cookie: r.cookie, code: /^(\d{6}) /.exec(sent.at(-1)!.subject)![1] };
}
const wrong = (code: string) => (code === "000000" ? "000001" : "000000");

describe("signing in with an email code", () => {
  it("creates one free account and finds it again, whatever the letter case", async () => {
    const first = await ask("  Someone@Mail.Example ");
    expect(sent[0].to).toBe("someone@mail.example");
    const a = verifyEmailLogin(db, { ...first, sessionToken: "" }, NOW + 30);
    if (!a.ok) throw new Error(a.reason);
    expect(a.user).toMatchObject({ plan: "free", status: "active" });
    expect(getUserEmail(db, a.user.id)).toBe("someone@mail.example");

    setPlan(db, a.user.id, "paid");
    const second = await ask("SOMEONE@mail.example", NOW + 100);
    const b = verifyEmailLogin(db, { ...second, sessionToken: "" }, NOW + 130);
    expect(b.ok && b.user.id).toBe(a.user.id);
    expect(getUser(db, a.user.id)!.plan).toBe("paid");
    expect(listUsers(db)).toHaveLength(1);
  });

  it("only works in the browser that asked, once, and within ten minutes", async () => {
    const mine = await ask("a@mail.example");
    const theirs = await ask("b@mail.example");
    // 别的浏览器拿到了邮件里的数字。
    expect(
      verifyEmailLogin(
        db,
        { cookie: theirs.cookie, code: mine.code, sessionToken: "" },
        NOW + 5,
      ).ok,
    ).toBe(mine.code === theirs.code);
    expect(
      verifyEmailLogin(
        db,
        { cookie: "", code: mine.code, sessionToken: "" },
        NOW + 5,
      ),
    ).toEqual({ ok: false, reason: "email_code_expired" });
    expect(
      verifyEmailLogin(
        db,
        { ...mine, sessionToken: "" },
        NOW + EMAIL_CODE_TTL_SEC,
      ),
    ).toEqual({ ok: false, reason: "email_code_expired" });
    expect(
      verifyEmailLogin(db, { ...mine, sessionToken: "" }, NOW + 599).ok,
    ).toBe(true);
    expect(
      verifyEmailLogin(db, { ...mine, sessionToken: "" }, NOW + 599),
    ).toEqual({ ok: false, reason: "email_code_expired" });
  });

  it("allows five tries, then the right code no longer helps", async () => {
    const { cookie, code } = await ask("a@mail.example");
    const guess = () =>
      verifyEmailLogin(
        db,
        { cookie, code: wrong(code), sessionToken: "" },
        NOW + 5,
      );
    expect([1, 2, 3, 4].map(() => guess())).toEqual(
      [4, 3, 2, 1].map((attemptsLeft) => ({
        ok: false,
        reason: "email_code_invalid",
        attemptsLeft,
      })),
    );
    expect(guess()).toEqual({ ok: false, reason: "email_code_expired" });
    expect(
      verifyEmailLogin(db, { cookie, code, sessionToken: "" }, NOW + 6),
    ).toEqual({ ok: false, reason: "email_code_expired" });
    expect(listUsers(db)).toHaveLength(0);
  });

  it("stores neither the code nor the browser's secret", async () => {
    const { cookie, code } = await ask("a@mail.example");
    const row = JSON.stringify(
      db.prepare("SELECT * FROM email_login_codes").all(),
    );
    expect(row).not.toContain(cookie);
    expect(row).not.toContain(`"${code}"`);
  });

  it("refuses a suspended account and burns the code", async () => {
    const first = await ask("a@mail.example");
    const a = verifyEmailLogin(db, { ...first, sessionToken: "" }, NOW + 1);
    if (!a.ok) throw new Error(a.reason);
    setStatus(db, a.user.id, "suspended");
    const again = await ask("a@mail.example", NOW + 61);
    const attempt = () =>
      verifyEmailLogin(db, { ...again, sessionToken: "" }, NOW + 62);
    expect(attempt).toThrow("account_suspended");
    expect(attempt()).toEqual({ ok: false, reason: "email_code_expired" });
  });
});

describe("how many emails go out", () => {
  it("waits a minute between two, and stops after five in an hour", async () => {
    await ask("a@mail.example");
    expect(await start("A@mail.example", NOW + 20)).toEqual({
      ok: false,
      reason: "email_cooldown",
      retryAfterSec: 40,
    });
    for (let i = 1; i < 5; i++) await ask("a@mail.example", NOW + i * 60);
    expect(await start("a@mail.example", NOW + 600)).toEqual({
      ok: false,
      reason: "email_cooldown",
      retryAfterSec: 3000,
    });
    // 别的邮箱不受影响;一小时后自己也恢复。
    await ask("b@mail.example", NOW + 600);
    await ask("a@mail.example", NOW + 3600);
    expect(sent).toHaveLength(7);
  });

  it("stops the whole site at the daily limit and starts again a day later", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const env = { ...ENV, EMAIL_DAILY_LIMIT: "2" };
    await ask("a@mail.example", NOW, { env });
    await ask("b@mail.example", NOW + 1, { env });
    expect(await start("c@mail.example", NOW + 2, { env })).toEqual({
      ok: false,
      reason: "email_quota",
    });
    expect(warn).toHaveBeenCalledOnce();
    await ask("c@mail.example", NOW + 86_401, { env });
  });

  it("does not count an email that never left", async () => {
    const failing = await startEmailLogin(
      db,
      { mode: "login", email: "a@mail.example", lang: "zh", sessionToken: "" },
      {
        nowSec: NOW,
        env: ENV,
        send: async () => {
          throw new EmailError("send_failed");
        },
      },
    );
    expect(failing).toEqual({ ok: false, reason: "email_send_failed" });
    await ask("a@mail.example", NOW + 1);
  });

  it("sends nothing when the address is wrong or the site has no mail", async () => {
    for (const bad of [
      "",
      "a@b",
      "a b@mail.example",
      "a@mail.example, b@mail.example",
      "a@mail.example\r\nBcc: b@mail.example",
      "ａ@mail.example",
      `${"a".repeat(65)}@mail.example`,
    ]) {
      expect(await start(bad)).toEqual({ ok: false, reason: "invalid_email" });
    }
    expect(await start("a@mail.example", NOW, { env: {} })).toEqual({
      ok: false,
      reason: "email_unavailable",
    });
    expect(sent).toEqual([]);
  });
});

describe("linking an email to an account", () => {
  function member(id = "923456789012345678") {
    const user = loginWithDiscordIdentity(db, { id, username: "m" }, NOW);
    return { user, sessionToken: issueSession(db, user.id, NOW) };
  }

  it("adds a second way into the same account", async () => {
    const { user, sessionToken } = member();
    const asked = await ask("a@mail.example", NOW, {
      mode: "link",
      sessionToken,
    });
    expect(
      verifyEmailLogin(db, { ...asked, sessionToken }, NOW + 5),
    ).toMatchObject({ ok: true, mode: "link", user: { id: user.id } });
    const login = await ask("a@mail.example", NOW + 60);
    const back = verifyEmailLogin(db, { ...login, sessionToken: "" }, NOW + 65);
    expect(back.ok && back.user.id).toBe(user.id);
    expect(listUsers(db)).toHaveLength(1);
  });

  it("belongs to the session that asked", async () => {
    const a = member();
    const b = member("823456789012345678");
    const asked = await ask("a@mail.example", NOW, {
      mode: "link",
      sessionToken: a.sessionToken,
    });
    for (const sessionToken of ["", b.sessionToken]) {
      expect(verifyEmailLogin(db, { ...asked, sessionToken }, NOW + 5)).toEqual(
        { ok: false, reason: "email_code_expired" },
      );
    }
    expect(getUserEmail(db, b.user.id)).toBeNull();
  });

  it("never moves an email from one account to another", async () => {
    const first = await ask("a@mail.example");
    const owner = verifyEmailLogin(db, { ...first, sessionToken: "" }, NOW + 1);
    if (!owner.ok) throw new Error(owner.reason);
    const { user, sessionToken } = member();
    const asked = await ask("a@mail.example", NOW + 61, {
      mode: "link",
      sessionToken,
    });
    expect(() =>
      verifyEmailLogin(db, { ...asked, sessionToken }, NOW + 62),
    ).toThrow("identity_conflict");
    expect(getUserEmail(db, user.id)).toBeNull();
    expect(getUserEmail(db, owner.user.id)).toBe("a@mail.example");
  });

  it("asks for the right starting point", async () => {
    const { sessionToken } = member();
    expect(await start("a@mail.example", NOW, { sessionToken })).toEqual({
      ok: false,
      reason: "already_logged_in",
    });
    expect(await start("a@mail.example", NOW, { mode: "link" })).toEqual({
      ok: false,
      reason: "login_required",
    });
  });
});
