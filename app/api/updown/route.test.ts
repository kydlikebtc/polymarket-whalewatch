import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { openDb } from "../../../lib/db";
import { DEFAULT_UPDOWN_SETTINGS, setUpdownSettings } from "../../../lib/updown/settings";
import * as store from "../../../lib/updown/store";
import { VARIANTS } from "../../../lib/updown/variants";

// 与 app/api/follow/route.test.ts 同一套写法:env 在动态 import 路由之前以顶层语句落地。
const saved = { dashDb: process.env.DASH_DB, publicReadonly: process.env.PUBLIC_READONLY, adminToken: process.env.ADMIN_TOKEN };
const dir = mkdtempSync(join(tmpdir(), "updown-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  process.env.ADMIN_TOKEN = saved.adminToken;
});
const { GET } = await import("./route");
const ADMIN = { "x-admin-token": "test-admin-secret" };

describe("GET /api/updown", () => {
  it("默认不公开:匿名只得 visible:false;管理员全量(含变体表与空格子)", async () => {
    const anon = await (await GET(new Request("http://x/api/updown"))).json();
    expect(anon).toEqual({ visible: false, admin: false });
    const res = await GET(new Request("http://x/api/updown", { headers: ADMIN }));
    expect(res.headers.get("vary")).toContain("x-admin-token");
    const body = await res.json();
    expect(body.visible).toBe(true);
    expect(body.admin).toBe(true);
    expect(body.variants.map((v: { code: string }) => v.code)).toEqual(["stop10_keep"]);
    expect(body.cells).toEqual([]);
    expect(body.notional).toEqual({ "5m": 20, "15m": 60 });
  });

  it("打开公开可见后匿名可读;查询参数经解析回显;对照组参数在未允许时被忽略", async () => {
    const db = openDb(process.env.DASH_DB!);
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, publicVisible: true });
    db.close();
    const body = await (await GET(new Request("http://x/api/updown?coin=BTC&days=7&control=1"))).json();
    expect(body.visible).toBe(true);
    expect(body.admin).toBe(false);
    expect(body.query).toMatchObject({ coin: "btc", days: 7, includeControl: false });
    expect(body.recorder).toMatchObject({ enabled: false });
  });

  it("disabledKeys 对所有可见者都给:公开时匿名与管理员拿到同一份(页面据此挂「已停用」)", async () => {
    const db = openDb(process.env.DASH_DB!);
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, publicVisible: true, disabledKeys: ["btc_5m"] });
    db.close();
    const anon = await (await GET(new Request("http://x/api/updown"))).json();
    expect(anon).toMatchObject({ visible: true, admin: false, disabledKeys: ["btc_5m"] });
    const admin = await (await GET(new Request("http://x/api/updown", { headers: ADMIN }))).json();
    expect(admin).toMatchObject({ visible: true, admin: true, disabledKeys: ["btc_5m"] });
  });
});

