import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 钱包页出手记录按建仓(拆单聚合 S27,P25):真库(临时文件)+ 真读法,零上游。读法的口径在
// lib/orders/builds.test.ts;这里只锁路由自己的事:地址校验、响应形状、缓存头、60 秒的
// 进程内缓存、读失败答 500。路由有进程内缓存,所以每个用例换一个库、重新载入模块。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "wallet-builds-route-"));
const upstream = vi.fn(() => {
  throw new Error("建仓层不该调上游");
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
    new Request(`http://localhost/api/wallet/${address}/builds`),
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

describe("GET /api/wallet/{address}/builds", () => {
  it("地址不对答 400", async () => {
    expect((await call("0x123")).res.status).toBe(400);
  });

  it("没有记录:空的,带可公开缓存 60 秒的头和规则,没碰上游", async () => {
    const { res, body } = await call(WALLET);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(body).toMatchObject({
      rows: [],
      capped: false,
      rules: {
        gapSec: 172_800,
        maxSpanSec: 1_209_600,
        exitPct: 50,
        windowDays: 90,
      },
    });
    expect(upstream).not.toHaveBeenCalled();
  });

  it("隔 10 小时的两张现切合单串成一次建仓;地址大小写不论", async () => {
    const now = Math.floor(Date.now() / 1000);
    seedFill(1, now - 20 * 3_600, 0.4, 1);
    seedFill(2, now - 10 * 3_600, 0.5, 1);
    const { body } = await call(WALLET.toUpperCase().replace("0X", "0x"));
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0]).toMatchObject({
      orders: 2,
      title: "Market 1",
      outcome: "Yes",
      adding: true,
      atLeast: true,
    });
    expect(body.rows[0].usd).toBeCloseTo(40_000, 6);
  });

  it("读失败答 500,带上错误", async () => {
    process.env.DASH_DB = join(dir, "missing", "nope.sqlite");
    const { res, body } = await call(WALLET);
    expect(res.status).toBe(500);
    expect(typeof body.error).toBe("string");
  });
});
