import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { openDb } from "../../../../../lib/db";
import * as store from "../../../../../lib/updown/store";
import { VARIANTS } from "../../../../../lib/updown/variants";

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

describe("GET /api/updown/cycle/[id]", () => {
  it("非法 id → 400;隐藏时匿名 → 404;管理员拿到轮 + 市场 + 路径", async () => {
    const db = openDb(process.env.DASH_DB!);
    store.upsertMarket(db, { conditionId: "0xc1", slug: "btc-updown-5m-1800000000", coin: "btc", duration: "5m", windowStart: T0, windowEnd: T0 + 300, upToken: "u", downToken: "d", feesEnabled: true, feeSchedule: null }, T0);
    store.openCycles(db, store.getMarket(db, "0xc1")!, VARIANTS, 20, T0);
    store.endMarket(db, "0xc1", { pathJson: JSON.stringify({ v: 1, t0: T0, n: 300, up: { bb: [], ba: [], lt: [] }, down: { bb: [], ba: [], lt: [] }, ladders: [] }), msgCount: 1, downtimeSec: 0, nowSec: T0 + 300, voidReason: null });
    const id = store.listCyclesOf(db, "0xc1")[0].id;
    db.close();
    expect((await GET(new Request("http://x/api/updown/cycle/abc"), params("abc"))).status).toBe(400);
    expect((await GET(new Request(`http://x/api/updown/cycle/${id}`), params(String(id)))).status).toBe(404);
    const res = await GET(new Request(`http://x/api/updown/cycle/${id}`, { headers: { "x-admin-token": "test-admin-secret" } }), params(String(id)));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.cycle).toMatchObject({ id, slug: "btc-updown-5m-1800000000", status: "ended" });
    expect(body.market).toMatchObject({ windowEnd: T0 + 300, msgCount: 1 });
    expect(body.path.v).toBe(1);
    expect((await GET(new Request("http://x/api/updown/cycle/999", { headers: { "x-admin-token": "test-admin-secret" } }), params("999"))).status).toBe(404);
  });
});
