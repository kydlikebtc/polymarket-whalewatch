import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 「事件前异常押注回看」卡片(下一轮脑暴 W21):真库(临时文件),零上游。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "fresh-longshots-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
const upstream = vi.fn(() => {
  throw new Error("回看不该调上游");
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

const ADMIN = { "x-admin-token": "test-admin-secret" };
const URL_ = "http://x/api/admin/fresh-longshots";

describe("/api/admin/fresh-longshots", () => {
  it("没有令牌 401;记 10 分钟,?fresh=1 重算", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    const first = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(first.cached).toBe(false);
    expect(first.report.cohorts.fresh.bets).toBe(0);

    const db = openDb(process.env.DASH_DB!);
    const now = Math.floor(Date.now() / 1000);
    db.prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', 'k1', ?, ?)",
    ).run(
      JSON.stringify({
        proxyWallet: "0x" + "a1".repeat(20),
        conditionId: "0x" + "1".repeat(64),
        side: "BUY",
        price: 0.1,
        size: 100_000,
        timestamp: now - 3 * 86_400,
      }),
      now - 3 * 86_400,
    );
    db.close();

    const cached = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(cached.cached).toBe(true);
    expect(cached.report.cohorts.unknown.bets).toBe(0);
    const fresh = await (
      await GET(new Request(`${URL_}?fresh=1`, { headers: ADMIN }))
    ).json();
    expect(fresh.cached).toBe(false);
    expect(fresh.report.cohorts.unknown.bets).toBe(1);
    expect(upstream).not.toHaveBeenCalled();
  });
});
