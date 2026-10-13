import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { openDb } from "../../../lib/db";
import { DEFAULT_UPDOWN_SETTINGS, setUpdownSettings } from "../../../lib/updown/settings";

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
});
