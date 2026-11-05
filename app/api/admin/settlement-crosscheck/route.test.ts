import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 结算口径核对报告:真库(临时文件),零上游,没有 mock。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "settlement-crosscheck-admin-"));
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

const ADMIN = { "x-admin-token": "test-admin-secret" };
const URL_ = "http://x/api/admin/settlement-crosscheck";
const C1 = `0x${"1".padStart(64, "a")}`;

describe("/api/admin/settlement-crosscheck", () => {
  it("没有令牌 401;空库给一份空报告", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    expect(res.status).toBe(200);
    const { report } = await res.json();
    expect(report).toMatchObject({
      run: null,
      population: { settledMarkets: 0, openMarkets: 0 },
      buckets: { agree: 0, mismatch: 0, unchecked: 0 },
      lag: { n: 0, medianSec: null },
    });
    expect(report.declarations.length).toBeGreaterThan(3);
  });

  it("库里有已结算的告警和核对行:按格数跟着库走;?download=1 给附件", async () => {
    const db = openDb(process.env.DASH_DB as string);
    try {
      const id = Number(
        db
          .prepare(
            "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('whale', 'k1', ?, 1)",
          )
          .run(
            JSON.stringify({
              conditionId: C1,
              outcomeIndex: 1,
              title: "Fed cuts?",
            }),
          ).lastInsertRowid,
      );
      db.prepare(
        "INSERT INTO alert_outcomes (alert_id, resolved, resolution_price, checked_at) VALUES (?, 1, 0, 2)",
      ).run(id);
      db.prepare(
        `INSERT INTO settlement_crosscheck (condition_id, res_phase, res_status, res_verdict, res_resolved_at, res_contested, tok_state, tok_verdict, tok_price0, tok_price1, attempts, checked_at, error)
         VALUES (?, 'resolved', 'resolved', '0', 100, 0, 'resolved', '1', 0, 1, 1, 200, NULL)`,
      ).run(C1);
    } finally {
      db.close();
    }
    const { report } = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(report).toMatchObject({
      population: { settledMarkets: 1, settledAlerts: 1 },
      buckets: { mismatch: 1 },
      bySource: { resolutions: { agree: 1 }, tokens: { differ: 1 } },
    });
    expect(report.mismatches[0]).toMatchObject({
      conditionId: C1,
      title: "Fed cuts?",
      local: "0",
    });
    const dl = await GET(new Request(`${URL_}?download=1`, { headers: ADMIN }));
    expect(dl.headers.get("content-disposition")).toMatch(
      /^attachment; filename="settlement-crosscheck-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect((await dl.json()).buckets.mismatch).toBe(1);
  });
});
