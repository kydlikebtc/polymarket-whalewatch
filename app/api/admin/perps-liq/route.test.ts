import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 「永续爆仓提醒」卡（Z7）：真库（临时文件），零上游。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "perps-liq-admin-"));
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
const URL_ = "http://x/api/admin/perps-liq";
const post = (body: unknown) =>
  POST(
    new Request(URL_, {
      method: "POST",
      headers: ADMIN,
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

describe("/api/admin/perps-liq", () => {
  it("没有令牌 401；GET 给开关、门槛和试算；POST 改开关和门槛、记进 switch_log，坏 body 和越界的门槛 400", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    const first = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(first).toMatchObject({
      open: false,
      onAt: null,
      thresholds: { burstUsd: 250_000, windowUsd: 1_000_000 },
      limits: {
        burst: { default: 250_000, min: 50_000 },
        window: { default: 1_000_000, min: 100_000 },
      },
      rules: 0,
      users: 0,
      lastRun: null,
      recent: [],
      data: { since: null, days: 0 },
      dryRun: { days: 7, liqs: 0, alerts: 0 },
    });
    expect((await post("{}")).status).toBe(400);
    expect((await post("not json")).status).toBe(400);
    expect((await post({ burstUsd: 1 })).status).toBe(400);
    const on = await (await post({ open: true })).json();
    expect(on.open).toBe(true);
    expect(on.onAt).toBeGreaterThan(0);
    const t = await (
      await post({ burstUsd: 500_000, windowUsd: 2_000_000 })
    ).json();
    expect(t.thresholds).toEqual({ burstUsd: 500_000, windowUsd: 2_000_000 });
    expect(t.open).toBe(true);
    const db = openDb(process.env.DASH_DB!);
    try {
      expect(
        db
          .prepare(
            "SELECT key, from_value, to_value FROM switch_log ORDER BY id",
          )
          .all(),
      ).toEqual([
        { key: "perps_liq_alerts", from_value: "关", to_value: "开" },
        {
          key: "perps_liq_burst_usd",
          from_value: "250000",
          to_value: "500000",
        },
        {
          key: "perps_liq_window_usd",
          from_value: "1000000",
          to_value: "2000000",
        },
      ]);
    } finally {
      db.close();
    }
  });
});
