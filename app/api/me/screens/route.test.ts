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
import { SCREEN_LIMIT } from "../../../../lib/savedScreensRules";
import { issueSession } from "../../../../lib/sessions";
import { loginWithDiscordIdentity } from "../../../../lib/userIdentities";
import { GET, POST } from "./route";

// 保存的机会榜筛选接口(Y23 / T14)。

const dir = mkdtempSync(join(tmpdir(), "screens-route-"));
let seq = 0;
const NOW = Math.floor(Date.now() / 1000);
const ORIGIN = "https://ww.example";
beforeEach(() => {
  vi.stubEnv("DASH_DB", join(dir, `${seq++}.sqlite`));
  vi.stubEnv("PUBLIC_URL", ORIGIN);
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function login(id = "923456789012345678") {
  const db = openDb(process.env.DASH_DB!);
  const user = loginWithDiscordIdentity(db, { id, username: "u" }, NOW);
  const cookie = `ww_session=${issueSession(db, user.id, NOW)}`;
  db.close();
  return cookie;
}

const get = (cookie?: string) =>
  GET(
    new Request(`${ORIGIN}/api/me/screens`, {
      headers: cookie ? { cookie } : {},
    }),
  );
const post = (body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request(`${ORIGIN}/api/me/screens`, {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );

describe("/api/me/screens", () => {
  it("asks for a login", async () => {
    const res = await get();
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "未登录" });
    expect(
      (await post({ action: "save", screen: { name: "x", preset: "follow" } }))
        .status,
    ).toBe(401);
  });

  it("saves, lists, updates and deletes", async () => {
    const cookie = login();
    const saved = await post(
      {
        action: "save",
        screen: {
          name: "体育尾盘",
          preset: "tailYield",
          params: { cat: "Sports", min: 10_000, watch: false },
        },
      },
      { cookie },
    );
    expect(saved.status).toBe(200);
    const { screen } = await saved.json();
    expect(screen).toMatchObject({
      name: "体育尾盘",
      preset: "tailYield",
      params: { cat: "Sports", min: 10_000, watch: false },
    });

    const listed = await (await get(cookie)).json();
    expect(listed).toEqual({ screens: [screen], limit: SCREEN_LIMIT });

    const updated = await (
      await post(
        {
          action: "save",
          screen: {
            id: screen.id,
            name: "新名字",
            preset: "tailYield",
            params: screen.params,
          },
        },
        { cookie },
      )
    ).json();
    expect(updated.screen).toMatchObject({ id: screen.id, name: "新名字" });

    expect(
      (await post({ action: "delete", id: screen.id }, { cookie })).status,
    ).toBe(200);
    expect(
      (await post({ action: "delete", id: screen.id }, { cookie })).status,
    ).toBe(404);
    expect((await (await get(cookie)).json()).screens).toEqual([]);
  });

  it("refuses the eleventh with a message", async () => {
    const cookie = login();
    for (let i = 0; i < SCREEN_LIMIT; i++) {
      expect(
        (
          await post(
            { action: "save", screen: { name: `s${i}`, preset: "follow" } },
            { cookie },
          )
        ).status,
      ).toBe(200);
    }
    const res = await post(
      { action: "save", screen: { name: "one more", preset: "follow" } },
      { cookie },
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: `最多保存 ${SCREEN_LIMIT} 条筛选，请先在个人页删掉一条`,
      code: "limit",
    });
  });

  it("keeps one user's screens away from another", async () => {
    const a = login("923456789012345678");
    const b = login("823456789012345678");
    const { screen } = await (
      await post(
        { action: "save", screen: { name: "a", preset: "follow" } },
        { cookie: a },
      )
    ).json();
    expect(
      (await post({ action: "delete", id: screen.id }, { cookie: b })).status,
    ).toBe(404);
    expect(
      (
        await post(
          {
            action: "save",
            screen: { id: screen.id, name: "b", preset: "follow" },
          },
          { cookie: b },
        )
      ).status,
    ).toBe(404);
    expect((await (await get(b)).json()).screens).toEqual([]);
  });

  it("checks origin, content type and input", async () => {
    const cookie = login();
    expect(
      (
        await post(
          { action: "save" },
          { cookie, origin: "https://evil.example" },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await post(
          { action: "save" },
          { cookie, "sec-fetch-site": "cross-site" },
        )
      ).status,
    ).toBe(403);
    expect(
      (await post({ action: "save" }, { cookie, "content-type": "text/plain" }))
        .status,
    ).toBe(415);
    const bad = await post(
      { action: "save", screen: { name: "", preset: "follow" } },
      { cookie },
    );
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "请检查名称和预设" });
    expect((await post({ action: "delete", id: "1" }, { cookie })).status).toBe(
      400,
    );
    expect((await post({ action: "nope" }, { cookie })).status).toBe(400);
  });
});
