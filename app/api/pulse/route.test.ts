import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { contractErrors } from "../../../scripts/openapi/contractCheck";

// 市场脉搏路由:真库(临时文件)+ 真汇总,零上游。这里只锁 2026-11-03 加的
// additive 键 oi —— 有快照时带上,坏了降级 null,不拖垮其余几个榜。
// 路由有 5 分钟的进程内缓存,所以每个用例换一个库、重新载入模块。
const saved = { dashDb: process.env.DASH_DB };
const dir = mkdtempSync(join(tmpdir(), "pulse-route-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
});

let GET: typeof import("./route").GET;
let openDb: typeof import("../../../lib/db").openDb;
let utcDay: typeof import("../../../lib/oiSnapshot").utcDay;
let shiftDay: typeof import("../../../lib/oiSnapshot").shiftDay;
let n = 0;
beforeEach(async () => {
  process.env.DASH_DB = join(dir, `t${n++}.sqlite`);
  vi.resetModules();
  ({ GET } = await import("./route"));
  ({ openDb } = await import("../../../lib/db"));
  ({ utcDay, shiftDay } = await import("../../../lib/oiSnapshot"));
});

const call = async () => {
  const res = await GET(new Request("http://localhost/api/pulse"));
  const body = await res.json();
  expect(contractErrors("/api/pulse", res.status, body)).toEqual([]);
  return { res, body: body as Record<string, any> };
};

function withDb(fn: (db: ReturnType<typeof openDb>) => void) {
  const db = openDb(process.env.DASH_DB as string);
  try {
    fn(db);
  } finally {
    db.close();
  }
}

const CID = `0x${"1".repeat(64)}`;

describe("GET /api/pulse · oi", () => {
  it("no snapshot yet: oi says so, the rest of the payload is unchanged", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body.oi).toMatchObject({ status: "none", rising: [], busiest: [] });
    expect(body).toHaveProperty("conviction");
  });

  it("two consecutive snapshots: the day's change is on the board", async () => {
    const now = Math.floor(Date.now() / 1000);
    // 最近一张是「此刻应该已经有」的那天,所以不算旧
    const end = utcDay(now - 4 * 3600);
    const start = shiftDay(end, -1);
    const startAt = Date.parse(`${start}T00:15:00Z`) / 1000;
    withDb((db) => {
      const ins = db.prepare(
        "INSERT INTO market_oi (snap_day, condition_id, value, read_at, neg_risk) VALUES (?, ?, ?, ?, 0)",
      );
      ins.run(start, CID, 100_000, startAt);
      ins.run(end, CID, 160_000, startAt + 86_400);
      db.prepare(
        `INSERT INTO market_daily (day, condition_id, title, trades, volume_usd, wallet_count)
         VALUES (?, ?, 'Will it rain?', 3, 80000, 3)`,
      ).run(start, CID);
    });
    const { body } = await call();
    expect(body.oi).toMatchObject({
      status: "ok",
      day: start,
      stale: false,
      covered: 1,
    });
    expect(body.oi.rising).toEqual([
      expect.objectContaining({
        conditionId: CID,
        title: "Will it rain?",
        change: 60_000,
        ratio: 0.75,
        reading: "new_money",
      }),
    ]);
  });

  it("a broken oi board degrades to null without taking the page down", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    withDb((db) => {
      // 坏行:日子不是日期,算前一天时抛错
      db.prepare(
        "INSERT INTO market_oi (snap_day, condition_id, value, read_at) VALUES ('garbage', ?, 1, 0)",
      ).run(CID);
    });
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body.oi).toBeNull();
    expect(body).toHaveProperty("conviction");
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
