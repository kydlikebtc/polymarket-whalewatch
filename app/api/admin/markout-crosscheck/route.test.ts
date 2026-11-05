import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// markout 价格源核对报告:真库(临时文件),零上游,没有 mock。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "markout-crosscheck-admin-"));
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
const URL_ = "http://x/api/admin/markout-crosscheck";
const C1 = `0x${"1".padStart(64, "a")}`;

describe("/api/admin/markout-crosscheck", () => {
  it("没有令牌 401;空库给一份空报告", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    expect(res.status).toBe(200);
    const { report } = await res.json();
    expect(report).toMatchObject({
      run: null,
      population: { alerts: 0, alertMarks: 0, positions: 0 },
      buckets: { "10m": { agree: 0, differ: 0 } },
      follow: { delay: { n: 0, stored: null } },
    });
    expect(report.declarations.length).toBeGreaterThan(5);
  });

  it("库里有已发布的读数和核对行:按格数跟着库走;?download=1 给附件", async () => {
    const now = Math.floor(Date.now() / 1000);
    const T = now - 2 * 86_400;
    const db = openDb(process.env.DASH_DB as string);
    try {
      const id = Number(
        db
          .prepare(
            "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', 'k1', ?, ?)",
          )
          .run(
            JSON.stringify({
              asset: "tokA",
              conditionId: C1,
              price: 0.5,
              timestamp: T,
              side: "BUY",
              outcomeIndex: 0,
              title: "Fed cuts?",
            }),
            T + 30,
          ).lastInsertRowid,
      );
      db.prepare(
        "INSERT INTO alert_outcomes (alert_id, price_10m, price_1h, resolved, checked_at) VALUES (?, 0.55, 0.6, 0, ?)",
      ).run(id, T + 4_000);
      db.prepare(
        `INSERT INTO markout_crosscheck (kind, ref_id, mark, target_ts, v2_price, v2_ts, near_lo, near_hi, win_lo, win_hi, points, attempts, checked_at)
         VALUES ('alert', ?, '10m', ?, 0.552, ?, 0.55, 0.553, 0.54, 0.56, 61, 1, ?),
                ('alert', ?, '1h', ?, 0.45, ?, 0.45, 0.46, 0.44, 0.47, 61, 1, ?)`,
      ).run(id, T + 600, T + 600, now - 60, id, T + 3_600, T + 3_600, now - 60);
    } finally {
      db.close();
    }
    const { report } = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(report).toMatchObject({
      population: { alerts: 1, alertMarks: 2 },
      buckets: { "10m": { agree: 1 }, "1h": { differ: 1 } },
      hitRates: [
        { mark: "10m", compared: 1 },
        { mark: "1h", compared: 1, flips: 1 },
        { mark: "24h", compared: 0 },
      ],
    });
    expect(report.differ[0]).toMatchObject({
      title: "Fed cuts?",
      mark: "1h",
      stored: 0.6,
      v2: 0.45,
    });
    const dl = await GET(new Request(`${URL_}?download=1`, { headers: ADMIN }));
    expect(dl.headers.get("content-disposition")).toMatch(
      /^attachment; filename="markout-crosscheck-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect((await dl.json()).buckets["1h"].differ).toBe(1);
  });
});
