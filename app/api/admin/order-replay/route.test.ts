import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 合单校准的账本回放：真库（临时文件），零上游，fetch 被换成一碰就报错的桩。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "order-replay-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
const upstream = vi.fn(() => {
  throw new Error("回放不该调上游");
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
const { recordAlert } = await import("../../../../lib/seen");
const { dedupKey } = await import("../../../../lib/trades");
const { DEC03_ALERTABLE } =
  await import("../../../../lib/orders/fixtures/dec03");

const ADMIN = { "x-admin-token": "test-admin-secret" };
const URL_ = "http://x/api/admin/order-replay";

describe("/api/admin/order-replay", () => {
  it("没有令牌 401，令牌不对 401；空账本给一份空报告，读数是 null 不是 0", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    expect(
      (await GET(new Request(URL_, { headers: { "x-admin-token": "wrong" } })))
        .status,
    ).toBe(401);
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    expect(res.status).toBe(200);
    const { report } = await res.json();
    expect(report.ledger).toMatchObject({ fills: 0, skipped: 0 });
    expect(report.legacy.coverage).toBeNull();
    expect(report.gaps.map((g: { gapSec: number }) => g.gapSec)).toEqual([
      30, 60, 120, 300,
    ]);
    expect(report.gaps[2].orderRules.coverage).toBeNull();
    expect(report.declarations.length).toBeGreaterThanOrEqual(7);
  });

  it("账本里有 12 月 3 日的样本：按合单 25 张、23 首发 5 加码；?download=1 给附件；没碰上游", async () => {
    // 成交时间整体挪到一小时前收尾：账本只读近 30 天，样本原本的时间是 2026-12-03 凌晨（UTC）。
    const lastTs = Math.max(...DEC03_ALERTABLE.map((t) => t.timestamp));
    const shift = Math.floor(Date.now() / 1000) - 3_600 - lastTs;
    const db = openDb(process.env.DASH_DB as string);
    try {
      for (const t of DEC03_ALERTABLE) {
        const moved = { ...t, timestamp: t.timestamp + shift };
        recordAlert(
          db,
          "large",
          dedupKey(moved),
          JSON.stringify(moved),
          moved.timestamp,
        );
      }
    } finally {
      db.close();
    }
    const { report } = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(report.ledger.fills).toBe(35);
    expect(report.legacy.pushes).toBe(23);
    expect(report.gaps[2]).toMatchObject({
      gapSec: 120,
      orders: 25,
      orderRules: { opens: 23, adds: 5 },
    });
    expect(report.gaps[2].orderRules.coverage).toBeCloseTo(0.958, 3);
    expect(typeof report.elapsedMs).toBe("number");
    const dl = await GET(new Request(`${URL_}?download=1`, { headers: ADMIN }));
    expect(dl.headers.get("content-disposition")).toMatch(
      /^attachment; filename="order-replay-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect((await dl.json()).ledger.fills).toBe(35);
    expect(upstream).not.toHaveBeenCalled();
  });
});
