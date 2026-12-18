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
import { setPerpsWhaleAlerts } from "../../../../lib/perps/whaleAlerts";
import { issueSession } from "../../../../lib/sessions";
import { loginWithDiscordIdentity } from "../../../../lib/userIdentities";
import { grantPlan } from "../../../../lib/users";
import { GET, POST } from "./route";

// 个人页「永续大户动作提醒」接口（Y8 / T30）。

const dir = mkdtempSync(join(tmpdir(), "perps-whale-route-"));
let seq = 0;
const NOW = Math.floor(Date.now() / 1000);
const ORIGIN = "https://ww.example";
beforeEach(() => {
  vi.stubEnv("DASH_DB", join(dir, `${seq++}.sqlite`));
  vi.stubEnv("PUBLIC_URL", ORIGIN);
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function login(paid = false) {
  const db = openDb(process.env.DASH_DB!);
  const user = loginWithDiscordIdentity(
    db,
    { id: "923456789012345678", username: "u" },
    NOW,
  );
  if (paid) grantPlan(db, { id: user.id, plan: "paid", days: 30 }, NOW);
  const cookie = `ww_session=${issueSession(db, user.id, NOW)}`;
  db.close();
  return cookie;
}
function openSwitch() {
  const db = openDb(process.env.DASH_DB!);
  setPerpsWhaleAlerts(db, true, NOW);
  db.close();
}
const get = (cookie?: string) =>
  GET(
    new Request(`${ORIGIN}/api/me/perps-whale`, {
      headers: cookie ? { cookie } : {},
    }),
  );
const post = (
  body: unknown,
  cookie?: string,
  headers: Record<string, string> = {},
) =>
  POST(
    new Request(`${ORIGIN}/api/me/perps-whale`, {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );

describe("/api/me/perps-whale", () => {
  it("needs a session", async () => {
    expect((await get()).status).toBe(401);
    expect((await post({ action: "delete" })).status).toBe(401);
  });

  it("GET shows the switch, the tier and no rule yet", async () => {
    const res = await get(login());
    expect(res.status).toBe(200);
    const v = await res.json();
    expect(v.open).toBe(false);
    expect(v.paid).toBe(false);
    expect(v.rule).toBeNull();
    expect(v.usd).toEqual({ default: 250_000, min: 50_000, max: 1e9 });
    expect(v.perPass).toBe(10);
    expect(v.instruments).toEqual([]);
  });

  it("refuses to save while the site switch is off", async () => {
    const cookie = login(true);
    const res = await post(
      { action: "save", rule: { channels: ["inbox"] } },
      cookie,
    );
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("closed");
  });

  it("refuses free users and saves for paid ones", async () => {
    openSwitch();
    const free = login();
    const res = await post(
      { action: "save", rule: { channels: ["inbox"] } },
      free,
    );
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("tier");

    const paid = login(true);
    const ok = await post(
      {
        action: "save",
        rule: {
          channels: ["inbox"],
          minUsd: 1_000_000,
          sides: ["short"],
          types: ["close"],
        },
      },
      paid,
    );
    expect(ok.status).toBe(200);
    const v = await ok.json();
    expect(v.rule).toMatchObject({
      minUsd: 1_000_000,
      sides: ["short"],
      types: ["close"],
      channels: ["inbox"],
      active: true,
    });

    const bad = await post(
      { action: "save", rule: { channels: ["inbox"], types: [] } },
      paid,
    );
    expect(bad.status).toBe(400);

    const del = await post({ action: "delete" }, paid);
    expect((await del.json()).rule).toBeNull();
  });

  it("checks origin, content type and action", async () => {
    const cookie = login(true);
    expect(
      (
        await post({ action: "delete" }, cookie, {
          origin: "https://evil.example",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await post({ action: "delete" }, cookie, {
          "content-type": "text/plain",
        })
      ).status,
    ).toBe(415);
    expect((await post({ action: "nope" }, cookie)).status).toBe(400);
  });
});
