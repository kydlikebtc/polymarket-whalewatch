import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { openDb } from "../../../../lib/db";
import { issueSession } from "../../../../lib/sessions";
import { loginWithDiscordIdentity } from "../../../../lib/userIdentities";
import { GET, POST } from "./route";

// 首页三步引导的接口(下一轮脑暴 W17)。

const dir = mkdtempSync(join(tmpdir(), "onboarding-route-"));
let seq = 0;
const NOW = Math.floor(Date.now() / 1000);
const ORIGIN = "https://ww.example";
beforeEach(() => {
  vi.stubEnv("DASH_DB", join(dir, `${seq++}.sqlite`));
  vi.stubEnv("PUBLIC_URL", ORIGIN);
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function login() {
  const db = openDb(process.env.DASH_DB!);
  const user = loginWithDiscordIdentity(
    db,
    { id: "923456789012345678", username: "u" },
    NOW,
  );
  const cookie = `ww_session=${issueSession(db, user.id, NOW)}`;
  db.close();
  return { userId: user.id, cookie };
}

const post = (body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request(`${ORIGIN}/api/me/onboarding`, {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );

const rows = () => {
  const db = openDb(process.env.DASH_DB!);
  try {
    return db
      .prepare(
        "SELECT user_id, watch_at IS NOT NULL AS watch, dismissed_at IS NOT NULL AS dismissed FROM user_onboarding",
      )
      .all();
  } finally {
    db.close();
  }
};

describe("/api/me/onboarding", () => {
  it("没登录:GET 只说没登录;POST 答 204,什么都不记", async () => {
    expect(
      await (await GET(new Request(`${ORIGIN}/api/me/onboarding`))).json(),
    ).toEqual({ loggedIn: false });
    expect((await post({ event: "shown" })).status).toBe(204);
    expect(rows()).toEqual([]);
  });

  it("登录了:GET 给第二三步的状态;POST 记 shown / watch / dismiss", async () => {
    const { userId, cookie } = login();
    const state = await (
      await GET(
        new Request(`${ORIGIN}/api/me/onboarding`, { headers: { cookie } }),
      )
    ).json();
    expect(state).toEqual({
      loggedIn: true,
      rules: 0,
      telegram: false,
      discord: true,
      pushDevices: 0,
      ruleDone: false,
      channelDone: true,
    });
    expect((await post({ event: "watch" }, { cookie })).status).toBe(204);
    await post({ event: "dismiss" }, { cookie });
    expect(rows()).toEqual([{ user_id: userId, watch: 1, dismissed: 1 }]);
  });

  it("外站来源 403;不是 JSON 415;不认得的事件 400", async () => {
    const { cookie } = login();
    expect(
      (
        await post(
          { event: "shown" },
          { cookie, origin: "https://evil.example" },
        )
      ).status,
    ).toBe(403);
    expect(
      (await post({ event: "shown" }, { cookie, "content-type": "text/plain" }))
        .status,
    ).toBe(415);
    expect((await post({ event: "rule" }, { cookie })).status).toBe(400);
    expect(rows()).toEqual([]);
  });
});
