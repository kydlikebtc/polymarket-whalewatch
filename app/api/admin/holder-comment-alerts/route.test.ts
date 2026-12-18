import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 「持仓者发言」卡(Y15,T37):真库(临时文件),零上游。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "holder-comment-alerts-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
vi.stubGlobal(
  "fetch",
  vi.fn(() => {
    throw new Error("管理卡不该调上游");
  }),
);
afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  process.env.ADMIN_TOKEN = saved.adminToken;
});

const { GET, POST } = await import("./route");
const { openDb } = await import("../../../../lib/db");

const ADMIN = { "x-admin-token": "test-admin-secret" };
const URL_ = "http://x/api/admin/holder-comment-alerts";

describe("/api/admin/holder-comment-alerts", () => {
  it("没有令牌 401;GET 给开关和读数;POST 改开关并记进 switch_log,坏 body 400", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    const first = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(first).toMatchObject({
      open: false,
      rules: 0,
      users: 0,
      lastRun: null,
      run: null,
      stale: true,
      stored: { total: 0, day: 0 },
    });
    expect(
      (
        await POST(
          new Request(URL_, { method: "POST", headers: ADMIN, body: "{}" }),
        )
      ).status,
    ).toBe(400);
    const on = await (
      await POST(
        new Request(URL_, {
          method: "POST",
          headers: ADMIN,
          body: JSON.stringify({ open: true }),
        }),
      )
    ).json();
    expect(on.open).toBe(true);
    const db = openDb(process.env.DASH_DB!);
    try {
      expect(
        db.prepare("SELECT key, from_value, to_value FROM switch_log").all(),
      ).toEqual([
        { key: "holder_comment_alerts", from_value: "关", to_value: "开" },
      ]);
    } finally {
      db.close();
    }
  });
});
