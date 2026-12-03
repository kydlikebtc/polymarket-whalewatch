import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 合单校准的全小单战绩：真库（临时文件），零上游，fetch 被换成一碰就报错的桩。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "small-only-record-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
const upstream = vi.fn(() => {
  throw new Error("全小单战绩不该调上游");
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
const { closeOrder, persistOrder } =
  await import("../../../../lib/orders/store");

const ADMIN = { "x-admin-token": "test-admin-secret" };
const URL_ = "http://x/api/admin/small-only-record";

describe("/api/admin/small-only-record", () => {
  it("没有令牌 401，令牌不对 401；空库给一份空报告，读数是 null 不是 0", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    expect(
      (await GET(new Request(URL_, { headers: { "x-admin-token": "wrong" } })))
        .status,
    ).toBe(401);
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    expect(res.status).toBe(200);
    const { report } = await res.json();
    expect(report.groups.map((g: { orders: number }) => g.orders)).toEqual([
      0, 0,
    ]);
    expect(report.groups[0].hit.rate).toBeNull();
    expect(report.groups[0].excess.expected).toBeNull();
    expect(report.firstTs).toBeNull();
  });

  it("有收单的全小单合单和结算结果：报告读到；?download=1 给附件；没碰上游", async () => {
    const at = Math.floor(Date.now() / 1000) - 3_600;
    const db = openDb(process.env.DASH_DB as string);
    try {
      for (let i = 0; i < 3; i++) {
        const fills = [0, 20].map((d, j) => ({
          key: `0xtx${i}${j}:tok${i}:0xw${i}:BUY`,
          wallet: `0xw${i}`,
          asset: `tok${i}`,
          side: "BUY" as const,
          conditionId: `0xc${i}`,
          outcome: "Yes",
          outcomeIndex: 0,
          title: "Demo",
          slug: "demo",
          eventSlug: "demo",
          ts: at + d,
          size: 10_000,
          price: 0.5,
          usd: 5_000,
          tx: `0xtx${i}${j}`,
          caughtAt: at + d + 5,
          anchored: false,
        }));
        const r = persistOrder(db, {
          fills,
          nowSec: at + 30,
          gapSec: 120,
          maxSpanSec: 600,
          trackHours: 24,
          smallOnly: true,
          smart: false,
          mode: "shadow",
          paramsHash: "h",
          ruleVersion: 1,
        })!;
        closeOrder(db, r.order.id, () => "gap", at + 200);
        db.prepare(
          "UPDATE order_outcomes SET resolved = 1, resolution_price = 1, won = 1, checked_at = ? WHERE order_id = ?",
        ).run(at + 600, r.order.id);
      }
    } finally {
      db.close();
    }
    const { report } = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(report.groups[0]).toMatchObject({
      orders: 3,
      settled: 3,
      markets: 3,
    });
    expect(report.groups[0].hit.n).toBe(3);
    expect(report.groups[0].hit.rate).toBeNull(); // 样本不足
    expect(report.groups[0].excess.verdict).toBe("insufficient");
    const dl = await GET(new Request(`${URL_}?download=1`, { headers: ADMIN }));
    expect(dl.headers.get("content-disposition")).toMatch(
      /^attachment; filename="small-only-record-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect((await dl.json()).groups[0].orders).toBe(3);
    expect(upstream).not.toHaveBeenCalled();
  });
});
