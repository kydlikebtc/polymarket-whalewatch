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

// 首页「全站走势」的路由:真库(临时文件)+ 真读取层,零上游。读取层的口径在
// lib/siteTrend.test.ts;这里只锁路由自己的事:形状、缓存头、60 秒的进程内缓存、gzip 与
// 304、公开部署下的限流。路由有进程内缓存,所以每个用例换一个库、重新载入模块。时钟
// 固定在一小时的中间,隔 61 秒重算时小时的格子不会换。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "site-trend-route-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  if (saved.publicReadonly === undefined) delete process.env.PUBLIC_READONLY;
  else process.env.PUBLIC_READONLY = saved.publicReadonly;
});

// 2026-11-13 10:23:00 UTC。
const T = Date.UTC(2026, 10, 13, 10, 23, 0);
const NOW = T / 1000;
const H = Date.UTC(2026, 10, 13, 10, 0, 0) / 1000;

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
    new Request(`http://localhost/api/site-trend${query}`, { headers }),
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

/** 往回 k 个小时:那一小时的成交、大单和那一小时末的全站读数。 */
function seed(k: number): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    const ts = H - k * 3600;
    db.prepare(
      "INSERT OR REPLACE INTO series_vol_1h (ts, vol, markets, listed) VALUES (?, ?, 990, 1000)",
    ).run(ts, 4_000_000 + k);
    db.prepare(
      `INSERT OR REPLACE INTO series_flow_hour (ts, through, fills, usd, updated_at, buy)
       VALUES (?, ?, 100, ?, ?, ?)`,
    ).run(ts, ts + 3600, 1_000_000 + k, ts + 4200, 600_000);
    db.prepare(
      "INSERT OR REPLACE INTO series_global (ts, oi, pusd, read_at) VALUES (?, ?, NULL, ?)",
    ).run(ts + 3000, 440_000_000 + k, ts + 3030);
  } finally {
    db.close();
  }
}

describe("GET /api/site-trend", () => {
  it("新库:空的,不是错误", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      nowSec: NOW,
      since: { oi: null, vol: null, whale: null },
      oi: { latest: null },
      hours: { t0: H + 3600, vol: [], buy: [], sell: [] },
    });
  });

  it("有数:每小时的成交和大单买卖,带可公开缓存 60 秒的头", async () => {
    seed(2);
    seed(1);
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(body.hours).toMatchObject({
      t0: H - 2 * 3600,
      vol: [4_000_002, 4_000_001, null],
      buy: [600_000, 600_000, null],
      sell: [400_002, 400_001, null],
    });
    expect(body.oi.latest).toMatchObject({ value: 440_000_001 });
  });

  it("60 秒内的第二次请求用缓存,不重新读库;参数不看", async () => {
    seed(1);
    const first = await call();
    seed(2);
    const second = await call({}, "?cat=Sports&win=1h");
    expect(first.body.hours.vol).toHaveLength(2);
    expect(second.body.hours.vol).toHaveLength(2);
  });

  it("收 gzip 的请求拿到压过的字节,解开和不压的那份是同一份", async () => {
    for (let k = 1; k <= 200; k++) seed(k);
    const plain = await call();
    const res = await GET(
      new Request("http://localhost/api/site-trend", {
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
    seed(1);
    const first = await call();
    const etag = first.res.headers.get("etag");
    expect(etag).toMatch(/^W\/"/);
    vi.setSystemTime(T + 61_000);
    const again = await GET(
      new Request("http://localhost/api/site-trend", {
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
