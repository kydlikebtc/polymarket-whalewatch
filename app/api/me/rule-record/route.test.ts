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
import { saveWatchRule } from "../../../../lib/notifications";
import { issueSession } from "../../../../lib/sessions";
import { loginWithDiscordIdentity } from "../../../../lib/userIdentities";
import { GET } from "./route";

// 个人页「我的提醒战绩」接口（Z9）。

const dir = mkdtempSync(join(tmpdir(), "rule-record-route-"));
let seq = 0;
const NOW = Math.floor(Date.now() / 1000);
const ORIGIN = "https://ww.example";
beforeEach(() => {
  vi.stubEnv("DASH_DB", join(dir, `${seq++}.sqlite`));
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function login() {
  const db = openDb(process.env.DASH_DB!);
  const user = loginWithDiscordIdentity(
    db,
    { id: "923456789012345678", username: "u" },
    NOW - 3_600,
  );
  const cookie = `ww_session=${issueSession(db, user.id, NOW)}`;
  db.close();
  return { cookie, userId: user.id };
}
const get = (cookie?: string) =>
  GET(
    new Request(`${ORIGIN}/api/me/rule-record`, {
      headers: cookie ? { cookie } : {},
    }),
  );

function notice(userId: number, key: string, at: number) {
  const db = openDb(process.env.DASH_DB!);
  const event = {
    eventKey: key,
    kind: "discovery",
    emittedAt: at,
    title: "",
    content: "",
    url: null,
    conditionId: null,
    wallets: [],
    category: null,
    usd: null,
    walletCount: null,
    strategyId: null,
  };
  db.prepare(
    "INSERT INTO user_notifications(owner_user_id,event_key,kind,event_json,emitted_at,available_at) VALUES(?,?,?,?,?,?)",
  ).run(userId, key, "discovery", JSON.stringify(event), at, at);
  db.close();
}

describe("GET /api/me/rule-record", () => {
  it("needs a session", async () => {
    const res = await get();
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("an empty table without rules; a rule's pushes, cached for a minute unless the rules change", async () => {
    const { cookie, userId } = login();
    const empty = await get(cookie);
    expect(empty.status).toBe(200);
    expect(await empty.json()).toMatchObject({ days: 30, minN: 10, rows: [] });

    const db = openDb(process.env.DASH_DB!);
    const rule = saveWatchRule(
      db,
      userId,
      { name: "发现", kinds: ["discovery"], channels: ["inbox"] },
      NOW - 600,
    );
    db.close();
    notice(userId, "discovery:1", NOW - 300);
    const first = await (await get(cookie)).json();
    expect(first.rows).toEqual([
      expect.objectContaining({
        id: rule.id,
        name: "发现",
        pushes: 1,
        graded: false,
      }),
    ]);

    // 同一分钟里新来的通知先不算（缓存）……
    notice(userId, "discovery:2", NOW - 200);
    expect((await (await get(cookie)).json()).rows[0].pushes).toBe(1);
    // ……规则一改立刻重算（最后一次保存以后才算，两条通知都在保存以前）。
    const db2 = openDb(process.env.DASH_DB!);
    saveWatchRule(
      db2,
      userId,
      {
        id: rule.id,
        name: "发现 2",
        kinds: ["discovery"],
        channels: ["inbox"],
      },
      NOW - 100,
    );
    db2.close();
    expect((await (await get(cookie)).json()).rows).toEqual([
      expect.objectContaining({ name: "发现 2", pushes: 0 }),
    ]);
  });
});
