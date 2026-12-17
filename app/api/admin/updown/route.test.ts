import { afterAll, describe, expect, it, vi } from "vitest";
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
    expect(body.variants.map((v: { code: string }) => v.code)).toEqual(["stop10_keep", "stop10_keep_d100"]);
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

  it("overview.sessions 每行带所属市场(condition_id + JOIN 出的 slug)与最近一次断线 last_close;旧版按窗口的行两者为 null", async () => {
    const T0 = 1_800_000_000;
    const db = openDb(process.env.DASH_DB as string);
    try {
      store.upsertMarket(db, { conditionId: "0xm5", slug: `btc-updown-5m-${T0}`, coin: "btc", duration: "5m", windowStart: T0, windowEnd: T0 + 300, upToken: "u5", downToken: "d5", feesEnabled: true, feeSchedule: null }, T0 - 100);
      // 旧版(每 5 分钟窗口一条连接)留下的行:没有 condition_id、也没有 last_close
      const legacy = Number(
        db.prepare("INSERT INTO updown_sessions (window_start, opened_at, closed_at, assets, msgs) VALUES (?, ?, ?, 32, 750000)").run(T0 - 300, T0 - 330, T0 + 30).lastInsertRowid,
      );
      const id = store.openSessionRow(db, { conditionId: "0xm5", windowStart: T0, openedAt: T0 - 25, assets: 2 });
      store.closeSessionRow(db, id, { closedAt: T0 + 315, msgs: 60_000, reconnects: 3, downtimeMs: 1200, errors: 0, skipped: 50_000, error: null, lastClose: "1013 slow consumer: send buffer full" });
      const body = await (await GET(new Request("http://x/api/admin/updown", { headers: ADMIN }))).json();
      const byId = new Map((body.overview.sessions as { id: number }[]).map((s) => [s.id, s]));
      expect(byId.get(id)).toMatchObject({ condition_id: "0xm5", slug: `btc-updown-5m-${T0}`, window_start: T0, assets: 2, last_close: "1013 slow consumer: send buffer full" });
      expect(byId.get(legacy)).toMatchObject({ condition_id: null, slug: null, window_start: T0 - 300, assets: 32, last_close: null });
      expect((body.overview.sessions as { id: number }[]).map((s) => s.id)).toEqual([id, legacy]); // 新的在前
    } finally {
      db.prepare("DELETE FROM updown_sessions").run();
      db.prepare("DELETE FROM updown_markets").run();
      db.close();
    }
  });

  it("overview.sessions 列最近 40 条(每个市场一条连接后一轮 5 分钟就有 16 条),按 id 倒序", async () => {
    const db = openDb(process.env.DASH_DB as string);
    try {
      const ids: number[] = [];
      for (let k = 0; k < 45; k++) ids.push(store.openSessionRow(db, { conditionId: `0xk${k}`, windowStart: 1_800_000_000, openedAt: 1_799_999_975 + k, assets: 2 }));
      const body = await (await GET(new Request("http://x/api/admin/updown", { headers: ADMIN }))).json();
      expect((body.overview.sessions as { id: number }[]).map((s) => s.id)).toEqual(ids.slice(5).reverse());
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

  describe("每条策略单独开关 disabledKeys", () => {
    const BASE = { enabled: true, coins: ["btc", "eth"], notional: { "5m": 20, "15m": 60 }, execDelayMs: 250, publicVisible: false, showControlGroup: false, pathRetentionDays: 7, cycleRetentionDays: 90 };
    const post = (body: unknown) =>
      POST(new Request("http://x/api/admin/updown", { method: "POST", headers: ADMIN, body: JSON.stringify(body) }));
    const get = async () => (await GET(new Request("http://x/api/admin/updown", { headers: ADMIN }))).json();

    it("旧设置行(加字段之前写的)没有 disabledKeys → GET 给 [];defaults 也带 []", async () => {
      const db = openDb(process.env.DASH_DB as string);
      try {
        db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES ('updown_sim', ?)").run(JSON.stringify(BASE));
      } finally {
        db.close();
      }
      const body = await get();
      expect(body.settings).toMatchObject({ coins: ["btc", "eth"], disabledKeys: [] });
      expect(body.defaults.disabledKeys).toEqual([]);
    });

    it("合法键经归一化落库并回读(按 coins × [5m, 15m] 排序;币种不在 coins 里的键丢掉)", async () => {
      const res = await post({ ...BASE, disabledKeys: ["eth_15m", "btc_5m", "sol_5m"] });
      expect(res.status).toBe(200);
      expect((await res.json()).settings.disabledKeys).toEqual(["btc_5m", "eth_15m"]);
      expect((await get()).settings.disabledKeys).toEqual(["btc_5m", "eth_15m"]);
    });

    it("非法键(周期 / 分隔符 / 大写 / 非字符串)或超过 80 个 → 400,库里的值不变", async () => {
      await post({ ...BASE, disabledKeys: ["btc_5m"] });
      for (const bad of [["btc_1h"], ["btc-5m"], ["BTC_5m"], [5], "btc_5m", Array.from({ length: 81 }, (_, i) => `c${i}_5m`)]) {
        expect((await post({ ...BASE, disabledKeys: bad })).status).toBe(400);
      }
      expect((await get()).settings.disabledKeys).toEqual(["btc_5m"]);
    });

    it("请求体不带 disabledKeys(旧客户端)→ 沿用库里的值,不把单独关闭的策略悄悄全打开;带 [] 才是全开", async () => {
      await post({ ...BASE, disabledKeys: ["eth_5m"] });
      const res = await post({ ...BASE, execDelayMs: 300 });
      expect(res.status).toBe(200);
      expect((await res.json()).settings).toMatchObject({ execDelayMs: 300, disabledKeys: ["eth_5m"] });
      expect((await (await post({ ...BASE, disabledKeys: [] })).json()).settings.disabledKeys).toEqual([]);
    });

    describe("每条策略露出开关 hiddenKeys(语义同 disabledKeys,与它互相独立)", () => {
      it("旧设置行(加字段之前写的)没有 hiddenKeys → GET 给 [];defaults 也带 []", async () => {
        const db = openDb(process.env.DASH_DB as string);
        try {
          db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES ('updown_sim', ?)").run(JSON.stringify({ ...BASE, disabledKeys: ["btc_5m"] }));
        } finally {
          db.close();
        }
        const body = await get();
        expect(body.settings).toMatchObject({ disabledKeys: ["btc_5m"], hiddenKeys: [] });
        expect(body.defaults.hiddenKeys).toEqual([]);
      });

      it("合法键经归一化落库并回读(按 coins × [5m, 15m] 排序;币种不在 coins 里的键丢掉);非法键或超过 80 个 → 400,库里的值不变", async () => {
        const res = await post({ ...BASE, hiddenKeys: ["eth_15m", "btc_5m", "sol_5m"] });
        expect(res.status).toBe(200);
        expect((await res.json()).settings.hiddenKeys).toEqual(["btc_5m", "eth_15m"]);
        for (const bad of [["btc_1h"], ["BTC_5m"], [5], "btc_5m", Array.from({ length: 81 }, (_, i) => `c${i}_5m`)]) {
          expect((await post({ ...BASE, hiddenKeys: bad })).status).toBe(400);
        }
        expect((await get()).settings.hiddenKeys).toEqual(["btc_5m", "eth_15m"]);
      });

      it("不带 hiddenKeys(旧客户端)→ 沿用库里的值;带 [] 才是全露出;两组键各管各的,只带一组另一组不动", async () => {
        await post({ ...BASE, disabledKeys: ["eth_5m"], hiddenKeys: ["btc_15m"] });
        const keepHidden = await (await post({ ...BASE, disabledKeys: [] })).json();
        expect(keepHidden.settings).toMatchObject({ disabledKeys: [], hiddenKeys: ["btc_15m"] });
        const keepDisabled = await (await post({ ...BASE, disabledKeys: ["eth_5m"] })).json();
        expect(keepDisabled.settings).toMatchObject({ disabledKeys: ["eth_5m"], hiddenKeys: ["btc_15m"] });
        const onlyHidden = await (await post({ ...BASE, hiddenKeys: ["eth_5m", "eth_15m"] })).json();
        expect(onlyHidden.settings).toMatchObject({ disabledKeys: ["eth_5m"], hiddenKeys: ["eth_5m", "eth_15m"] });
        expect((await (await post({ ...BASE, hiddenKeys: [] })).json()).settings).toMatchObject({ disabledKeys: ["eth_5m"], hiddenKeys: [] });
      });

      it("保存日志带 hidden=[…],没带该字段时注明 (hiddenKeys kept)", async () => {
        const log = vi.spyOn(console, "log").mockImplementation(() => {});
        try {
          await post({ ...BASE, disabledKeys: ["btc_5m"], hiddenKeys: ["eth_15m"] });
          await post({ ...BASE });
          const lines = log.mock.calls.map(([m]) => String(m)).filter((m) => m.startsWith("[updown] settings saved"));
          expect(lines).toEqual([
            "[updown] settings saved enabled=true coins=2 public=false disabled=[btc_5m] hidden=[eth_15m]",
            "[updown] settings saved enabled=true coins=2 public=false disabled=[btc_5m] hidden=[eth_15m] (disabledKeys kept) (hiddenKeys kept)",
          ]);
        } finally {
          log.mockRestore();
        }
      });
    });

    it("状态行里的 disabledKeys(引擎每拍写)原样带出", async () => {
      const db = openDb(process.env.DASH_DB as string);
      try {
        store.setRecorderStatus(db, { enabled: true, updatedAt: 1, lastTickSec: 1, sessions: [], liveMarkets: 0, pendingSettlement: 0, msgsPerSec: 0, disabledKeys: ["btc_5m"] });
      } finally {
        db.close();
      }
      expect((await get()).status).toMatchObject({ enabled: true, disabledKeys: ["btc_5m"] });
    });
  });
});
