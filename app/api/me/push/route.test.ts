import { createECDH } from "node:crypto";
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
import { generateVapidKeys } from "../../../../lib/webPush";
import { GET, POST } from "./route";

// 浏览器推送订阅接口(下一轮脑暴 W14)。

const dir = mkdtempSync(join(tmpdir(), "web-push-route-"));
let seq = 0;
const NOW = Math.floor(Date.now() / 1000);
const KEYS = generateVapidKeys();
const ORIGIN = "https://ww.example";

beforeEach(() => {
  vi.stubEnv("DASH_DB", join(dir, `${seq++}.sqlite`));
  vi.stubEnv("PUBLIC_URL", ORIGIN);
  vi.stubEnv("WEB_PUSH_PUBLIC_KEY", KEYS.publicKey);
  vi.stubEnv("WEB_PUSH_PRIVATE_KEY", KEYS.privateKey);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function login(discordId = "923456789012345678") {
  const db = openDb(process.env.DASH_DB!);
  const user = loginWithDiscordIdentity(
    db,
    { id: discordId, username: "u" + discordId.slice(-3) },
    NOW,
  );
  const cookie = `ww_session=${issueSession(db, user.id, NOW)}`;
  db.close();
  return { userId: user.id, cookie };
}

function subscription(endpoint = "https://fcm.googleapis.com/fcm/send/dev1") {
  const ua = createECDH("prime256v1");
  ua.generateKeys();
  return {
    endpoint,
    keys: {
      p256dh: ua.getPublicKey().toString("base64url"),
      auth: Buffer.from("0123456789abcdef").toString("base64url"),
    },
  };
}

function post(
  cookie: string,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return POST(
    new Request(`${ORIGIN}/api/me/push`, {
      method: "POST",
      headers: {
        cookie,
        origin: ORIGIN,
        "content-type": "application/json",
        "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/120",
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );
}

describe("/api/me/push", () => {
  it("没登录 401;GET 给出开通状态和公钥", async () => {
    expect((await GET(new Request(`${ORIGIN}/api/me/push`))).status).toBe(401);
    const { cookie } = login();
    const r = await GET(
      new Request(`${ORIGIN}/api/me/push`, { headers: { cookie } }),
    );
    expect(await r.json()).toEqual({
      enabled: true,
      publicKey: KEYS.publicKey,
      devices: [],
    });
    vi.stubEnv("WEB_PUSH_PRIVATE_KEY", "");
    const off = await GET(
      new Request(`${ORIGIN}/api/me/push`, { headers: { cookie } }),
    );
    expect(await off.json()).toEqual({
      enabled: false,
      publicKey: null,
      devices: [],
    });
  });

  it("外站来源 403;不是 JSON 415;没开通时订阅 409", async () => {
    const { cookie } = login();
    expect(
      (
        await post(
          cookie,
          { action: "subscribe", subscription: subscription() },
          { origin: "https://evil.example" },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await post(
          cookie,
          { action: "subscribe", subscription: subscription() },
          { "sec-fetch-site": "cross-site" },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await post(
          cookie,
          { action: "subscribe", subscription: subscription() },
          { "content-type": "text/plain" },
        )
      ).status,
    ).toBe(415);
    vi.stubEnv("WEB_PUSH_PUBLIC_KEY", "");
    expect(
      (
        await post(cookie, {
          action: "subscribe",
          subscription: subscription(),
        })
      ).status,
    ).toBe(409);
  });

  it("订阅、标出这一台、换地址、删;设备列表不露推送地址;别人的设备删不掉", async () => {
    const a = login();
    const b = login("923456789012345679");
    const sub = subscription();
    const saved = await (
      await post(a.cookie, { action: "subscribe", subscription: sub })
    ).json();
    expect(saved.devices).toHaveLength(1);
    expect(saved.devices[0]).toMatchObject({
      service: "fcm.googleapis.com",
      current: true,
    });
    expect(JSON.stringify(saved)).not.toContain("/fcm/send/");

    // 地址不认得:400,不存。
    const bad = await post(a.cookie, {
      action: "subscribe",
      subscription: subscription("https://127.0.0.1/push"),
    });
    expect(bad.status).toBe(400);

    // 换地址(服务工作线程收到 pushsubscriptionchange):旧的删掉,新的存上。
    const next = subscription("https://fcm.googleapis.com/fcm/send/dev2");
    const swapped = await (
      await post(a.cookie, {
        action: "subscribe",
        subscription: next,
        replaces: sub.endpoint,
      })
    ).json();
    expect(swapped.devices).toHaveLength(1);

    const id = swapped.devices[0].id;
    await post(b.cookie, { action: "remove", id });
    expect(
      (
        await (
          await post(a.cookie, { action: "status", endpoint: next.endpoint })
        ).json()
      ).devices[0].current,
    ).toBe(true);
    expect(
      (await (await post(a.cookie, { action: "remove", id })).json()).devices,
    ).toEqual([]);

    await post(a.cookie, { action: "subscribe", subscription: sub });
    expect(
      (
        await (
          await post(a.cookie, {
            action: "unsubscribe",
            endpoint: sub.endpoint,
          })
        ).json()
      ).devices,
    ).toEqual([]);
  });

  it("测试推送:发到每台设备,语言跟 cookie;30 秒内再点 429", async () => {
    const { cookie } = login("923456789012345670");
    await post(cookie, { action: "subscribe", subscription: subscription() });
    const calls: string[] = [];
    vi.stubGlobal("fetch", (async (url: string) => {
      calls.push(String(url));
      return new Response(null, { status: 201 });
    }) as typeof fetch);
    const r = await post(cookie + "; ww_lang=en", { action: "test" });
    expect((await r.json()).test).toEqual({
      delivered: 1,
      removed: 0,
      failed: 0,
      lastStatus: null,
    });
    expect(calls).toEqual(["https://fcm.googleapis.com/fcm/send/dev1"]);
    expect((await post(cookie, { action: "test" })).status).toBe(429);
  });
});
