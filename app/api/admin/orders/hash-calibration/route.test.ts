import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 合单校准的「链上订单哈希校准」（拆单聚合 S35，P33）：真库（临时文件），零上游。比法的口径在
// lib/orders/hashCalibration.test.ts；这里只锁令牌、三种请求和响应形状。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "order-hash-calibration-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
const upstream = vi.fn(() => {
  throw new Error("订单哈希校准的接口不该调上游");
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

const URL_ = "http://x/api/admin/orders/hash-calibration";
const auth = { "x-admin-token": "test-admin-secret" };

describe("/api/admin/orders/hash-calibration", () => {
  it("没有令牌 401；空库的卡片没有记录，样本是空的", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    expect(
      (await POST(new Request(URL_, { method: "POST", body: "{}" }))).status,
    ).toBe(401);
    const card = await (await GET(new Request(URL_, { headers: auth }))).json();
    expect(card.report).toMatchObject({
      runs: [],
      rules: { sampleDays: 7, maxOrders: 200, cardRuns: 10 },
    });
    const s = await (
      await GET(new Request(`${URL_}?sample=1`, { headers: auth }))
    ).json();
    expect(s.sample.orders).toEqual([]);
  });

  it("POST 写回一次，卡片读得出来；不对的结果 400", async () => {
    const now = Math.floor(Date.now() / 1000);
    const run = {
      runAt: now,
      since: now - 7 * 86_400,
      orders: 3,
      consistent: 2,
      split: 1,
      merged: 0,
      unknown: 0,
      txs: 4,
      txErrors: 0,
    };
    const post = (body: string) =>
      POST(new Request(URL_, { method: "POST", headers: auth, body }));
    expect((await post("nope")).status).toBe(400);
    expect((await post(JSON.stringify({ ...run, consistent: 9 }))).status).toBe(
      400,
    );
    const ok = await post(JSON.stringify(run));
    expect(ok.status).toBe(200);
    const card = await (await GET(new Request(URL_, { headers: auth }))).json();
    expect(card.report.runs).toEqual([run]);
    expect(upstream).not.toHaveBeenCalled();
  });
});
