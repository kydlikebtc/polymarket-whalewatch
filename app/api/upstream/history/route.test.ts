import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 上游延迟曲线路由:真库(临时文件)、零上游 —— 读的是引擎记下的行,这里不 stub
// fetch,有人去问上游这条用例就会挂在网络上。汇总与时段的细节在
// lib/upstreamLag.test.ts。
const saved = { dashDb: process.env.DASH_DB };
const dir = mkdtempSync(join(tmpdir(), "upstream-history-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
});

const { GET } = await import("./route");
const { openDb } = await import("../../../../lib/db");

const NOW = Math.floor(Date.now() / 1000);
const MINUTE = NOW - (NOW % 60);

describe("GET /api/upstream/history", () => {
  it("没有记录:200,空序列,缓存 60 秒", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=60");
    const body = (await res.json()) as Record<string, any>;
    expect(body).toMatchObject({
      bucketSec: 60,
      firstAt: null,
      points: [],
      spans: [],
      summary: { expected: 0, recorded: 0 },
      thresholds: { slowLagSec: 120, staleSnapshotSec: 600 },
    });
  });

  it("引擎记下的行原样读出来,慢的那几分钟成一段", async () => {
    const db = openDb(process.env.DASH_DB as string);
    try {
      const ins = db.prepare(
        "INSERT INTO upstream_lag (minute, checked_at, verdict, lag_sec, worst) VALUES (?, ?, ?, ?, ?)",
      );
      ins.run(MINUTE - 180, MINUTE - 175, "ok", 1, "pnl");
      ins.run(MINUTE - 120, MINUTE - 115, "slow", 240, "activity_feed");
      ins.run(MINUTE - 60, MINUTE - 55, "ok", 2, "pnl");
    } finally {
      db.close();
    }
    const body = (await (await GET()).json()) as Record<string, any>;
    expect(body.points).toEqual([
      { at: MINUTE - 180, verdict: "ok", lagSec: 1, worst: "pnl" },
      {
        at: MINUTE - 120,
        verdict: "slow",
        lagSec: 240,
        worst: "activity_feed",
      },
      { at: MINUTE - 60, verdict: "ok", lagSec: 2, worst: "pnl" },
    ]);
    expect(body.summary).toMatchObject({
      recorded: 3,
      slow: 1,
      maxLagSec: 240,
    });
    // 跨过分钟边界时右端会多一段「没记录」,所以按种类找,不按位置。
    expect(
      body.spans.find((s: { kind: string }) => s.kind === "slow"),
    ).toMatchObject({ from: MINUTE - 120, minutes: 1, maxLagSec: 240 });
  });
});
