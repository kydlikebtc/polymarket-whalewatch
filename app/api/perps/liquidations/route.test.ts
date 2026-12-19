import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { gunzipSync } from "zlib";

// 永续爆仓页的路由（Z6）：真库（临时文件）+ 真读取层，零上游。读取层的口径在 lib/perps/liqBoard.test.ts；这里只锁
// 路由自己的事：新库的形状、筛选参数、缓存头、60 秒的进程内缓存（按筛选分开）、gzip 与 304、公开部署下的限流。
// 路由有进程内缓存，所以每个用例换一个库、重新载入模块。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "perps-liq-route-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  if (saved.publicReadonly === undefined) delete process.env.PUBLIC_READONLY;
  else process.env.PUBLIC_READONLY = saved.publicReadonly;
});

let GET: typeof import("./route").GET;
let openDb: typeof import("../../../../lib/db").openDb;
let writeTrades: typeof import("../../../../lib/perps/trades").writeTrades;
let n = 0;
beforeEach(async () => {
  process.env.DASH_DB = join(dir, `t${n++}.sqlite`);
  delete process.env.PUBLIC_READONLY;
  vi.resetModules();
  ({ GET } = await import("./route"));
  ({ openDb } = await import("../../../../lib/db"));
  ({ writeTrades } = await import("../../../../lib/perps/trades"));
});

const call = async (headers: Record<string, string> = {}, query = "") => {
  const res = await GET(
    new Request(`http://localhost/api/perps/liquidations${query}`, {
      headers,
    }),
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

let tid = 1;
/** BTC（1）上的几笔成交：notional 美元，liq 给了是上游标的爆仓。 */
function seed(rows: { usd: number; ago: number; liq?: boolean }[]): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    db.prepare(
      `INSERT OR IGNORE INTO perps_instruments (instrument_id, symbol, display_symbol, updated_at)
       VALUES (1, 'BTC-USD', 'BTC', 0)`,
    ).run();
    const now = Math.floor(Date.now() / 1000);
    db.transaction(() =>
      writeTrades(
        db,
        rows.map((r) => ({
          tradeId: tid++,
          instrumentId: 1,
          side: "short" as const,
          price: 100,
          quantity: r.usd / 100,
          notional: r.usd,
          tsMs: (now - r.ago) * 1000,
          settlement: false,
          liq: r.liq ? { mark: 101, method: "backstop" } : null,
        })),
      ),
    )();
  } finally {
    db.close();
  }
}

describe("GET /api/perps/liquidations", () => {
  it("新库：没有记录（since 是 null），不是错误", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      since: null,
      hours: [],
      day: { longUsd: 0, shortUsd: 0, count: 0, largestUsd: null },
      ranking: [],
      latest: [],
      big: { matched: 0, usd: 0, rows: [] },
      lagging: [],
      lastReadAt: null,
      filter: {
        instrument: null,
        side: null,
        minUsd: 50_000,
        hours: 24,
        page: 0,
      },
    });
    expect(typeof body.updatedAt).toBe("number");
  });

  it("筛选只管大额成交，认不出的值回到默认；带可公开缓存 60 秒的头", async () => {
    seed([
      { usd: 120_000, ago: 60, liq: true },
      { usd: 60_000, ago: 120 },
      { usd: 300_000, ago: 3 * 86_400 },
    ]);
    const { res, body } = await call();
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(body.day).toMatchObject({ longUsd: 120_000, count: 1 });
    expect(body.ranking).toHaveLength(1);
    expect(body.big.matched).toBe(2);
    const wide = (await call({}, "?window=168&min=100000&side=short")).body;
    expect(wide.filter).toMatchObject({
      hours: 168,
      minUsd: 100_000,
      side: "short",
    });
    expect(wide.big.rows.map((r: { notional: number }) => r.notional)).toEqual([
      120_000, 300_000,
    ]);
    expect(wide.day).toEqual(body.day);
    expect((await call({}, "?min=7&window=2&side=x")).body.filter).toEqual(
      body.filter,
    );
    expect((await call({}, "?instrument=eth-usd")).body.big.matched).toBe(0);
  });

  it("60 秒内同一组筛选的第二次请求用缓存，不重新读库", async () => {
    seed([{ usd: 80_000, ago: 60, liq: true }]);
    const first = await call();
    seed([{ usd: 90_000, ago: 30, liq: true }]);
    const second = await call();
    expect(first.body.day.count).toBe(1);
    expect(second.body.day.count).toBe(1);
    // 换一组筛选是另一份缓存。
    expect((await call({}, "?window=168")).body.day.count).toBe(2);
  });

  it("收 gzip 的请求拿到压过的字节；ETag 不看生成时刻，答 304", async () => {
    // 钉在一小时的第 10 分钟：61 秒后还在同一小时，每小时的柱不变。
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(
        Math.floor(Date.now() / 3_600_000) * 3_600_000 + 600_000,
      );
      seed(
        Array.from({ length: 60 }, (_, i) => ({
          usd: 50_000 + i,
          ago: 60 + i,
          liq: i % 2 === 0,
        })),
      );
      const plain = await call();
      const res = await GET(
        new Request("http://localhost/api/perps/liquidations", {
          headers: { "accept-encoding": "gzip" },
        }),
      );
      expect(res.headers.get("content-encoding")).toBe("gzip");
      const bytes = Buffer.from(await res.arrayBuffer());
      expect(JSON.parse(gunzipSync(bytes).toString("utf8"))).toEqual(
        plain.body,
      );
      const etag = plain.res.headers.get("etag") as string;
      vi.setSystemTime(Date.now() + 61_000);
      const again = await GET(
        new Request("http://localhost/api/perps/liquidations", {
          headers: { "if-none-match": etag },
        }),
      );
      expect(again.status).toBe(304);
    } finally {
      vi.useRealTimers();
    }
  });

  it("公开部署：同一个来源一分钟超过 60 次就 429", async () => {
    process.env.PUBLIC_READONLY = "1";
    const ip = { "x-forwarded-for": "203.0.113.7" };
    for (let i = 0; i < 60; i++) {
      expect((await call(ip)).res.status).toBe(200);
    }
    expect((await call(ip)).res.status).toBe(429);
  });
});
