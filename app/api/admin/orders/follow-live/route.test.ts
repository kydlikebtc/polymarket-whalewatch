import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 合单校准的看到消息时跟单(拆单聚合 S26,P24):真库(临时文件),零上游,fetch 被换成一碰就报错的桩。
// 读法的口径在 lib/orders/followLive.test.ts;这里只锁令牌、响应形状(带逐条明细)和下载附件。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "order-follow-live-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
const upstream = vi.fn(() => {
  throw new Error("看到消息时跟单不该调上游");
});
vi.stubGlobal("fetch", upstream);
afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  process.env.ADMIN_TOKEN = saved.adminToken;
});

const { GET } = await import("./route");
const { openDb } = await import("../../../../../lib/db");

const ADMIN = { "x-admin-token": "test-admin-secret" };
const URL_ = "http://x/api/admin/orders/follow-live";

describe("/api/admin/orders/follow-live", () => {
  it("没有令牌 401,令牌不对 401;空库给一份空报告", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    expect(
      (await GET(new Request(URL_, { headers: { "x-admin-token": "wrong" } })))
        .status,
    ).toBe(401);
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    expect(res.status).toBe(200);
    const { report } = await res.json();
    expect(report).toMatchObject({
      ledger: { sent: 0 },
      coverage: { rate: null },
      rows: [],
      rules: { minSample: 30 },
    });
    expect(report.declarations.length).toBeGreaterThan(5);
    expect(report.elapsedMs).not.toBeNull();
    expect(upstream).not.toHaveBeenCalled();
  });

  it("有首发:完整报告带逐条明细;?download=1 给附件", async () => {
    const now = Math.floor(Date.now() / 1000);
    const db = openDb(process.env.DASH_DB as string);
    try {
      for (let k = 0; k < 2; k++) {
        const id = Number(
          db
            .prepare(
              `INSERT INTO orders (open_key, seq, role, wallet, asset, side, condition_id, first_ts, last_ts,
                                   fills, usd, shares, vwap, small_only, state, fired_at, mode, rule_version)
               VALUES (?, 0, 'root', ?, ?, 'BUY', ?, ?, ?, 2, 11000, 22000, 0.5, 1, 'closed', ?, 'live', 1)`,
            )
            .run(
              `k${k}`,
              "0xfa4e0000000000000000000000000000000000" + String(k + 10),
              `tok${k}`,
              `0xc${k}`,
              now - 600,
              now - 570,
              now - 560,
            ).lastInsertRowid,
        );
        db.prepare("UPDATE orders SET root_id = ? WHERE id = ?").run(id, id);
        db.prepare(
          `INSERT INTO order_quotes (root_id, order_id, event_id, kind, status, at, last_fill_ts, vwap, best_ask, retention, stale)
           VALUES (?, ?, ?, 'post', ?, ?, ?, 0.5, ?, ?, 0)`,
        ).run(
          id,
          id,
          100 + k,
          k === 0 ? "ok" : "timeout",
          now - 550,
          now - 570,
          k === 0 ? 0.55 : null,
          k === 0 ? 0.818 : null,
        );
      }
    } finally {
      db.close();
    }
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    const { report } = await res.json();
    expect(report.ledger).toMatchObject({ sent: 2, read: 1 });
    expect(report.ledger.missed.timeout).toBe(1);
    expect(report.coverage).toEqual({ read: 1, total: 2, rate: 0.5 });
    expect(report.rows).toHaveLength(2);
    expect(report.rows[0]).toMatchObject({
      status: "ok",
      bestAsk: 0.55,
      read: true,
      counted: true,
      group: "70to90",
      resolution: null,
    });
    expect(report.rows[1]).toMatchObject({ read: false, miss: "timeout" });
    const dl = await GET(new Request(`${URL_}?download=1`, { headers: ADMIN }));
    expect(dl.status).toBe(200);
    expect(dl.headers.get("content-disposition")).toMatch(
      /^attachment; filename="order-follow-live-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    const body = JSON.parse(await dl.text());
    expect(body.rows).toHaveLength(2);
  });
});
