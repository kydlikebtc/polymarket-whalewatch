import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { gunzipSync } from "zlib";

// 结算与开赛日历路由:真库(临时文件)+ 真读取层,零上游。读取层的口径在
// lib/calendarBoard.test.ts;这里只锁路由自己的事:形状、缓存头、30 秒的进程内缓存、
// gzip 与 304、公开部署下的限流。路由有进程内缓存,所以每个用例换一个库、重新载入模块。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "calendar-route-"));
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

const call = async (headers: Record<string, string> = {}, query = "") => {
  const res = await GET(
    new Request(`http://localhost/api/calendar${query}`, { headers }),
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

const cid = (k: number): string => "0x" + k.toString(16).padStart(64, "0");

/** 一个市场:k 小时以后截止;uma 是 gamma 给的结算状态。 */
function seed(k: number, endInHours: number, uma = ""): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    const now = Math.floor(Date.now() / 1000);
    db.prepare(
      `INSERT INTO series_market (id, condition_id, slug, title, first_seen, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(k, cid(k), `m-${k}`, `Market ${k}?`, now - 86_400, now);
    db.prepare(
      `INSERT INTO market_latest (condition_id, market_id, rank, seen_at, slug, title, price, vol24, end_ts, uma_status)
       VALUES (?, ?, ?, ?, ?, ?, 0.4, ?, ?, ?)`,
    ).run(
      cid(k),
      k,
      k,
      now - 30,
      `m-${k}`,
      `Market ${k}?`,
      100_000 / k,
      now + endInHours * 3600,
      uma,
    );
  } finally {
    db.close();
  }
}

describe("GET /api/calendar", () => {
  it("新库:两张空表,不是错误", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      asOf: null,
      stale: false,
      partial: false,
      markets: [],
      settling: [],
      settleCheckedAt: null,
      settleStale: false,
    });
    expect(body.until - body.nowSec).toBe(8 * 86_400);
  });

  it("有快照:窗口里的市场按时刻排,在结算的另列一张;带可公开缓存 30 秒的头", async () => {
    seed(1, 30);
    seed(2, 5);
    seed(3, 24 * 20);
    seed(4, -48, "proposed");
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=30");
    expect(
      body.markets.map((m: { conditionId: string }) => m.conditionId),
    ).toEqual([cid(2), cid(1)]);
    expect(body.markets[0]).toMatchObject({
      title: "Market 2?",
      kind: "end",
      price: 0.4,
      vol24: 50_000,
      settling: null,
    });
    expect(body.settling).toHaveLength(1);
    expect(body.settling[0]).toMatchObject({
      conditionId: cid(4),
      phase: "proposed",
      source: "gamma",
    });
  });

  it("30 秒内的第二次请求用缓存,不重新读库;参数不看", async () => {
    seed(1, 30);
    const first = await call();
    seed(2, 5);
    const second = await call({}, "?cat=Sports&watch=1");
    expect(first.body.markets).toHaveLength(1);
    expect(second.body.markets).toHaveLength(1);
  });

  it("收 gzip 的请求拿到压过的字节,解开和不压的那份是同一份", async () => {
    for (let k = 1; k <= 40; k++) seed(k, k * 3);
    const plain = await call();
    const res = await GET(
      new Request("http://localhost/api/calendar", {
        headers: { "accept-encoding": "gzip, deflate, br" },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-encoding")).toBe("gzip");
    expect(res.headers.get("vary")).toBe("Accept-Encoding");
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(JSON.parse(gunzipSync(bytes).toString("utf8"))).toEqual(plain.body);
    expect(bytes.length).toBeLessThan(
      Number(plain.res.headers.get("content-length")) / 3,
    );
  });

  it("ETag 不看生成时刻:隔一会儿重算,内容没变还是同一个,答 304", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      seed(1, 30);
      const first = await call();
      const etag = first.res.headers.get("etag");
      expect(etag).toMatch(/^W\/"/);
      vi.setSystemTime(Date.now() + 31_000);
      const again = await GET(
        new Request("http://localhost/api/calendar", {
          headers: { "if-none-match": etag as string },
        }),
      );
      expect(again.status).toBe(304);
      expect(await again.text()).toBe("");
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
    expect((await call({ "x-forwarded-for": "203.0.113.8" })).res.status).toBe(
      200,
    );
  });
});
