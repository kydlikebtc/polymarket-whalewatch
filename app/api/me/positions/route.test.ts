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
import {
  clearMyPositionsCache,
  setMyPositionExit,
} from "../../../../lib/myPositions";
import { issueSession } from "../../../../lib/sessions";
import { loginWithDiscordIdentity } from "../../../../lib/userIdentities";
import { grantPlan } from "../../../../lib/users";

vi.mock("../../../../lib/holdings", async (orig) => ({
  ...(await orig<typeof import("../../../../lib/holdings")>()),
  fetchCurrentHoldings: vi.fn(async () => ({
    holdings: [],
    totalValue: 0,
    totalCashPnl: 0,
    count: 0,
    truncated: false,
  })),
}));
const { GET, POST } = await import("./route");

// 我的持仓体检接口(Y16 / T15)。

const dir = mkdtempSync(join(tmpdir(), "positions-route-"));
let seq = 0;
const NOW = Math.floor(Date.now() / 1000);
const ORIGIN = "https://ww.example";
const W = `0x${"1".repeat(40)}`;
beforeEach(() => {
  vi.stubEnv("DASH_DB", join(dir, `${seq++}.sqlite`));
  vi.stubEnv("PUBLIC_URL", ORIGIN);
  clearMyPositionsCache();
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
const get = (cookie?: string) =>
  GET(
    new Request(`${ORIGIN}/api/me/positions`, {
      headers: cookie ? { cookie } : {},
    }),
  );
const post = (body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request(`${ORIGIN}/api/me/positions`, {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );

describe("/api/me/positions", () => {
  it("asks for a login", async () => {
    expect((await get()).status).toBe(401);
    expect((await post({ action: "addWallet", address: W })).status).toBe(401);
  });

  it("starts empty, rejects a bad address, adds and lists a wallet", async () => {
    const cookie = login();
    const empty = await (await get(cookie)).json();
    expect(empty.wallets).toEqual([]);
    expect(empty.limit).toBe(3);
    expect(empty.exit).toMatchObject({
      open: false,
      paid: false,
      rule: null,
      queue: [],
      cap: 200,
      pct: { default: 30, min: 10, max: 90 },
    });
    const bad = await post(
      { action: "addWallet", address: "0xnope" },
      { cookie },
    );
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({
      error: "钱包地址要是 0x 开头的 40 位十六进制",
      code: "bad_address",
    });
    expect(
      (
        await post(
          { action: "addWallet", address: W, label: "主号" },
          { cookie },
        )
      ).status,
    ).toBe(200);
    expect(
      (await post({ action: "addWallet", address: W }, { cookie })).status,
    ).toBe(409);
    const listed = await (await get(cookie)).json();
    expect(listed.wallets).toEqual([
      {
        address: W,
        label: "主号",
        fetchedAt: expect.any(Number),
        truncated: false,
        positions: [],
        error: null,
      },
    ]);
    expect(
      (await post({ action: "removeWallet", address: W }, { cookie })).status,
    ).toBe(200);
    expect(
      (await post({ action: "removeWallet", address: W }, { cookie })).status,
    ).toBe(404);
  });

  it("switches the exit alert on only when open and paid", async () => {
    const free = login();
    expect(
      (
        await post(
          { action: "saveExit", rule: { channels: ["inbox"] } },
          { cookie: free },
        )
      ).status,
    ).toBe(403);
    const db = openDb(process.env.DASH_DB!);
    setMyPositionExit(db, true);
    db.close();
    const tier = await post(
      { action: "saveExit", rule: { channels: ["inbox"] } },
      { cookie: free },
    );
    expect(tier.status).toBe(403);
    expect((await tier.json()).error).toBe("聪明钱减仓提醒需要有效会员");
    const paid = login(true);
    const ok = await (
      await post(
        { action: "saveExit", rule: { pct: 40, channels: ["inbox"] } },
        { cookie: paid },
      )
    ).json();
    expect(ok.exit).toMatchObject({
      open: true,
      paid: true,
      rule: { pct: 40, channels: ["inbox"], active: true },
    });
    const off = await (
      await post({ action: "deleteExit" }, { cookie: paid })
    ).json();
    expect(off.exit.rule).toBeNull();
    expect(
      (
        await post(
          { action: "saveExit", rule: { pct: 5, channels: ["inbox"] } },
          { cookie: paid },
        )
      ).status,
    ).toBe(400);
  });

  it("checks origin, content type and action", async () => {
    const cookie = login();
    expect(
      (
        await post(
          { action: "addWallet", address: W },
          { cookie, origin: "https://evil.example" },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await post(
          { action: "addWallet", address: W },
          { cookie, "content-type": "text/plain" },
        )
      ).status,
    ).toBe(415);
    expect((await post({ action: "nope" }, { cookie })).status).toBe(400);
  });
});
