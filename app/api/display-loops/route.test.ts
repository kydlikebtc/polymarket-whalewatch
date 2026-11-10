import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 展示型循环路由:真库(临时文件)、零上游 —— 这里没有任何 mock。判定细节在
// lib/displayLoops.test.ts,这里只看路由的形状:永远 200(不是存活探针)、过期的
// 点名在 staleLoops、给运维看的原始报错不出。
const saved = { dashDb: process.env.DASH_DB };
const dir = mkdtempSync(join(tmpdir(), "display-loops-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
});

const { GET } = await import("./route");
const { openDb } = await import("../../../lib/db");
const { markEngineStart } = await import("../../../lib/heartbeat");

const NOW = Math.floor(Date.now() / 1000);

describe("GET /api/display-loops", () => {
  it("新库:五条都没有记录,200,没有过期的", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.engineStartedAt).toBeNull();
    expect(body.loops.map((l: { loop: string }) => l.loop)).toEqual([
      "smart_positions",
      "combos",
      "oi_snapshot",
      "settlement_watch",
      "market_snapshot",
    ]);
    expect(body.staleLoops).toEqual([]);
  });

  it("组合单成交流 20 分钟没读到:照样 200,staleLoops 点名,报错原文不出", async () => {
    const db = openDb(process.env.DASH_DB as string);
    try {
      markEngineStart(db, NOW - 3600);
      db.prepare(
        "INSERT OR REPLACE INTO config (key, value) VALUES ('combo_poll', ?)",
      ).run(
        JSON.stringify({
          startedAt: NOW - 30,
          finishedAt: NOW - 28,
          ok: false,
          error: "trades 503 secret-detail",
          pages: 0,
          inserted: 0,
          gap: false,
          newestTs: NOW - 1300,
          lastOkAt: NOW - 1200,
          detailsOk: 0,
          detailsFailed: 0,
          refreshed: 0,
          purgedAt: null,
        }),
      );
    } finally {
      db.close();
    }
    const res = await GET();
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("secret-detail");
    const body = JSON.parse(text) as Record<string, any>;
    expect(body.engineStartedAt).toBe(NOW - 3600);
    expect(body.staleLoops).toContain("combos");
    expect(
      body.loops.find((l: { loop: string }) => l.loop === "combos"),
    ).toMatchObject({
      lastOkAt: NOW - 1200,
      stale: true,
      run: { unit: "lookups", wholeFailed: true },
    });
  });
});
