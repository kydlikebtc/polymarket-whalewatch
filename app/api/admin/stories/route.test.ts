import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterAll, describe, expect, it } from "vitest";

// 鲸鱼故事的管理接口和公开分享图：真库（临时文件），看谁看得到什么。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
  publicUrl: process.env.PUBLIC_URL,
};
const dir = mkdtempSync(join(tmpdir(), "stories-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
process.env.PUBLIC_URL = "https://site.test";
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  process.env.ADMIN_TOKEN = saved.adminToken;
  process.env.PUBLIC_URL = saved.publicUrl;
});

const { GET, POST } = await import("./route");
const og = await import("../../og/story/route");
const { openDb } = await import("../../../../lib/db");
const { insertStory } = await import("../../../../lib/story");

const URL_ = "http://x/api/admin/stories";
const ADMIN = { "x-admin-token": "test-admin-secret" };
const DAY = "2026-12-24";
const post = (body: unknown, headers: Record<string, string> = ADMIN) =>
  POST(
    new Request(URL_, { method: "POST", headers, body: JSON.stringify(body) }),
  );
const image = (q: string) =>
  og.GET(new Request(`http://x/api/og/story?day=${DAY}&${q}`));

const db = openDb(process.env.DASH_DB!);
const at = Math.floor(Date.now() / 1000) - 7_200;
const key = insertStory(
  db,
  DAY,
  {
    v: 1,
    wallet: "0x1",
    conditionId: "0xc",
    outcome: "Alpha",
    outcomeIndex: 0,
    title: "Alpha vs. Beta",
    slug: null,
    eventSlug: null,
    category: null,
    subcategory: null,
    usd: 60_000,
    shares: 120_000,
    vwap: 0.5,
    fills: 1,
    firstTs: at,
    lastTs: at,
    maxFillUsd: 60_000,
    minPrice: 0.5,
    maxPrice: 0.5,
    smart: false,
    walletPnl: null,
    walletMarkets: null,
    rows: [[at, 60_000, 0.5]],
  },
  at,
)!;
db.close();

describe("/api/admin/stories", () => {
  it("needs the admin token for both reading and publishing", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    expect((await post({ day: DAY, status: "published" }, {})).status).toBe(
      401,
    );
    expect((await image("lang=zh")).status).toBe(404);
  });

  it("previews with the key, but never puts the key into the text to post", async () => {
    const r = await GET(new Request(URL_, { headers: ADMIN }));
    const [s] = (await r.json()).stories;
    expect(s.status).toBe("draft");
    expect(s.en.page).toBe(`https://site.test/en/story/${DAY}?key=${key}`);
    expect(s.en.post).toContain(`https://site.test/en/story/${DAY}\n`);
    expect(s.zh.post + s.en.post).not.toContain(key);
    const draft = await image(`key=${key}`);
    expect(draft.status).toBe(200);
    expect(draft.headers.get("cache-control")).toBe("private, no-store");
  });

  it("publishes and withdraws", async () => {
    const r = await (await post({ day: DAY, status: "published" })).json();
    expect(r.stories[0]).toMatchObject({
      status: "published",
      zh: { page: `https://site.test/story/${DAY}` },
    });
    expect((await image("lang=en")).status).toBe(200);
    await post({ day: DAY, status: "draft" });
    expect((await image("lang=en")).status).toBe(404);
  });

  it("turns the daily pick off and on, and refuses anything else", async () => {
    expect((await (await post({ daily: false })).json()).daily).toBe(false);
    expect((await (await post({ daily: true })).json()).daily).toBe(true);
    expect((await post({ day: DAY, status: "gone" })).status).toBe(400);
    expect((await post({ day: "2020-01-01", status: "draft" })).status).toBe(
      404,
    );
  });
});
