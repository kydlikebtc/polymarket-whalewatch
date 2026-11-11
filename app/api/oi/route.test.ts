import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { gunzipSync } from "zlib";

// 未平仓量页的路由:真库(临时文件)+ 真读取层,零上游。读取层的口径在 lib/oiBoard.test.ts;
// 这里只锁路由自己的事:形状、缓存头、30 秒的进程内缓存、gzip 与 304、公开部署下的限流。
// 路由有进程内缓存,所以每个用例换一个库、重新载入模块。时钟固定在一个 10 分钟格的中间,
// 隔 31 秒重算时走势的格子不会刚好换一格。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "oi-route-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  if (saved.publicReadonly === undefined) delete process.env.PUBLIC_READONLY;
  else process.env.PUBLIC_READONLY = saved.publicReadonly;
});

// 2026-11-11 14:03:00 UTC。
const T = Date.UTC(2026, 10, 11, 14, 3, 0);
const NOW = T / 1000;

let GET: typeof import("./route").GET;
let openDb: typeof import("../../../lib/db").openDb;
let n = 0;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T);
  process.env.DASH_DB = join(dir, `t${n++}.sqlite`);
  delete process.env.PUBLIC_READONLY;
  vi.resetModules();
  ({ GET } = await import("./route"));
  ({ openDb } = await import("../../../lib/db"));
});
afterEach(() => {
  vi.useRealTimers();
});

const call = async (headers: Record<string, string> = {}, query = "") => {
  const res = await GET(
    new Request(`http://localhost/api/oi${query}`, { headers }),
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

const cid = (k: number): string => "0x" + k.toString(16).padStart(64, "0");

function seed(k: number, oi: number): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    db.prepare(
      "INSERT OR REPLACE INTO series_global (ts, oi, pusd, read_at) VALUES (?, ?, ?, ?)",
    ).run(NOW - 180 - 600 * k, 300_000_000 + k, 500_000_000 + k, NOW - 150);
    db.prepare(
      `INSERT INTO market_latest (condition_id, market_id, rank, seen_at, title, event_slug,
         outcome0, price, oi, oi_at)
       VALUES (?, ?, ?, ?, ?, ?, 'Yes', 0.5, ?, ?)`,
    ).run(cid(k), k, k, NOW - 30, `Market ${k}?`, `event-${k}`, oi, NOW - 120);
  } finally {
    db.close();
  }
}

describe("GET /api/oi", () => {
  it("新库:空的,不是错误", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      nowSec: NOW,
      global: { since: null, oi: null, pusd: null },
      marketsAt: null,
      marketsStale: false,
      markets: [],
      negRisk: { markets: 0, oi: 0 },
    });
    expect(body.global.changes).toHaveLength(4);
  });

  it("有数:全站读数和市场;带可公开缓存 30 秒的头", async () => {
    seed(1, 120_000);
    seed(2, 80_000);
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=30");
    expect(body.global.oi).toMatchObject({ value: 300_000_001 });
    expect(
      body.markets.map((m: { conditionId: string }) => m.conditionId),
    ).toEqual([cid(1), cid(2)]);
    expect(body.markets[0]).toMatchObject({ oi: 120_000, oiAt: NOW - 120 });
  });

  it("30 秒内的第二次请求用缓存,不重新读库;参数不看", async () => {
    seed(1, 120_000);
    const first = await call();
    seed(2, 80_000);
    const second = await call({}, "?cat=Sports&win=1h&watch=1");
    expect(first.body.markets).toHaveLength(1);
    expect(second.body.markets).toHaveLength(1);
  });

  it("收 gzip 的请求拿到压过的字节,解开和不压的那份是同一份", async () => {
    for (let k = 1; k <= 40; k++) seed(k, 10_000 * k);
    const plain = await call();
    const res = await GET(
      new Request("http://localhost/api/oi", {
        headers: { "accept-encoding": "gzip, deflate, br" },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-encoding")).toBe("gzip");
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(JSON.parse(gunzipSync(bytes).toString("utf8"))).toEqual(plain.body);
    expect(bytes.length).toBeLessThan(
      Number(plain.res.headers.get("content-length")) / 2,
    );
  });

  it("ETag 不看生成时刻:隔一会儿重算,内容没变还是同一个,答 304", async () => {
    seed(1, 120_000);
    const first = await call();
    const etag = first.res.headers.get("etag");
    expect(etag).toMatch(/^W\/"/);
    vi.setSystemTime(T + 31_000);
    const again = await GET(
      new Request("http://localhost/api/oi", {
        headers: { "if-none-match": etag as string },
      }),
    );
    expect(again.status).toBe(304);
  });

  it("公开部署:同一个来源一分钟超过 60 次就 429,别的来源照常", async () => {
    process.env.PUBLIC_READONLY = "1";
    const ip = { "x-forwarded-for": "203.0.113.7" };
    for (let i = 0; i < 60; i++) {
      expect((await call(ip)).res.status).toBe(200);
    }
    expect((await call(ip)).res.status).toBe(429);
    expect((await call({ "x-forwarded-for": "203.0.113.8" })).res.status).toBe(
      200,
    );
  });
});
