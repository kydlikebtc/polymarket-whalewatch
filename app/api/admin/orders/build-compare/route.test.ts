import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 合单校准的「建仓层和拆单累计」卡片(拆单聚合 S27,P25):真库(临时文件),零上游,fetch 被换成
// 一碰就报错的桩。读法的口径在 lib/orders/builds.test.ts;这里只锁令牌、响应形状和下载附件。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "order-build-compare-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
const upstream = vi.fn(() => {
  throw new Error("建仓对照不该调上游");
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
const URL_ = "http://x/api/admin/orders/build-compare";

describe("/api/admin/orders/build-compare", () => {
  it("没有令牌 401;空库给一份全 0 的报告,带拆单累计评估的结论", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    expect(res.status).toBe(200);
    const { report } = await res.json();
    expect(report).toMatchObject({
      accumAlerts: 0,
      mixed: 0,
      smallOnly: 0,
      unmatched: 0,
      builds: 0,
      buildOnly: 0,
      rules: { days: 30, bigFillUsd: 10_000, compareTierUsd: 25_000 },
    });
    expect(report.accumConclusion).toMatch(/^还下不了结论/);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("有一条对不上的拆单累计提醒;?download=1 给附件", async () => {
    const now = Math.floor(Date.now() / 1000);
    const db = openDb(process.env.DASH_DB as string);
    try {
      db.prepare(
        `INSERT INTO accum_alerts (wallet, condition_id, outcome_index, outcome, asset, tier_usd,
           exposure_usd, buy_usd, sell_usd, buy_count, max_buy_usd, avg_buy_price, first_ts, last_ts,
           window_sec, floor_usd, rule_version, created_at)
         VALUES ('0xa', '0xc1', 0, 'Yes', 'tok', 25000, 26000, 26000, 0, 4, 9000, 0.5, ?, ?, 21600, 2000, 1, ?)`,
      ).run(now - 7_200, now - 3_600, now - 3_600);
    } finally {
      db.close();
    }
    const { report } = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(report).toMatchObject({ accumAlerts: 1, unmatched: 1 });
    const dl = await GET(new Request(`${URL_}?download=1`, { headers: ADMIN }));
    expect(dl.headers.get("content-disposition")).toMatch(
      /^attachment; filename="order-build-compare-\d{4}-\d{2}-\d{2}\.json"$/,
    );
  });
});
