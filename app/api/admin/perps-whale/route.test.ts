import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 「永续大户动作推送」卡(Y8,T30):真库(临时文件),零上游。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "perps-whale-admin-"));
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
const URL_ = "http://x/api/admin/perps-whale";

describe("/api/admin/perps-whale", () => {
  it("没有令牌 401;GET 给开关、读数和 P2 核对;POST 改开关、记下打开时刻和 switch_log,坏 body 400", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    const first = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(first).toMatchObject({
      open: false,
      onAt: null,
      rules: 0,
      users: 0,
      lastRun: null,
      portfolioUsedThisMinute: 0,
    });
    expect(first.p2).toMatchObject({
      samples: 0,
      rate: null,
      verdict: "thin",
      minSamples: 200,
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
    expect(on.onAt).toBeGreaterThan(0);
    const db = openDb(process.env.DASH_DB!);
    try {
      expect(
        db.prepare("SELECT key, from_value, to_value FROM switch_log").all(),
      ).toEqual([
        { key: "perps_whale_alerts", from_value: "关", to_value: "开" },
      ]);
    } finally {
      db.close();
    }
  });
});
