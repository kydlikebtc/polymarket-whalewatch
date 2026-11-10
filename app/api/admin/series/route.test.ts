import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 行情快照的运行读数:真库(临时文件),零上游,没有 mock。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "series-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  process.env.ADMIN_TOKEN = saved.adminToken;
});

const { GET } = await import("./route");
const { openDb } = await import("../../../../lib/db");
const { runMarketSweep, sweepSlot } =
  await import("../../../../lib/marketSnapshot");

const ADMIN = { "x-admin-token": "test-admin-secret" };
const URL_ = "http://x/api/admin/series";

describe("/api/admin/series", () => {
  it("没有令牌 401;还没跑过给一份空的读数", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    expect(res.status).toBe(200);
    const { status } = await res.json();
    expect(status).toMatchObject({
      firstSweepAt: null,
      lastSweep: null,
      stale: false,
      dictionary: 0,
      global: null,
      gateA: { verdict: "none" },
    });
  });

  it("引擎存过一轮之后:最近一轮、总表里的市场数跟着本地记录走", async () => {
    const now = Math.floor(Date.now() / 1000);
    const db = openDb(process.env.DASH_DB as string);
    try {
      const row = (n: number) => ({
        conditionId: `0x${n.toString(16).padStart(64, "0")}`,
        slug: `m-${n}`,
        question: `M ${n}?`,
        outcomes: '["Yes", "No"]',
        outcomePrices: '["0.4", "0.6"]',
        volume24hr: 1000 * n,
        volumeNum: 5000 * n,
        events: [{ slug: `e-${n}`, title: `E ${n}` }],
      });
      const r = await runMarketSweep(db, {
        nowSec: () => now,
        pause: async () => {},
        maxPages: 1,
        fetcher: async () =>
          ({
            ok: true,
            status: 200,
            json: async () => ({
              markets: [row(1), row(2), row(3)],
              next_cursor: null,
            }),
          }) as unknown as Response,
      });
      expect(r.complete).toBe(true);
    } finally {
      db.close();
    }
    const { status } = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(status.firstSweepAt).toBe(sweepSlot(now));
    expect(status.lastSweep).toMatchObject({
      ts: sweepSlot(now),
      complete: true,
      listed: 3,
      stored: 3,
      pages: 1,
    });
    expect(status.latest).toEqual({
      markets: 3,
      shortWindow: 0,
      uncategorized: 3,
    });
    expect(status.dictionary).toBe(3);
    expect(status.stale).toBe(false);
  });
});
