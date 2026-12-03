import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 合单校准的成交间隔：真库（临时文件），零上游，fetch 被换成一碰就报错的桩。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "order-gaps-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
const upstream = vi.fn(() => {
  throw new Error("成交间隔的读数不该调上游");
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
const { DEFAULT_CONDITIONS } = await import("../../../../lib/alertConditions");
const { runGapStats } = await import("../../../../lib/orders/gapStats");
const { fakeTxHash, fakeWallet } =
  await import("../../../../lib/orders/fixtures/dec03");

const ADMIN = { "x-admin-token": "test-admin-secret" };
const URL_ = "http://x/api/admin/order-gaps";

describe("/api/admin/order-gaps", () => {
  it("没有令牌 401，令牌不对 401；空表给一份空报告，读数是 null 不是 0", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    expect(
      (await GET(new Request(URL_, { headers: { "x-admin-token": "wrong" } })))
        .status,
    ).toBe(401);
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    expect(res.status).toBe(200);
    const { report } = await res.json();
    expect(report.window).toEqual({ kind: "empty", days: [] });
    expect(report.gateA.reason).toBe("empty");
    expect(report.coverage.missingShare).toBeNull();
    expect(report.candidates.map((c: { gapSec: number }) => c.gapSec)).toEqual([
      60, 90, 120, 180,
    ]);
    expect(report.candidates[0].within.shareN).toBeNull();
    expect(report.declarations).toHaveLength(10);
  });

  it("引擎攒过两轮：报告读到计数；?download=1 给附件；没碰上游", async () => {
    const at = Math.floor(Date.now() / 1000);
    const wallet = fakeWallet(1);
    const trades = [0, 40, 100, 1_000].map((back, i) => ({
      proxyWallet: wallet,
      side: "BUY" as const,
      asset: "tokA",
      conditionId: "0xc1",
      size: 8_000,
      price: 0.5,
      timestamp: at - 1_800 - back,
      title: "t",
      slug: "",
      eventSlug: "",
      outcome: "Yes",
      outcomeIndex: 0,
      transactionHash: fakeTxHash(i + 1),
    }));
    const db = openDb(process.env.DASH_DB as string);
    try {
      const conditions = {
        side: DEFAULT_CONDITIONS.side,
        minPrice: DEFAULT_CONDITIONS.minPrice,
        maxPrice: DEFAULT_CONDITIONS.maxPrice,
        minUsd: DEFAULT_CONDITIONS.minUsd,
      };
      for (const windowAtSec of [at - 300, at]) {
        runGapStats({
          db,
          trades,
          windowAtSec,
          effectiveSinceSec: windowAtSec - 6 * 3_600,
          truncated: false,
          sideFailed: false,
          conditions,
        });
      }
    } finally {
      db.close();
    }
    const { report } = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(report.window.kind).toBe("partial");
    expect(report.gaps.total.n).toBe(4);
    expect(report.coverage.rounds).toBe(2);
    expect(report.gateA.reason).toBe("under-7-days");
    const dl = await GET(new Request(`${URL_}?download=1`, { headers: ADMIN }));
    expect(dl.headers.get("content-disposition")).toMatch(
      /^attachment; filename="order-gaps-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect((await dl.json()).gaps.total.n).toBe(4);
    expect(upstream).not.toHaveBeenCalled();
  });
});
