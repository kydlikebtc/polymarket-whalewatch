import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 合单校准的拆单累计评估：真库（临时文件），零上游，fetch 被换成一碰就报错的桩。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "accum-eval-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
const upstream = vi.fn(() => {
  throw new Error("拆单累计评估不该调上游");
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
const URL_ = "http://x/api/admin/accum-eval";

describe("/api/admin/accum-eval", () => {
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
      unpriced: 0,
      settled: 0,
      markets: 0,
      unchecked: 0,
      firstTs: null,
      lastTs: null,
    });
    expect(report.versions).toEqual([1]);
    expect(report.groups).toHaveLength(5);
    expect(report.groups[4].hit.rate).toBeNull();
    expect(report.groups[4].excess.expected).toBeNull();
    expect(report.declarations).toHaveLength(10);
  });

  it("有提醒和结算结果：报告读到；?download=1 给附件；没碰上游", async () => {
    const at = Math.floor(Date.now() / 1000) - 3_600;
    const db = openDb(process.env.DASH_DB as string);
    try {
      const ins = db.prepare(
        `INSERT INTO accum_alerts (wallet, condition_id, outcome_index, outcome, tier_usd, exposure_usd,
           buy_usd, sell_usd, buy_count, max_buy_usd, avg_buy_price, price_at, first_ts, last_ts,
           window_sec, floor_usd, rule_version, created_at, resolved, resolution_price, won, checked_at)
         VALUES (?, ?, 0, 'Yes', 25000, 30000, 30000, 0, 4, 9000, 0.4, 0.45, ?, ?, 21600, 2000, 1, ?, 1, 1, 1, ?)`,
      );
      for (let i = 0; i < 3; i++) {
        ins.run(
          fakeWallet(i + 1).toLowerCase(),
          `0xc${i}`,
          at - 7_200,
          at,
          at,
          at,
        );
      }
    } finally {
      db.close();
    }
    const { report } = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(report.ledger).toMatchObject({ rows: 3, settled: 3, markets: 3 });
    const all = report.groups.find(
      (g: { tierUsd: number | null }) => g.tierUsd == null,
    );
    expect(all.hit.n).toBe(3);
    expect(all.hit.rate).toBeNull(); // 样本不足
    expect(all.excess.verdict).toBe("insufficient");
    const dl = await GET(new Request(`${URL_}?download=1`, { headers: ADMIN }));
    expect(dl.headers.get("content-disposition")).toMatch(
      /^attachment; filename="accum-eval-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect((await dl.json()).ledger.rows).toBe(3);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("建仓层并进来的行不进报告；有这种行时另给一份 build，没有时不带这个字段", async () => {
    const first = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(first.build).toBeUndefined();
    const at = Math.floor(Date.now() / 1000) - 600;
    const db = openDb(process.env.DASH_DB as string);
    try {
      db.prepare(
        `INSERT INTO accum_alerts (wallet, condition_id, outcome_index, outcome, tier_usd, exposure_usd,
           buy_usd, sell_usd, buy_count, max_buy_usd, avg_buy_price, price_at, first_ts, last_ts,
           window_sec, floor_usd, rule_version, created_at, source)
         VALUES (?, '0xb1', 0, 'Yes', 25000, 30000, 30000, 0, 3, 6000, 0.4, 0.45, ?, ?, 90000, 2000, 1, ?, 'build')`,
      ).run(fakeWallet(9).toLowerCase(), at - 90_000, at, at);
    } finally {
      db.close();
    }
    const j = await (await GET(new Request(URL_, { headers: ADMIN }))).json();
    expect(j.report.ledger.rows).toBe(3);
    expect(j.build.ledger.rows).toBe(1);
  });
});
