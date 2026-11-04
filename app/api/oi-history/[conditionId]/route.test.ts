import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { VIEW_NOTICE } from "../../../../lib/contractViews";
import { openDb } from "../../../../lib/db";
import { GET } from "./route";

// 对外的未平仓量走势。真库(临时文件)、零上游;鉴权 / tier / 范围 / 限流的一致性
// 在 lib/contractRoutes.test.ts,这里钉响应的形状和口径数字。本地部署(非公开)
// 不要 key。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "oi-history-route-"));
const CID = `0x${"ab".repeat(32)}`;
const day = (d: string) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 1000);

beforeAll(() => {
  process.env.DASH_DB = join(dir, "test.sqlite");
  process.env.PUBLIC_READONLY = "false";
  const db = openDb(process.env.DASH_DB);
  try {
    const ins = db.prepare(
      "INSERT INTO market_oi (snap_day, condition_id, value, read_at, neg_risk) VALUES (?, ?, ?, ?, 0)",
    );
    ins.run("2026-11-03", CID, 100_000, day("2026-11-03") + 900);
    ins.run("2026-11-04", CID, 130_000, day("2026-11-04") + 900);
  } finally {
    db.close();
  }
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
});

async function call(conditionId: string) {
  const res = await GET(
    new Request(`http://localhost/api/oi-history/${conditionId}`),
    { params: Promise.resolve({ conditionId }) },
  );
  return { res, body: (await res.json()) as Record<string, any> };
}

describe("GET /api/oi-history/[conditionId]", () => {
  it("坏 id 400", async () => {
    const { res, body } = await call("0xnope");
    expect(res.status).toBe(400);
    expect(body.error).toBe("invalid conditionId");
  });

  it("读数、逐日增减、三档汇总和口径数字;id 大小写不敏感", async () => {
    const { res, body } = await call(CID.toUpperCase().replace("0X", "0x"));
    expect(res.status).toBe(200);
    expect(typeof body.updatedAt).toBe("number");
    expect(body).toMatchObject({
      conditionId: CID,
      status: "ok",
      negRisk: false,
      latestSnapDay: "2026-11-04",
      firstSnapDay: "2026-11-03",
      lastSnapDay: "2026-11-04",
      notice: VIEW_NOTICE,
      rules: {
        keepDays: 35,
        maxDays: 30,
        ranges: [7, 14, 30],
        setDays: 3,
        maxMarkets: 4000,
        flatPct: 0.01,
        flatUsd: 10_000,
        minVolumeUsd: 10_000,
        windowMinHours: 21,
        windowMaxHours: 27,
      },
    });
    expect(body.points).toHaveLength(2);
    expect(body.days).toEqual([
      expect.objectContaining({
        day: "2026-11-03",
        change: 30_000,
        direction: "up",
        // 那天还没聚合:成交不知道,读法不给
        volumeUsd: null,
        reading: null,
      }),
    ]);
    expect(body.ranges.map((r: { range: number }) => r.range)).toEqual([
      7, 14, 30,
    ]);
    expect(body.ranges[0]).toMatchObject({
      toDay: "2026-11-03",
      change: 30_000,
      streak: 1,
      streakDir: "up",
    });
  });

  it("没有读数的市场:status none,照样 200", async () => {
    const { res, body } = await call(`0x${"cd".repeat(32)}`);
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      status: "none",
      points: [],
      days: [],
      ranges: [],
    });
  });
});
