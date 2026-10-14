import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { openDb } from "../../../../../lib/db";
import { DEFAULT_UPDOWN_SETTINGS, setUpdownSettings } from "../../../../../lib/updown/settings";
import * as store from "../../../../../lib/updown/store";
import { VARIANTS } from "../../../../../lib/updown/variants";

// 模拟第二阶段的注册表:主组 + 一个非主组对照变体。路由的 allowedCodes 由
// VARIANTS.filter(管理员 ∨ showControlGroup ∨ 主组) 推导 —— 对照组只写进库行、不注册的话,
// 连管理员也是 404(实测),「管理员看得见对照组」这一支就测不到。
const CONTROL = vi.hoisted(() => ({ code: "stop10_cancel", stopPrice: 0.1, policy: "cancel" as const, primary: false }));
vi.mock("../../../../../lib/updown/variants", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../../lib/updown/variants")>();
  return { ...actual, VARIANTS: Object.freeze([...actual.VARIANTS, CONTROL]) };
});

const saved = { dashDb: process.env.DASH_DB, publicReadonly: process.env.PUBLIC_READONLY, adminToken: process.env.ADMIN_TOKEN };
const dir = mkdtempSync(join(tmpdir(), "updown-cycle-route-"));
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
const T0 = 1_800_000_000;
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const ADMIN = { "x-admin-token": "test-admin-secret" };
const VARY = "x-admin-token, cookie";
let ids: Record<string, number> = {};

beforeAll(() => {
  const db = openDb(process.env.DASH_DB!);
  store.upsertMarket(db, { conditionId: "0xc1", slug: "btc-updown-5m-1800000000", coin: "btc", duration: "5m", windowStart: T0, windowEnd: T0 + 300, upToken: "u", downToken: "d", feesEnabled: true, feeSchedule: null }, T0);
  const market = store.getMarket(db, "0xc1")!;
  store.openCycles(db, market, VARIANTS.filter((v) => v.primary), 20, T0);
  // 同一市场再开一轮非主组对照变体,专门钉 allowedCodes 接线。
  store.openCycles(db, market, [CONTROL], 20, T0);
  store.endMarket(db, "0xc1", { pathJson: JSON.stringify({ v: 1, t0: T0, n: 300, up: { bb: [], ba: [], lt: [] }, down: { bb: [], ba: [], lt: [] }, ladders: [] }), msgCount: 1, downtimeSec: 0, nowSec: T0 + 300, voidReason: null });
  ids = Object.fromEntries(store.listCyclesOf(db, "0xc1").map((c) => [c.variant, c.id]));
  db.close();
});

describe("GET /api/updown/cycle/[id]", () => {
  it("非法 id → 400;隐藏时匿名 → 404;管理员拿到轮 + 市场 + 路径", async () => {
    const id = ids.stop10_keep;
    expect((await GET(new Request("http://x/api/updown/cycle/abc"), params("abc"))).status).toBe(400);
    const hidden = await GET(new Request(`http://x/api/updown/cycle/${id}`), params(String(id)));
    expect(hidden.status).toBe(404);
    expect(hidden.headers.get("vary")).toBe(VARY);
    const res = await GET(new Request(`http://x/api/updown/cycle/${id}`, { headers: ADMIN }), params(String(id)));
    expect(res.status).toBe(200);
    expect(res.headers.get("vary")).toBe(VARY);
    const body = await res.json();
    expect(body.cycle).toMatchObject({ id, slug: "btc-updown-5m-1800000000", status: "ended" });
    expect(body.market).toMatchObject({ windowEnd: T0 + 300, msgCount: 1 });
    expect(body.path.v).toBe(1);
    expect((await GET(new Request("http://x/api/updown/cycle/999", { headers: ADMIN }), params("999"))).status).toBe(404);
  });

  it("公开后:对照组轮对未授权访客 404(not found)、主组 200;管理员看得到对照组", async () => {
    const db = openDb(process.env.DASH_DB!);
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, publicVisible: true });
    db.close();
    const control = String(ids.stop10_cancel);
    const anonControl = await GET(new Request(`http://x/api/updown/cycle/${control}`), params(control));
    expect(anonControl.status).toBe(404);
    expect(await anonControl.json()).toEqual({ error: "not found" });
    const primary = String(ids.stop10_keep);
    expect((await GET(new Request(`http://x/api/updown/cycle/${primary}`), params(primary))).status).toBe(200);
    const adminControl = await GET(new Request(`http://x/api/updown/cycle/${control}`, { headers: ADMIN }), params(control));
    expect(adminControl.status).toBe(200);
    expect((await adminControl.json()).cycle).toMatchObject({ id: ids.stop10_cancel, variant: "stop10_cancel" });
  });

  it("公开且打开 showControlGroup:匿名也看得到对照组轮", async () => {
    const db = openDb(process.env.DASH_DB!);
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, publicVisible: true, showControlGroup: true });
    db.close();
    const control = String(ids.stop10_cancel);
    const res = await GET(new Request(`http://x/api/updown/cycle/${control}`), params(control));
    expect(res.status).toBe(200);
    expect((await res.json()).cycle.variant).toBe("stop10_cancel");
  });

  it("逐条露出:轮所属策略(btc_5m)未露出 → 匿名 404 not found(与不存在的 id 同形,带 Vary);管理员 200;藏的是别的策略不受影响", async () => {
    const primary = String(ids.stop10_keep);
    const setHidden = (hiddenKeys: string[]) => {
      const db = openDb(process.env.DASH_DB!);
      setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, publicVisible: true, showControlGroup: true, hiddenKeys });
      db.close();
    };
    setHidden(["btc_5m"]);
    const anon = await GET(new Request(`http://x/api/updown/cycle/${primary}`), params(primary));
    expect(anon.status).toBe(404);
    expect(anon.headers.get("vary")).toBe(VARY);
    expect(await anon.json()).toEqual({ error: "not found" });
    const control = String(ids.stop10_cancel); // 对照组公开也一样:看键,不看变体
    expect((await GET(new Request(`http://x/api/updown/cycle/${control}`), params(control))).status).toBe(404);
    const admin = await GET(new Request(`http://x/api/updown/cycle/${primary}`, { headers: ADMIN }), params(primary));
    expect(admin.status).toBe(200);
    expect((await admin.json()).cycle).toMatchObject({ id: ids.stop10_keep, coin: "btc", duration: "5m" });

    setHidden(["btc_15m", "eth_5m"]);
    expect((await GET(new Request(`http://x/api/updown/cycle/${primary}`), params(primary))).status).toBe(200);
  });
});
