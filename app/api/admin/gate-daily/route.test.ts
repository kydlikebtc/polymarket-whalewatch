import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 开关与闸门的每日读数：真库（临时文件），零上游，只读表。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "gate-daily-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
const upstream = vi.fn(() => {
  throw new Error("闸门读数接口不该调上游");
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
const { openDb } = await import("../../../../lib/db");
const { maybeComputeGateDaily } = await import("../../../../lib/gateDaily");

const ADMIN = { "x-admin-token": "test-admin-secret" };
const URL_ = "http://x/api/admin/gate-daily";

describe("/api/admin/gate-daily", () => {
  it("没有令牌 401；表空时 day 是 null、行是空的，清单照给", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.day).toBeNull();
    expect(body.rows).toEqual([]);
    expect(body.gates).toHaveLength(28);
    expect(body.gates[0]).not.toHaveProperty("read");
    expect(body.lastChanges).toEqual({});
  });

  it("算过一天：读到那一天的行和结论用词；?day 不合格式 400；没碰上游", async () => {
    const db = openDb(process.env.DASH_DB as string);
    try {
      maybeComputeGateDaily(db, Date.UTC(2026, 11, 17, 0, 10) / 1000, {});
    } finally {
      db.close();
    }
    const body = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(body.day).toBe("2026-12-17");
    expect(body.rows).toHaveLength(28);
    expect(body.rows[0]).toHaveProperty("word");
    expect(body.history[0].day).toBe("2026-12-17");
    const one = await (
      await GET(new Request(`${URL_}?day=2026-12-17`, { headers: ADMIN }))
    ).json();
    expect(one.rows).toHaveLength(28);
    expect(
      (await GET(new Request(`${URL_}?day=bad`, { headers: ADMIN }))).status,
    ).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });
});
