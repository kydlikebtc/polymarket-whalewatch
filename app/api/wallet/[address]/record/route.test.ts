import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 钱包页的三层战绩(拆单聚合 S23,P21):真库(临时文件)+ 真读法,零上游。读法的口径在
// lib/orders/recordLayers.test.ts;这里只锁路由自己的事:地址校验、响应形状、缓存头、60 秒的
// 进程内缓存、读失败答 500。路由有进程内缓存,所以每个用例换一个库、重新载入模块。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "wallet-record-route-"));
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
let openDb: typeof import("../../../../../lib/db").openDb;
let n = 0;
beforeEach(async () => {
  process.env.DASH_DB = join(dir, `t${n++}.sqlite`);
  delete process.env.PUBLIC_READONLY;
  vi.resetModules();
  ({ GET } = await import("./route"));
  ({ openDb } = await import("../../../../../lib/db"));
});

const WALLET = "0x" + "ab".repeat(20);
const call = async (address: string) => {
  const res = await GET(
    new Request(`http://localhost/api/wallet/${address}/record`),
    { params: Promise.resolve({ address }) },
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

/** 一笔已结算的大额提醒(没进合单引擎,页面现切)。 */
function seedFill(k: number, ts: number, price: number, rp: number): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    const t = {
      proxyWallet: WALLET,
      side: "BUY",
      asset: "tok1",
      conditionId: "0xc1",
      size: 20_000 / price,
      price,
      timestamp: ts,
      title: "Market 1",
      slug: "m-1",
      eventSlug: "e-1",
      outcome: "Yes",
      outcomeIndex: 0,
      transactionHash: `0xtx${k}`,
    };
    const id = Number(
      db
        .prepare(
          "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)",
        )
        .run(`0xtx${k}:tok1`, JSON.stringify(t), ts).lastInsertRowid,
    );
    db.prepare(
      "INSERT INTO alert_outcomes (alert_id, resolved, resolution_price, won, checked_at) VALUES (?, 1, ?, ?, 0)",
    ).run(id, rp, rp > price ? 1 : 0);
  } finally {
    db.close();
  }
}

describe("GET /api/wallet/{address}/record", () => {
  it("地址不对答 400", async () => {
    expect((await call("0x123")).res.status).toBe(400);
    expect((await call("not-a-wallet")).res.status).toBe(400);
  });

  it("没有记录:三层都是 0 个样本,带可公开缓存 60 秒的头,没碰上游", async () => {
    const { res, body } = await call(WALLET);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(body).toMatchObject({
      wallet: WALLET,
      windowDays: 30,
      alerts: 0,
      layers: {
        fill: { settled: 0, wins: 0 },
        order: { settled: 0, wins: 0 },
        market: { settled: 0, wins: 0 },
      },
      rules: { gapSec: 120, maxSpanSec: 600 },
    });
    expect(typeof body.since).toBe("number");
    expect(upstream).not.toHaveBeenCalled();
  });

  it("两笔并成一张合单:逐笔 2、合单 1、市场 1;地址大小写不论", async () => {
    const now = Math.floor(Date.now() / 1000);
    seedFill(1, now - 3_600, 0.4, 1);
    seedFill(2, now - 3_560, 0.5, 1);
    const { body } = await call(WALLET.toUpperCase().replace("0X", "0x"));
    expect(body.alerts).toBe(2);
    expect(body.layers.fill.settled).toBe(2);
    expect(body.layers.order.settled).toBe(1);
    expect(body.layers.market.settled).toBe(1);
  });

  it("60 秒内的第二次请求用缓存,不重新读库", async () => {
    const now = Math.floor(Date.now() / 1000);
    seedFill(1, now - 3_600, 0.4, 1);
    const first = await call(WALLET);
    seedFill(2, now - 60, 0.5, 1);
    const second = await call(WALLET);
    expect(first.body.layers.fill.settled).toBe(1);
    expect(second.body.layers.fill.settled).toBe(1);
  });

  it("读失败答 500,带上错误", async () => {
    process.env.DASH_DB = join(dir, "missing", "nope.sqlite");
    const { res, body } = await call(WALLET);
    expect(res.status).toBe(500);
    expect(typeof body.error).toBe("string");
  });
});
