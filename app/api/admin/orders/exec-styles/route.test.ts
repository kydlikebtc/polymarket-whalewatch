import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 合单校准的「执行方式分布」卡片(拆单聚合 S31,P29):真库(临时文件),零上游。读法的口径在
// lib/orders/execStyle.test.ts;这里只锁令牌和响应形状。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "order-exec-styles-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
const upstream = vi.fn(() => {
  throw new Error("执行方式分布不该调上游");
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

const URL_ = "http://x/api/admin/orders/exec-styles";

describe("/api/admin/orders/exec-styles", () => {
  it("没有令牌 401;空库给全 0 和阈值,不调上游", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    const res = await GET(
      new Request(URL_, { headers: { "x-admin-token": "test-admin-secret" } }),
    );
    expect(res.status).toBe(200);
    const { report } = await res.json();
    expect(report).toMatchObject({
      total: 0,
      orders: 0,
      unknown: 0,
      reread: 0,
      counts: { maker: 0, sweep: 0, even: 0, mixed: 0 },
      shares: { maker: null, sweep: null, even: null, mixed: null },
      rules: { cardDays: 7, makerShare: 0.5, sweepMaxFills: 2 },
    });
    expect(upstream).not.toHaveBeenCalled();
  });
});
