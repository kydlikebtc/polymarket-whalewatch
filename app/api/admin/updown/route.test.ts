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
const { openDb } = await import("../../../../lib/db");
const store = await import("../../../../lib/updown/store");
const { VARIANTS } = await import("../../../../lib/updown/variants");
const ADMIN = { "x-admin-token": "test-admin-secret", "content-type": "application/json" };

describe("/api/admin/updown", () => {
  it("无令牌 401;GET 给配置、默认值、变体、状态与概览", async () => {
    expect((await GET(new Request("http://x/api/admin/updown"))).status).toBe(401);
    const body = await (await GET(new Request("http://x/api/admin/updown", { headers: ADMIN }))).json();
    expect(body.settings.enabled).toBe(false);
    expect(body.defaults.notional).toEqual({ "5m": 20, "15m": 60 });
    expect(body.defaults.pathRetentionDays).toBe(7);
    expect(body.variants.map((v: { code: string }) => v.code)).toEqual(["stop10_keep"]);
    expect(body.status).toBeNull();
    expect(body.overview).toMatchObject({ byStatus: {}, settled24h: 0, void24h: 0, pathBytes: 0, pathMarkets: 0, sessions: [] });
  });

  it("overview 露出路径存储:pathBytes = 全部 path_gz 的字节和,pathMarkets = 还存着路径的市场数(无路径的不算)", async () => {
    const T0 = 1_800_000_000;
    const db = openDb(process.env.DASH_DB as string);
    try {
      const seed = (cid: string, coin: string, pathJson: string | null) => {
        store.upsertMarket(db, { conditionId: cid, slug: `${coin}-updown-5m-${T0}`, coin, duration: "5m", windowStart: T0, windowEnd: T0 + 300, upToken: `${cid}u`, downToken: `${cid}d`, feesEnabled: true, feeSchedule: null }, T0 - 100);
        store.openCycles(db, store.getMarket(db, cid)!, VARIANTS, 20, T0);
        store.endMarket(db, cid, { pathJson, msgCount: 1, downtimeSec: 0, nowSec: T0 + 315, voidReason: null });
      };
      seed("0xp1", "btc", JSON.stringify({ v: 1, t0: T0, n: 300, pad: "0123456789".repeat(400) }));
      seed("0xp2", "eth", JSON.stringify({ v: 1, t0: T0, n: 300, pad: "abcdefghij".repeat(100) }));
      seed("0xp3", "sol", null); // void / 无路径
      const bytes = ["0xp1", "0xp2"].reduce((a, cid) => a + store.getMarket(db, cid)!.path_gz!.length, 0);
      expect(bytes).toBeGreaterThan(0);
      const body = await (await GET(new Request("http://x/api/admin/updown", { headers: ADMIN }))).json();
      expect(body.overview).toMatchObject({ pathBytes: bytes, pathMarkets: 2 });
    } finally {
      db.prepare("DELETE FROM updown_cycles").run();
      db.prepare("DELETE FROM updown_markets").run();
      db.close();
    }
  });

  it("overview.sessions 带录制器的 errors / skipped(运营页会话表显示错误数)", async () => {
    const db = openDb(process.env.DASH_DB as string);
    try {
      const id = store.openSessionRow(db, { conditionId: "0xs1", windowStart: 1_800_000_000, openedAt: 1_799_999_975, assets: 2 });
      store.closeSessionRow(db, id, { closedAt: 1_800_000_330, msgs: 1234, reconnects: 1, downtimeMs: 800, errors: 4, skipped: 999, error: null, lastClose: null });
      const body = await (await GET(new Request("http://x/api/admin/updown", { headers: ADMIN }))).json();
      expect(body.overview.sessions[0]).toMatchObject({ id, msgs: 1234, reconnects: 1, downtime_ms: 800, errors: 4, skipped: 999, error: null });
    } finally {
      db.prepare("DELETE FROM updown_sessions").run();
      db.close();
    }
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
