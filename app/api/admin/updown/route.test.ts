import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

const saved = { dashDb: process.env.DASH_DB, publicReadonly: process.env.PUBLIC_READONLY, adminToken: process.env.ADMIN_TOKEN };
const dir = mkdtempSync(join(tmpdir(), "updown-admin-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  process.env.ADMIN_TOKEN = saved.adminToken;
});
const { GET, POST } = await import("./route");
const ADMIN = { "x-admin-token": "test-admin-secret", "content-type": "application/json" };

describe("/api/admin/updown", () => {
  it("无令牌 401;GET 给配置、默认值、变体、状态与概览", async () => {
    expect((await GET(new Request("http://x/api/admin/updown"))).status).toBe(401);
    const body = await (await GET(new Request("http://x/api/admin/updown", { headers: ADMIN }))).json();
    expect(body.settings.enabled).toBe(false);
    expect(body.defaults.notional).toEqual({ "5m": 20, "15m": 60 });
    expect(body.variants.map((v: { code: string }) => v.code)).toEqual(["stop10_keep"]);
    expect(body.status).toBeNull();
    expect(body.overview).toMatchObject({ byStatus: {}, settled24h: 0, void24h: 0, sessions: [] });
  });

  it("POST 归一化后落库并回读;坏体 400", async () => {
    const res = await POST(new Request("http://x/api/admin/updown", { method: "POST", headers: ADMIN, body: JSON.stringify({ enabled: true, coins: ["BTC", "eth"], notional: { "5m": 20, "15m": 60 }, execDelayMs: 300, publicVisible: false, showControlGroup: false, pathRetentionDays: 7, cycleRetentionDays: 30 }) }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.settings).toMatchObject({ enabled: true, coins: ["btc", "eth"], execDelayMs: 300, pathRetentionDays: 7 });
    const again = await (await GET(new Request("http://x/api/admin/updown", { headers: ADMIN }))).json();
    expect(again.settings.coins).toEqual(["btc", "eth"]);
    expect((await POST(new Request("http://x/api/admin/updown", { method: "POST", headers: ADMIN, body: "{\"enabled\":\"yes\"}" }))).status).toBe(400);
  });
});
