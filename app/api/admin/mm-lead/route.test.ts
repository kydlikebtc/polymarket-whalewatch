import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 「做市商库存回看」卡片(下一轮脑暴 W19):真库(临时文件),零上游。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "mm-lead-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
const upstream = vi.fn(() => {
  throw new Error("回看不该调上游");
});
vi.stubGlobal("fetch", upstream);
afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  process.env.ADMIN_TOKEN = saved.adminToken;
});

const { GET } = await import("./route");

const URL_ = "http://x/api/admin/mm-lead";

describe("/api/admin/mm-lead", () => {
  it("没有令牌 401;空库给一份空报告,还没跑过的 run 是 null", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    const res = await GET(
      new Request(URL_, { headers: { "x-admin-token": "test-admin-secret" } }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.run).toBeNull();
    expect(body.report).toMatchObject({
      days: 30,
      readings: 0,
      hitRate: null,
      enough: false,
      recorded: { rows: 0, markets: 0, firstAt: null },
    });
    expect(upstream).not.toHaveBeenCalled();
  });
});
