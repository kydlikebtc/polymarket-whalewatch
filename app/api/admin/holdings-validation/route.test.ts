import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 持仓信号验证报告:真库(临时文件),零上游,没有 mock。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "holdings-validation-admin-"));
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
const { extractEvents } = await import("../../../../lib/holdingsValidation");

const ADMIN = { "x-admin-token": "test-admin-secret" };
const URL_ = "http://x/api/admin/holdings-validation";
const at = (iso: string) => Date.parse(iso) / 1000;

describe("/api/admin/holdings-validation", () => {
  it("没有令牌 401;空库给一份空报告", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    expect(res.status).toBe(200);
    const { report } = await res.json();
    expect(report).toMatchObject({
      startDay: null,
      counts: { sides: 0, events: 0 },
      primary: { key: "settle", n: 0, verdict: "insufficient" },
      archive: { firstDay: null, days: 0 },
    });
  });

  it("库里有事件:计数、存档覆盖跟着库走;?download=1 给附件", async () => {
    const db = openDb(process.env.DASH_DB as string);
    try {
      const ins = db.prepare(
        `INSERT INTO smart_positions_daily (day, condition_id, outcome_index, outcome, title, wallets, value_usd, cost_usd, size, cur_price, first_entry_min, first_entry_max, hedged, snapshot_ts)
         VALUES (?, ?, 0, 'Yes', 'Fed cuts?', 2, 20000, 15000, 40000, 0.5, NULL, NULL, 0, ?)`,
      );
      ins.run(
        "2026-11-03",
        `0x${"1".padStart(64, "0")}`,
        at("2026-11-03T23:00:00Z"),
      );
      ins.run(
        "2026-11-04",
        `0x${"2".padStart(64, "0")}`,
        at("2026-11-04T23:00:00Z"),
      );
      extractEvents(db, at("2026-11-05T01:00:00Z"));
    } finally {
      db.close();
    }
    const { report } = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(report).toMatchObject({
      startDay: "2026-11-03",
      counts: { sides: 2, censored: 1, events: 1, entryPending: 1 },
      archive: { firstDay: "2026-11-03", lastDay: "2026-11-04", days: 2 },
    });
    const dl = await GET(new Request(`${URL_}?download=1`, { headers: ADMIN }));
    expect(dl.headers.get("content-disposition")).toMatch(
      /^attachment; filename="holdings-validation-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect((await dl.json()).counts.events).toBe(1);
  });
});
