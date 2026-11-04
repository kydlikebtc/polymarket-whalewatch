import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb } from "../../../../../lib/db";
import { GET } from "./route";

// 市场卡 04 段的站内路由:真库(临时文件)、零上游,原样给 lib/oiHistory 的结果。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "market-oi-route-"));
const CID = `0x${"9f".repeat(32)}`;
const day = (d: string) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 1000);

beforeAll(() => {
  process.env.DASH_DB = join(dir, "test.sqlite");
  process.env.PUBLIC_READONLY = "false";
  const db = openDb(process.env.DASH_DB);
  try {
    const ins = db.prepare(
      "INSERT INTO market_oi (snap_day, condition_id, value, read_at, neg_risk) VALUES (?, ?, ?, ?, 1)",
    );
    ins.run("2026-11-03", CID, 2_000_000, day("2026-11-03") + 900);
    ins.run("2026-11-04", CID, 1_900_000, day("2026-11-04") + 900);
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
    new Request(`http://localhost/api/market/${conditionId}/oi`),
    { params: Promise.resolve({ conditionId }) },
  );
  return { res, body: (await res.json()) as Record<string, any> };
}

describe("GET /api/market/[conditionId]/oi", () => {
  it("坏 id 400", async () => {
    const { res, body } = await call("0x12");
    expect(res.status).toBe(400);
    expect(body.error).toBe("bad conditionId");
  });

  it("给出走势,可缓存 5 分钟;负风险盘不给读法", async () => {
    const { res, body } = await call(CID);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
    expect(body).toMatchObject({
      conditionId: CID,
      status: "ok",
      negRisk: true,
      latestSnapDay: "2026-11-04",
    });
    expect(body.days).toEqual([
      expect.objectContaining({
        day: "2026-11-03",
        change: -100_000,
        direction: "down",
        reading: null,
      }),
    ]);
  });
});
