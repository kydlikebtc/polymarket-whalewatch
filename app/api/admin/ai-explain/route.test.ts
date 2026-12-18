import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 「AI 解读」预览卡（Y18，T41）：没有 key 答 404，有 key 能开关、改上限；从不调上游。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
  key: process.env.ANTHROPIC_API_KEY,
};
const dir = mkdtempSync(join(tmpdir(), "ai-explain-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
delete process.env.ANTHROPIC_API_KEY;
vi.stubGlobal(
  "fetch",
  vi.fn(() => {
    throw new Error("管理卡不该调上游");
  }),
);
afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  process.env.ADMIN_TOKEN = saved.adminToken;
  if (saved.key === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = saved.key;
});

const { GET, POST } = await import("./route");

const ADMIN = { "x-admin-token": "test-admin-secret" };
const URL_ = "http://x/api/admin/ai-explain";
const post = (body: unknown) =>
  POST(
    new Request(URL_, {
      method: "POST",
      headers: { ...ADMIN, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

describe("/api/admin/ai-explain", () => {
  it("没有管理口令答 401", async () => {
    const res = await GET(new Request(URL_));
    expect(res.status).toBe(401);
  });

  it("没有 ANTHROPIC_API_KEY 答 404（功能不出现）", async () => {
    expect((await GET(new Request(URL_, { headers: ADMIN }))).status).toBe(404);
    expect((await post({ open: true })).status).toBe(404);
  });

  it("有 key：默认关，能打开、改每日上限，坏请求 400", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-test";
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    expect(res.status).toBe(200);
    const v = await res.json();
    expect(v.on).toBe(false);
    expect(v.caps).toEqual({ calls: 300, usd: 5 });
    expect(JSON.stringify(v)).not.toContain("sk-test");
    expect((await (await post({ open: true })).json()).on).toBe(true);
    expect((await (await post({ dailyUsd: 2.5 })).json()).caps.usd).toBe(2.5);
    expect((await post({ dailyUsd: -1 })).status).toBe(400);
    expect((await post({ open: "yes" })).status).toBe(400);
  });
});
