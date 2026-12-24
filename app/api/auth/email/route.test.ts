import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { openDb } from "../../../../lib/db";
import { verifySession } from "../../../../lib/sessions";
import { getUserEmail } from "../../../../lib/userIdentities";
import { GET, POST as connections } from "../../me/connections/route";
import { POST } from "./route";

const dir = mkdtempSync(join(tmpdir(), "email-login-route-"));
let seq = 0;
let mails: { to: string[]; subject: string }[] = [];
beforeEach(() => {
  mails = [];
  vi.stubEnv("DASH_DB", join(dir, `${seq++}.sqlite`));
  vi.stubEnv("PUBLIC_READONLY", "1");
  vi.stubEnv("PUBLIC_URL", "https://ww.example");
  vi.stubEnv("RESEND_API_KEY", "re_k");
  vi.stubEnv("EMAIL_FROM", "WhaleWatch <a@ww.example>");
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    mails.push(JSON.parse(String(init.body)));
    return Response.json({ id: "1" });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const post = (body: unknown, cookie = "", origin = "https://ww.example") =>
  POST(
    new Request("https://ww.example/api/auth/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin,
        cookie,
        "cf-connecting-ip": `10.0.0.${seq}`,
      },
      body: JSON.stringify(body),
    }),
  );
const start = (email: string, over: object = {}, cookie = "") =>
  post({ action: "start", mode: "login", email, lang: "en", ...over }, cookie);
const cookieOf = (r: Response, name: string) =>
  r.headers.getSetCookie().find((c) => c.startsWith(`${name}=`)) ?? "";
const pair = (setCookie: string) => setCookie.split(";")[0];
const code = () => mails.at(-1)!.subject.slice(0, 6);

async function signIn(email: string): Promise<string> {
  const asked = await start(email);
  const done = await post(
    { action: "verify", code: code() },
    pair(cookieOf(asked, "ww_email_login")),
  );
  expect(done.status).toBe(200);
  return pair(cookieOf(done, "ww_session"));
}

describe("POST /api/auth/email", () => {
  it("mails a code, then opens a session in the same browser", async () => {
    const asked = await start("a@mail.example");
    expect(await asked.json()).toEqual({ ok: true });
    expect(mails.map((m) => m.to)).toEqual([["a@mail.example"]]);
    const browser = cookieOf(asked, "ww_email_login");
    expect(browser).toMatch(/HttpOnly; SameSite=Lax; Path=\/api\/auth\/email/);
    expect(browser).toMatch(/Secure$/);

    const done = await post({ action: "verify", code: code() }, pair(browser));
    expect(await done.json()).toEqual({ ok: true, mode: "login" });
    expect(cookieOf(done, "ww_email_login")).toContain("Max-Age=0");
    const session = cookieOf(done, "ww_session");
    expect(session).toMatch(/HttpOnly; SameSite=Lax; Path=\/;.*Secure$/);
    const db = openDb(process.env.DASH_DB!);
    const user = verifySession(
      db,
      pair(session).slice("ww_session=".length),
      Math.floor(Date.now() / 1000),
    )!;
    expect(getUserEmail(db, user.id)).toBe("a@mail.example");
    expect(user.plan).toBe("free");
    db.close();
  });

  it("answers the same for a known and an unknown address", async () => {
    await signIn("known@mail.example");
    const db = openDb(process.env.DASH_DB!);
    db.prepare("DELETE FROM email_login_codes").run();
    db.close();
    const [known, unknown] = [
      await start("known@mail.example"),
      await start("new@mail.example"),
    ];
    expect(known.status).toBe(unknown.status);
    expect(await known.json()).toEqual(await unknown.json());
  });

  it("says how long to wait and how many tries are left", async () => {
    const asked = await start("a@mail.example");
    const again = await start("a@mail.example");
    expect(again.status).toBe(429);
    expect(await again.json()).toMatchObject({ error: "email_cooldown" });
    const wrong = await post(
      { action: "verify", code: code() === "000000" ? "000001" : "000000" },
      pair(cookieOf(asked, "ww_email_login")),
    );
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toEqual({
      error: "email_code_invalid",
      attemptsLeft: 4,
    });
    expect(cookieOf(wrong, "ww_session")).toBe("");
  });

  it("refuses other sites, other body types and a site without mail", async () => {
    const body = {
      action: "start",
      mode: "login",
      email: "a@mail.example",
      lang: "en",
    };
    expect((await post(body, "", "https://evil.example")).status).toBe(403);
    const form = await POST(
      new Request("https://ww.example/api/auth/email", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: JSON.stringify(body),
      }),
    );
    expect(form.status).toBe(415);
    vi.stubEnv("RESEND_API_KEY", "");
    const off = await post(body);
    expect(off.status).toBe(503);
    expect(await off.json()).toEqual({ error: "email_unavailable" });
    expect(mails).toEqual([]);
  });
});

describe("the email on the connections page", () => {
  const read = async (cookie: string) =>
    (
      await GET(
        new Request("https://ww.example/api/me/connections", {
          headers: { cookie },
        }),
      )
    ).json();
  const remove = (cookie: string) =>
    connections(
      new Request("https://ww.example/api/me/connections", {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ provider: "email", action: "disconnect" }),
      }),
    );

  it("cannot be removed while it is the only way in", async () => {
    const session = await signIn("a@mail.example");
    expect((await read(session)).email).toEqual({
      available: true,
      address: "a@mail.example",
      canDisconnect: false,
    });
    const refused = await remove(session);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "last_login_identity" });
  });

  it("can be removed once another way in exists, and frees Discord in turn", async () => {
    const session = await signIn("a@mail.example");
    const db = openDb(process.env.DASH_DB!);
    db.prepare(
      "INSERT INTO user_identities(user_id,provider,provider_user_id,created_at,updated_at) SELECT id,'discord','923456789012345678',1,1 FROM users",
    ).run();
    expect((await read(session)).email.canDisconnect).toBe(true);
    expect((await read(session)).discord.canDisconnect).toBe(true);
    // 网站发不了验证码时,邮箱不算一条能进来的路。
    vi.stubEnv("RESEND_API_KEY", "");
    expect((await read(session)).discord.canDisconnect).toBe(false);
    expect((await remove(session)).status).toBe(200);
    expect((await read(session)).email.address).toBeNull();
    db.close();
  });
});
