import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 「疑似同一人」卡片(下一轮脑暴 W18):真库(临时文件),零上游。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "same-entity-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
const upstream = vi.fn(() => {
  throw new Error("疑似同一人卡片不该调上游");
});
vi.stubGlobal("fetch", upstream);
afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  process.env.ADMIN_TOKEN = saved.adminToken;
});

const { GET, POST } = await import("./route");

const ADMIN = { "x-admin-token": "test-admin-secret" };
const URL_ = "http://x/api/admin/same-entity";

describe("/api/admin/same-entity", () => {
  it("没有令牌 401;GET 给组、上一轮和开关;POST 改开关,坏 body 400", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    expect(
      (await POST(new Request(URL_, { method: "POST", body: "{}" }))).status,
    ).toBe(401);
    const first = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(first.public).toBe(false);
    expect(first.run).toBeNull();
    expect(first.read).toMatchObject({ clusters: [], fundingRead: 0, hubs: 0 });
    expect(first.rules.hubShare).toBe(8);

    const bad = await POST(
      new Request(URL_, {
        method: "POST",
        headers: ADMIN,
        body: JSON.stringify({ public: "yes" }),
      }),
    );
    expect(bad.status).toBe(400);
    const on = await (
      await POST(
        new Request(URL_, {
          method: "POST",
          headers: ADMIN,
          body: JSON.stringify({ public: true }),
        }),
      )
    ).json();
    expect(on.public).toBe(true);
    const again = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(again.public).toBe(true);
    expect(upstream).not.toHaveBeenCalled();
  });
});
