import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// /record 的「大额提醒战绩 · 三层并排」(拆单聚合 S23,P21):真库(临时文件)+ 真读法,零上游。
// 读法的口径在 lib/orders/recordLayers.test.ts;这里只锁路由自己的事:响应形状、缓存头、60 秒的
// 进程内缓存、公开部署下的限流。路由有进程内缓存,所以每个用例换一个库、重新载入模块。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "record-alerts-route-"));
const upstream = vi.fn(() => {
  throw new Error("三层战绩不该调上游");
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
    new Request("http://localhost/api/record/alerts", { headers }),
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

function seedAlert(type: "large" | "smart", k: number, ts: number): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    const t = {
      proxyWallet: "0x" + String(k).padStart(40, "0"),
      side: "BUY",
      asset: `tok${k}`,
      conditionId: `0xc${k}`,
      size: 50_000,
      price: 0.4,
      timestamp: ts,
      title: `Market ${k}`,
      slug: `m-${k}`,
      eventSlug: `e-${k}`,
      outcome: "Yes",
      outcomeIndex: 0,
      transactionHash: `0xtx${k}`,
    };
    const id = Number(
      db
        .prepare(
          "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
        )
        .run(type, `0xtx${k}:tok${k}`, JSON.stringify(t), ts).lastInsertRowid,
    );
    db.prepare(
      "INSERT INTO alert_outcomes (alert_id, resolved, resolution_price, won, checked_at) VALUES (?, 1, 1, 1, 0)",
    ).run(id);
  } finally {
    db.close();
  }
}

describe("GET /api/record/alerts", () => {
  it("新库:没有提醒,两组三层都是 0 个样本,不是错误;带可公开缓存 60 秒的头", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(body).toMatchObject({
      windowDays: 30,
      alerts: 0,
      large: {
        fill: { settled: 0 },
        order: { settled: 0 },
        market: { settled: 0 },
      },
      smart: {
        fill: { settled: 0 },
        order: { settled: 0 },
        market: { settled: 0 },
      },
      rules: { gapSec: 120, maxSpanSec: 600 },
    });
    expect(upstream).not.toHaveBeenCalled();
  });

  it("大额、聪明钱各算各的", async () => {
    const now = Math.floor(Date.now() / 1000);
    seedAlert("large", 1, now - 3_600);
    seedAlert("large", 2, now - 1_800);
    seedAlert("smart", 3, now - 600);
    const { body } = await call();
    expect(body.alerts).toBe(3);
    expect(body.large.fill.settled).toBe(2);
    expect(body.large.order.settled).toBe(2);
    expect(body.smart.market.settled).toBe(1);
  });

  it("60 秒内的第二次请求用缓存,不重新读库", async () => {
    const now = Math.floor(Date.now() / 1000);
    seedAlert("large", 1, now - 3_600);
    const first = await call();
    seedAlert("large", 2, now - 60);
    const second = await call();
    expect(first.body.alerts).toBe(1);
    expect(second.body.alerts).toBe(1);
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
});
