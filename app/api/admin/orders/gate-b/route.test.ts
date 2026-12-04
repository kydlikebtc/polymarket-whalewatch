import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 合单校准的闸门 B 卡片(拆单聚合 S23,P21):真库(临时文件),零上游,fetch 被换成一碰就报错的桩。
// 读法的口径在 lib/orders/recordLayers.test.ts;这里只锁令牌、响应形状和下载附件。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "order-gate-b-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
const upstream = vi.fn(() => {
  throw new Error("闸门 B 不该调上游");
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
const { openDb } = await import("../../../../../lib/db");

const ADMIN = { "x-admin-token": "test-admin-secret" };
const URL_ = "http://x/api/admin/orders/gate-b";

describe("/api/admin/orders/gate-b", () => {
  it("没有令牌 401,令牌不对 401;空库给一份空报告", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    expect(
      (await GET(new Request(URL_, { headers: { "x-admin-token": "wrong" } })))
        .status,
    ).toBe(401);
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    expect(res.status).toBe(200);
    const { report } = await res.json();
    expect(report).toMatchObject({
      empty: true,
      markets: 0,
      wallets: [],
      allOk: false,
      days: 0,
      rules: { minDays: 30, minMarkets: 100, topWallets: 20 },
    });
    expect(upstream).not.toHaveBeenCalled();
  });

  it("有已结算的提醒:报告读到;?download=1 给附件", async () => {
    const now = Math.floor(Date.now() / 1000);
    const db = openDb(process.env.DASH_DB as string);
    try {
      for (let k = 0; k < 3; k++) {
        const t = {
          proxyWallet: "0x" + String(k + 1).padStart(40, "0"),
          side: "BUY",
          asset: `tok${k}`,
          conditionId: `0xc${k}`,
          size: 50_000,
          price: 0.4,
          timestamp: now - 3_600 * (k + 1),
          title: `Market ${k}`,
          slug: `m-${k}`,
          eventSlug: `e-${k}`,
          outcome: "Yes",
          outcomeIndex: 0,
          transactionHash: `0xtx${k}`,
        };
        const id = Number(
          db
            .prepare(
              "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)",
            )
            .run(`0xtx${k}:tok${k}`, JSON.stringify(t), t.timestamp)
            .lastInsertRowid,
        );
        db.prepare(
          "INSERT INTO alert_outcomes (alert_id, resolved, resolution_price, won, checked_at) VALUES (?, 1, 1, 1, 0)",
        ).run(id);
      }
    } finally {
      db.close();
    }
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    const { report } = await res.json();
    expect(report).toMatchObject({ empty: false, markets: 3, walletsOk: true });
    expect(report.wallets).toHaveLength(3);
    const dl = await GET(new Request(`${URL_}?download=1`, { headers: ADMIN }));
    expect(dl.status).toBe(200);
    expect(dl.headers.get("content-disposition")).toMatch(
      /^attachment; filename="order-gate-b-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    const body = JSON.parse(await dl.text());
    expect(body.markets).toBe(3);
  });
});
