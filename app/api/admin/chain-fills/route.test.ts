import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 链上大额成交对账：真库（临时文件），零上游，只读表。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "chain-fills-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
vi.stubGlobal(
  "fetch",
  vi.fn(() => {
    throw new Error("对账接口不该调上游");
  }),
);
afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  process.env.ADMIN_TOKEN = saved.adminToken;
});

const { GET } = await import("./route");
const { openDb } = await import("../../../../lib/db");
const { writeChainFillRow } = await import("../../../../lib/chainFills");

const ADMIN = { "x-admin-token": "test-admin-secret" };
const URL_ = "http://x/api/admin/chain-fills";

describe("/api/admin/chain-fills", () => {
  it("没有令牌 401;days 不合法 400;有行时给合计、结论和逐小时行(样本解开成数组)", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    expect(
      (await GET(new Request(`${URL_}?days=0`, { headers: ADMIN }))).status,
    ).toBe(400);
    expect(
      (await GET(new Request(`${URL_}?days=x`, { headers: ADMIN }))).status,
    ).toBe(400);
    const db = openDb(process.env.DASH_DB!);
    const hour = Math.floor(Date.now() / 1000 / 3600) * 3600 - 3600;
    writeChainFillRow(db, {
      hour,
      status: "ok",
      chainCount: 3,
      chainUsd: 90_000,
      matched: 2,
      apiOnly: 0,
      missing: 1,
      missingUsd: 30_000,
      unchecked: 0,
      undecoded: 0,
      blocksScanned: 1800,
      blocksTotal: 1800,
      calls: 4,
      sample: ["0xabc"],
      error: null,
      computedAt: hour + 4200,
    });
    db.close();
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.rules).toEqual({
      minUsd: 10_000,
      callBudget: 10,
      missRateLine: 0.01,
    });
    expect(body.summary).toMatchObject({
      hours: 1,
      chainCount: 3,
      missing: 1,
      verdict: "thin",
    });
    expect(body.hours).toHaveLength(1);
    expect(body.hours[0]).toMatchObject({
      hour,
      status: "ok",
      sample: ["0xabc"],
    });
  });
});
