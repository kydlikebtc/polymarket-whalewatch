import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 合单校准的可跟性报告：真库（临时文件），零上游，fetch 被换成一碰就报错的桩。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "order-follow-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
const upstream = vi.fn(() => {
  throw new Error("可跟性报告不该调上游");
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
const { fakeWallet } = await import("../../../../lib/orders/fixtures/dec03");

const ADMIN = { "x-admin-token": "test-admin-secret" };
const URL_ = "http://x/api/admin/order-follow";

describe("/api/admin/order-follow", () => {
  it("没有令牌 401，令牌不对 401；空库给一份空报告，读数是 null 不是 0", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    expect(
      (await GET(new Request(URL_, { headers: { "x-admin-token": "wrong" } })))
        .status,
    ).toBe(401);
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    expect(res.status).toBe(200);
    const { report } = await res.json();
    expect(report.ledger).toEqual({
      rows: 0,
      skipped: 0,
      settled: 0,
      markets: 0,
    });
    expect(report.minuteSince).toEqual(expect.any(Number)); // 迁移记下的加列时刻
    expect(report.tiers).toHaveLength(7);
    expect(report.tiers[0].atTier.hit.rate).toBeNull();
    expect(report.tiers[0].atTier.ret.mean).toBeNull();
    expect(report.declarations).toHaveLength(12);
  });

  it("有提醒和结果：报告读到；?download=1 给附件；没碰上游", async () => {
    const at = Math.floor(Date.now() / 1000) - 3_600;
    const db = openDb(process.env.DASH_DB as string);
    try {
      for (let i = 0; i < 3; i++) {
        const id = Number(
          db
            .prepare(
              "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)",
            )
            .run(
              `k${i}`,
              JSON.stringify({
                proxyWallet: fakeWallet(i + 1),
                asset: "tokA",
                conditionId: `0xc${i}`,
                side: "BUY",
                price: 0.5,
                size: 30_000,
                timestamp: at - 5,
                outcomeIndex: 0,
              }),
              at,
            ).lastInsertRowid,
        );
        db.prepare(
          "INSERT INTO alert_outcomes (alert_id, price_1m, price_10m, resolved, resolution_price, won) VALUES (?, 0.52, 0.55, 1, 1, 1)",
        ).run(id);
      }
    } finally {
      db.close();
    }
    const { report } = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(report.ledger).toEqual({
      rows: 3,
      skipped: 0,
      settled: 3,
      markets: 3,
    });
    const m1 = report.tiers.find((t: { key: string }) => t.key === "1m");
    expect(m1.priced).toBe(3);
    expect(m1.atTier.hit.n).toBe(3);
    expect(m1.atTier.hit.rate).toBeNull(); // 样本不足
    const dl = await GET(new Request(`${URL_}?download=1`, { headers: ADMIN }));
    expect(dl.headers.get("content-disposition")).toMatch(
      /^attachment; filename="order-follow-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect((await dl.json()).ledger.rows).toBe(3);
    expect(upstream).not.toHaveBeenCalled();
  });
});
