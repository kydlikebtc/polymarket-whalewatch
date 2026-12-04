import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// /manage「合单校准」发现通道对照卡片的接口(拆单聚合 S25,P23):管理令牌后才答,报告和下载的
// 附件是同一份;只读,读完库里一个字都不变。真库(临时文件),零上游。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "admin-discovery-compare-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  const restore = (k: string, v: string | undefined) => {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  };
  restore("DASH_DB", saved.dashDb);
  restore("PUBLIC_READONLY", saved.publicReadonly);
  restore("ADMIN_TOKEN", saved.adminToken);
});

const { GET } = await import("./route");
const { openDb } = await import("../../../../lib/db");
const { recordOrderCompare } = await import("../../../../lib/discovery");
const { resetRateLimiter } = await import("../../../../lib/apiGuard");

const URL_ = "http://x/api/admin/discovery-compare";
const ADMIN = { "x-admin-token": "test-admin-secret" };

const now = Math.floor(Date.now() / 1000);
{
  const db = openDb(process.env.DASH_DB!);
  recordOrderCompare(
    db,
    [
      {
        address: "0x00000000000000000000000000000000000000a1",
        channel: "splitter",
        conditionId: "0xc1",
        byFill: true,
        byOrder: false,
        fills: 5,
        orders: 1,
        avgFillUsd: 6_000,
        avgOrderUsd: 30_000,
        ts: now - 3_600,
        title: "Seeded market",
        slug: "seeded-market",
        outcome: "Yes",
      },
      {
        address: "0x00000000000000000000000000000000000000a2",
        channel: "insider",
        conditionId: "0xc2",
        byFill: false,
        byOrder: true,
        fills: 3,
        orders: 1,
        avgFillUsd: 2_000,
        avgOrderUsd: 6_000,
        ts: now - 7_200,
        title: null,
        slug: null,
        outcome: null,
      },
    ],
    now,
  );
  db.close();
}

const rowCount = (): number => {
  const db = openDb(process.env.DASH_DB!);
  try {
    return (
      db.prepare("SELECT COUNT(*) AS n FROM discovery_order_compare").get() as {
        n: number;
      }
    ).n;
  } finally {
    db.close();
  }
};

beforeEach(() => resetRateLimiter());

describe("/api/admin/discovery-compare", () => {
  it("没有管理令牌不答", async () => {
    const res = await GET(new Request(URL_));
    expect(res.status).toBe(401);
  });

  it("报告:两条通道三个数,「只有按单笔才过」列出拆单那一行", async () => {
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    expect(res.status).toBe(200);
    const { report } = (await res.json()) as {
      report: {
        channels: { channel: string; byFill: number; byOrder: number }[];
        fillOnly: { address: string; fills: number; orders: number }[];
      };
    };
    expect(report.channels).toEqual([
      { channel: "splitter", byFill: 1, byOrder: 0, both: 0 },
      { channel: "insider", byFill: 0, byOrder: 1, both: 0 },
    ]);
    expect(
      report.fillOnly.map((r) => [r.address.slice(-2), r.fills, r.orders]),
    ).toEqual([["a1", 5, 1]]);
  });

  it("?download=1 是同一份报告的附件,读完库里不多不少", async () => {
    const before = rowCount();
    const res = await GET(
      new Request(`${URL_}?download=1`, { headers: ADMIN }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(
      /^attachment; filename="discovery-compare-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    const body = JSON.parse(await res.text()) as { channels: unknown[] };
    expect(body.channels).toHaveLength(2);
    expect(rowCount()).toBe(before);
  });
});
