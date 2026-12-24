import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// /record 的「看到消息时跟单」(拆单聚合 S26,P24):真库(临时文件)+ 真读法,零上游。读法的口径在
// lib/orders/followLive.test.ts;这里只锁路由自己的事:空库和推送从没开过的库答 200、只给汇总不给
// 逐条明细、缓存头、60 秒的进程内缓存、公开部署下的限流。路由有进程内缓存,所以每个用例换一个库、
// 重新载入模块。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "record-follow-route-"));
const upstream = vi.fn(() => {
  throw new Error("看到消息时跟单不该调上游");
});
vi.stubGlobal("fetch", upstream);
afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  if (saved.publicReadonly === undefined) delete process.env.PUBLIC_READONLY;
  else process.env.PUBLIC_READONLY = saved.publicReadonly;
});

let GET: typeof import("./route").GET;
let openDb: typeof import("../../../../lib/db").openDb;
let n = 0;
beforeEach(async () => {
  process.env.DASH_DB = join(dir, `t${n++}.sqlite`);
  delete process.env.PUBLIC_READONLY;
  vi.resetModules();
  ({ GET } = await import("./route"));
  ({ openDb } = await import("../../../../lib/db"));
});

const call = async (headers: Record<string, string> = {}) => {
  const res = await GET(
    new Request("http://localhost/api/record/follow", { headers }),
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

const WALLET = "0xfa4e000000000000000000000000000000000042";

/** 一条全小单的买入链:根合单、一行首发读数(读到卖一价)、结算价 1。 */
function seedChain(k: number, at: number, side: "BUY" | "SELL" = "BUY"): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    const id = Number(
      db
        .prepare(
          `INSERT INTO orders (open_key, seq, role, wallet, asset, side, condition_id, first_ts, last_ts,
                               fills, usd, shares, vwap, small_only, state, fired_at, mode, rule_version)
           VALUES (?, 0, 'root', ?, ?, ?, ?, ?, ?, 2, 11000, 22000, 0.5, 1, 'closed', ?, 'live', 1)`,
        )
        .run(`k${k}`, WALLET, `tok${k}`, side, `0xc${k}`, at - 60, at - 30, at)
        .lastInsertRowid,
    );
    db.prepare("UPDATE orders SET root_id = ? WHERE id = ?").run(id, id);
    db.prepare(
      `INSERT INTO order_quotes (root_id, order_id, event_id, kind, status, at, last_fill_ts, vwap, best_ask, retention, stale)
       VALUES (?, ?, ?, 'post', 'ok', ?, ?, 0.5, 0.55, 0.818, 0)`,
    ).run(id, id, 100 + k, at, at - 30);
    db.prepare(
      "INSERT INTO order_outcomes (order_id, resolved, resolution_price, won, checked_at) VALUES (?, 1, 1, 1, ?)",
    ).run(id, at);
  } finally {
    db.close();
  }
}

describe("GET /api/record/follow", () => {
  it("新库(合单推送从没开过):0 条首发,答 200,不是错误;带可公开缓存 60 秒的头", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(body).toMatchObject({
      window: { firstAt: null, lastAt: null },
      ledger: { sent: 0, read: 0, pending: 0 },
      coverage: { read: 0, total: 0, rate: null },
      atAsk: { hit: { n: 0, rate: null } },
      rules: {
        gapSec: 120,
        maxSpanSec: 600,
        minSample: 30,
        quoteAfterSec: 60,
        staleRetention: 0.5,
      },
    });
    expect(upstream).not.toHaveBeenCalled();
  });

  it("只给汇总:没有逐条明细、口径说明和钱包;卖出链不算", async () => {
    const now = Math.floor(Date.now() / 1000);
    seedChain(1, now - 3_600);
    seedChain(2, now - 1_800);
    seedChain(3, now - 900, "SELL");
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body.ledger).toMatchObject({ sent: 2, read: 2, settled: 2 });
    expect(body.coverage).toEqual({ read: 2, total: 2, rate: 1 });
    expect(body.window).toEqual({ firstAt: now - 3_600, lastAt: now - 1_800 });
    expect(body).not.toHaveProperty("rows");
    expect(body).not.toHaveProperty("declarations");
    expect(JSON.stringify(body)).not.toContain(WALLET.slice(2));
  });

  it("60 秒内的第二次请求用缓存,不重新读库", async () => {
    const now = Math.floor(Date.now() / 1000);
    seedChain(1, now - 3_600);
    const first = await call();
    seedChain(2, now - 60);
    const second = await call();
    expect(first.body.ledger.sent).toBe(1);
    expect(second.body.ledger.sent).toBe(1);
  });

  it("公开部署:同一个来源一分钟超过 60 次就 429,别的来源照常", async () => {
    process.env.PUBLIC_READONLY = "1";
    const ip = { "x-forwarded-for": "203.0.113.9" };
    for (let i = 0; i < 60; i++) {
      expect((await call(ip)).res.status).toBe(200);
    }
    expect((await call(ip)).res.status).toBe(429);
    expect((await call({ "x-forwarded-for": "203.0.113.10" })).res.status).toBe(
      200,
    );
  });

  it("逐笔提醒那一半(R9):卖一价和鲸鱼价各算一遍,只给汇总,不带钱包", async () => {
    const now = Math.floor(Date.now() / 1000);
    const db = openDb(process.env.DASH_DB as string);
    try {
      for (let i = 0; i < 30; i++) {
        const id = Number(
          db
            .prepare(
              "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('smart', ?, ?, ?)",
            )
            .run(
              `r9-${i}`,
              JSON.stringify({ side: "BUY", wallet: WALLET }),
              now - 3600,
            ).lastInsertRowid,
        );
        db.prepare(
          `INSERT INTO follow_verdicts (subject, version, kind, alert_id, condition_id, asset, wallet, verdict, reasons, ask, vwap, created_at)
           VALUES (?, 1, 'smart', ?, ?, 'tok', ?, 'none', '[]', 0.5, 0.4, ?)`,
        ).run(`alert:${id}`, id, `0x9${i}`, WALLET, now - 3590);
        db.prepare(
          "INSERT INTO alert_outcomes (alert_id, resolved, resolution_price, won) VALUES (?, 1, ?, ?)",
        ).run(id, i % 2, i % 2);
      }
    } finally {
      db.close();
    }
    const { body } = await call();
    expect(body.alerts).toMatchObject({ days: 30, since: now - 3600 });
    expect(body.alerts.groups[0]).toMatchObject({
      kind: "smart",
      alerts: 30,
      read: 30,
      lagSec: 10,
      implied: 0.5,
      atAsk: { hit: { rate: 0.5 }, ret: { mean: 0 } },
    });
    expect(body.alerts.groups[0].cost).toBeCloseTo(-0.25);
    expect(JSON.stringify(body)).not.toContain(WALLET);
  });
});
