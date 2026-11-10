import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { gunzipSync } from "zlib";

// 首页仪表盘路由:真库(临时文件)+ 真读取层,零上游。每一块的口径在
// lib/overview.test.ts;这里只锁路由自己的事:形状、缓存头、30 秒的进程内缓存、gzip 与
// 304、公开部署下的限流。路由有进程内缓存,所以每个用例换一个库、重新载入模块。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "overview-route-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  if (saved.publicReadonly === undefined) delete process.env.PUBLIC_READONLY;
  else process.env.PUBLIC_READONLY = saved.publicReadonly;
});

let GET: typeof import("./route").GET;
let openDb: typeof import("../../../lib/db").openDb;
let n = 0;
beforeEach(async () => {
  process.env.DASH_DB = join(dir, `t${n++}.sqlite`);
  delete process.env.PUBLIC_READONLY;
  vi.resetModules();
  ({ GET } = await import("./route"));
  ({ openDb } = await import("../../../lib/db"));
});

const call = async (headers: Record<string, string> = {}) => {
  const res = await GET(
    new Request("http://localhost/api/overview", { headers }),
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

const cid = (k: number): string => "0x" + k.toString(16).padStart(64, "0");

function seed(k: number, vol24: number, ch1h = 0.04): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    const now = Math.floor(Date.now() / 1000);
    db.prepare(
      `INSERT INTO series_market (id, condition_id, slug, title, first_seen, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(k, cid(k), `m-${k}`, `Market ${k}?`, now - 86_400, now);
    db.prepare(
      `INSERT INTO market_latest
         (condition_id, market_id, rank, seen_at, slug, title, category, price, ch1h, vol24, end_ts)
       VALUES (?, ?, ?, ?, ?, ?, 'Politics', 0.4, ?, ?, ?)`,
    ).run(
      cid(k),
      k,
      k,
      now - 30,
      `m-${k}`,
      `Market ${k}?`,
      ch1h,
      vol24,
      now + 7200,
    );
  } finally {
    db.close();
  }
}

describe("GET /api/overview", () => {
  it("新库:什么都没有,不是错误", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      asOf: null,
      stale: false,
      partial: false,
      kpi: { oi: null, vol24: null, whale: null, smart: null },
      movers: { "5m": null, "30m": null, "1h": null, "24h": null },
      categories: { refAt: null, rows: [] },
      top: [],
    });
  });

  it("有快照:每一块都在,带可公开缓存 30 秒的头", async () => {
    seed(1, 90_000);
    seed(2, 5000, -0.09);
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=30");
    expect(body.kpi.vol24).toEqual({ value: 95_000, markets: 2, ch24h: null });
    expect(body.kpi.ending).toEqual({ markets: 2, events: 2 });
    expect(
      body.movers["1h"].map((m: { conditionId: string }) => m.conditionId),
    ).toEqual([cid(2), cid(1)]);
    expect(body.categories.rows).toEqual([
      {
        category: "Politics",
        markets: 2,
        vol24: 95_000,
        oi: null,
        vol24Ref: null,
      },
    ]);
    expect(body.calendar.items).toHaveLength(2);
    expect(body.top.map((r: { conditionId: string }) => r.conditionId)).toEqual(
      [cid(1), cid(2)],
    );
    expect(typeof body.asOf).toBe("number");
  });

  it("30 秒内的第二次请求用缓存,不重新读库", async () => {
    seed(1, 90_000);
    const first = await call();
    seed(2, 5000);
    const second = await call();
    expect(first.body.top).toHaveLength(1);
    expect(second.body.top).toHaveLength(1);
  });

  it("收 gzip 的请求拿到压过的字节,解开和不压的那份是同一份", async () => {
    for (let k = 1; k <= 40; k++) seed(k, 100_000 / k);
    const plain = await call();
    const res = await GET(
      new Request("http://localhost/api/overview", {
        headers: { "accept-encoding": "gzip, deflate, br" },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-encoding")).toBe("gzip");
    expect(res.headers.get("vary")).toBe("Accept-Encoding");
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(res.headers.get("content-length")).toBe(String(bytes.length));
    expect(JSON.parse(gunzipSync(bytes).toString("utf8"))).toEqual(plain.body);
    expect(bytes.length).toBeLessThan(
      Number(plain.res.headers.get("content-length")) / 3,
    );
  });

  it("带着上一份的 ETag 再来:内容没变答 304;隔一会儿重算,内容没变还是同一个", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      seed(1, 90_000);
      const first = await call();
      const etag = first.res.headers.get("etag");
      expect(etag).toMatch(/^W\/"/);
      const again = await GET(
        new Request("http://localhost/api/overview", {
          headers: { "if-none-match": etag as string },
        }),
      );
      expect(again.status).toBe(304);
      expect(await again.text()).toBe("");

      // 过了 30 秒的缓存:重新读库,nowSec 变了,内容没变。
      vi.setSystemTime(Date.now() + 31_000);
      const second = await call();
      expect(second.body.nowSec).toBeGreaterThan(first.body.nowSec);
      expect(second.res.headers.get("etag")).toBe(etag);

      seed(2, 5000);
      vi.setSystemTime(Date.now() + 31_000);
      const third = await call();
      expect(third.body.top).toHaveLength(2);
      expect(third.res.headers.get("etag")).not.toBe(etag);
    } finally {
      vi.useRealTimers();
    }
  });

  it("公开部署:同一个来源一分钟超过 60 次就 429,别的来源照常", async () => {
    process.env.PUBLIC_READONLY = "1";
    const ip = { "x-forwarded-for": "203.0.113.7" };
    for (let i = 0; i < 60; i++) {
      expect((await call(ip)).res.status).toBe(200);
    }
    const blocked = await call(ip);
    expect(blocked.res.status).toBe(429);
    expect(blocked.body).toHaveProperty("error");
    expect((await call({ "x-forwarded-for": "203.0.113.8" })).res.status).toBe(
      200,
    );
  });
});
