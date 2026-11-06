import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 存储台账:真库(临时文件),零上游,没有 mock。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "storage-admin-"));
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
const { openDb } = await import("../../../../lib/db");
const { maybeMeasureStorage, RETENTION_RULES } =
  await import("../../../../lib/storageLedger");

const ADMIN = { "x-admin-token": "test-admin-secret" };
const URL_ = "http://x/api/admin/storage";

describe("/api/admin/storage", () => {
  it("没有令牌 401;还没量过给一份空报告", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    expect(res.status).toBe(200);
    const { report } = await res.json();
    expect(report).toMatchObject({ run: null, growth: null, tables: [] });
    expect(report.retention).toHaveLength(RETENTION_RULES.length);
  });

  it("引擎量过之后:逐表的读数跟着台账走,路由自己不量库", async () => {
    const db = openDb(process.env.DASH_DB as string);
    try {
      const r = await maybeMeasureStorage(db, { pause: async () => {} });
      expect(r).not.toBeNull();
    } finally {
      db.close();
    }
    const { report } = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(report.run.tables).toBeGreaterThan(90);
    expect(report.run.failed).toBe(0);
    const names = report.tables.map((t: { name: string }) => t.name);
    expect(names).toContain("alerts");
    expect(names).toContain("storage_ledger");
    expect(report.retention[0]).toMatchObject({
      table: "smart_positions_daily",
      archive: true,
      verdict: "empty",
    });
    // 再读一次:台账还是那一天的一份,没有因为打开页面多量一次。
    const again = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(again.report.days).toBe(1);
  });
});