describe("GET /api/updown · 逐条露出(hiddenKeys)", () => {
  // 路由按真实时钟取 days 窗口:种子铺在 1 小时前(5m / 15m 对齐)。
  const RECENT = Math.floor((Math.floor(Date.now() / 1000) - 3600) / 900) * 900;
  beforeAll(() => {
    const db = openDb(process.env.DASH_DB!);
    const seed = (cid: string, coin: string, duration: "5m" | "15m", pnl: number) => {
      const len = duration === "5m" ? 300 : 900;
      store.upsertMarket(db, {
        conditionId: cid, slug: `${coin}-updown-${duration}-${RECENT}`, coin, duration, windowStart: RECENT, windowEnd: RECENT + len,
        upToken: `${cid}u`, downToken: `${cid}d`, feesEnabled: true, feeSchedule: null,
      }, RECENT - 100);
      store.openCycles(db, store.getMarket(db, cid)!, VARIANTS, 20, RECENT);
      store.endMarket(db, cid, { pathJson: null, msgCount: 1, downtimeSec: 0, nowSec: RECENT + len, voidReason: null });
      const result = { fills: [], triggers: [], upSold: 0, downSold: 0, proceeds: 0, feeUsd: 0, slippageUsd: 0, redeemUsd: 20, pnlGross: pnl, pnlNet: pnl, scenario: "no_trigger" as const, flags: [] };
      store.settleMarket(db, cid, "up", VARIANTS.map((v) => ({ variant: v.code, result })), RECENT + len + 100);
    };
    seed("0xr-btc5", "btc", "5m", 3);
    seed("0xr-eth15", "eth", "15m", -7);
    setUpdownSettings(db, {
      ...DEFAULT_UPDOWN_SETTINGS, publicVisible: true, coins: ["btc", "eth"], hiddenKeys: ["eth_15m"], disabledKeys: ["btc_5m", "eth_15m"],
    });
    db.close();
  });
  const cellKeys = (b: { cells: { coin: string; duration: string }[] }) => b.cells.map((c) => `${c.coin}_${c.duration}`).sort();

  it("匿名:未露出的策略不在格 / 曲线 / 轮明细 / KPI 汇总里,hiddenKeys 恒 [],disabledKeys 只含露出的;管理员全量带真实 hiddenKeys", async () => {
    const res = await GET(new Request("http://x/api/updown"));
    expect(res.headers.get("vary")).toBe("x-admin-token, cookie");
    const anon = await res.json();
    expect(anon).toMatchObject({
      visible: true, admin: false, visibleKeys: ["btc_5m", "btc_15m", "eth_5m"], hiddenKeys: [], disabledKeys: ["btc_5m"], coins: ["btc", "eth"],
    });
    expect(cellKeys(anon)).toEqual(["btc_5m"]);
    expect(Object.keys(anon.curves)).toEqual(["stop10_keep|btc|5m"]);
    expect(anon.cycles.total).toBe(1);
    expect(anon.summary).toMatchObject({ markets: 1, settledCycles: 1, voidCycles: 0 });
    expect(anon.summary.primary.pnlNet).toBe(3);
    // 响应正文里任何地方都不出现未露出的策略:键形、曲线键形(variant|coin|duration)、slug 形、行形
    const anonBody = JSON.stringify(anon);
    for (const leak of ["eth_15m", "|eth|15m", "eth-updown-15m", '"coin":"eth"']) expect(anonBody).not.toContain(leak);

    const admin = await (await GET(new Request("http://x/api/updown", { headers: ADMIN }))).json();
    expect(admin).toMatchObject({
      visible: true, admin: true, visibleKeys: ["btc_5m", "btc_15m", "eth_5m", "eth_15m"], hiddenKeys: ["eth_15m"], disabledKeys: ["btc_5m", "eth_15m"],
    });
    expect(cellKeys(admin)).toEqual(["btc_5m", "eth_15m"]);
    expect(admin.cycles.total).toBe(2);
    expect(admin.summary).toMatchObject({ markets: 2, settledCycles: 2 });
    expect(admin.summary.primary.pnlNet).toBe(-4);
  });

  it("匿名点名未露出的 coin + duration:回落成不限(不 404、分布为 null、轮明细只有露出的);管理员照常拿到那一条", async () => {
    const anon = await (await GET(new Request("http://x/api/updown?coin=eth&duration=15m"))).json();
    expect(anon.query).toMatchObject({ coin: null, duration: null });
    expect(anon.triggerTiming).toBeNull();
    expect(anon.cycles.rows.map((r: { coin: string }) => r.coin)).toEqual(["btc"]);
    // 点名未露出的键与点名根本不存在的键,匿名拿到的响应逐字相同(去掉生成时刻):没法借此试探藏了什么
    const withoutGeneratedAt = (b: Record<string, unknown>) => Object.fromEntries(Object.entries(b).filter(([k]) => k !== "generatedAt"));
    const missing = await (await GET(new Request("http://x/api/updown?coin=xyz&duration=5m"))).json();
    expect(withoutGeneratedAt(anon)).toEqual(withoutGeneratedAt(missing));
    const admin = await (await GET(new Request("http://x/api/updown?coin=eth&duration=15m", { headers: ADMIN }))).json();
    expect(admin.query).toMatchObject({ coin: "eth", duration: "15m" });
    expect(admin.triggerTiming).toHaveLength(10);
    expect(admin.cycles.rows.map((r: { coin: string }) => r.coin)).toEqual(["eth"]);
  });

  it("一个币两条都未露出:匿名的 coins 里也没有它;全部露出时匿名与管理员拿到同一份格", async () => {
    const db = openDb(process.env.DASH_DB!);
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, publicVisible: true, coins: ["btc", "eth"], hiddenKeys: ["eth_5m", "eth_15m"] });
    db.close();
    const anon = await (await GET(new Request("http://x/api/updown"))).json();
    expect(anon).toMatchObject({ coins: ["btc"], visibleKeys: ["btc_5m", "btc_15m"], hiddenKeys: [] });
    const body = JSON.stringify(anon);
    for (const leak of ['"eth"', "eth_", "|eth|", "eth-updown"]) expect(body).not.toContain(leak);

    const db2 = openDb(process.env.DASH_DB!);
    setUpdownSettings(db2, { ...DEFAULT_UPDOWN_SETTINGS, publicVisible: true, coins: ["btc", "eth"] });
    db2.close();
    const anonAll = await (await GET(new Request("http://x/api/updown"))).json();
    const adminAll = await (await GET(new Request("http://x/api/updown", { headers: ADMIN }))).json();
    expect(anonAll.visibleKeys).toEqual(adminAll.visibleKeys);
    expect(anonAll.cells).toEqual(adminAll.cells);
    expect(anonAll.summary).toEqual(adminAll.summary);
  });
});
