import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { gunzipSync } from "zlib";

// 尾盘年化与加总偏离路由:真库(临时文件)+ 真读取层,零上游。读取层的口径在
// lib/yieldBoard.test.ts;这里只锁路由自己的事:形状、缓存头、30 秒的进程内缓存、gzip 与
// 304、公开部署下的限流。路由有进程内缓存,所以每个用例换一个库、重新载入模块。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "yield-route-"));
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
    new Request(`http://localhost/api/yield${query}`, { headers }),
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

const cid = (k: number): string => "0x" + k.toString(16).padStart(64, "0");

/** 一个尾盘市场:k 天以后截止,第一个结果 95¢,卖一 96¢。 */
function seedTail(k: number, days: number): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    const now = Math.floor(Date.now() / 1000);
    db.prepare(
      `INSERT INTO market_latest (condition_id, rank, seen_at, title, outcome0, outcome1,
         price, price1, bid, ask, end_ts, vol24)
       VALUES (?, ?, ?, ?, 'Yes', 'No', 0.95, 0.05, 0.94, 0.96, ?, ?)`,
    ).run(cid(k), k, now - 30, `Market ${k}?`, now + days * 86_400, 1000 * k);
  } finally {
    db.close();
  }
}

/** 一个负风险事件的加总:卖一加总 ask。 */
function seedSum(slug: string, ask: number): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    const now = Math.floor(Date.now() / 1000);
    db.prepare(
      `INSERT INTO neg_risk_sum (event_slug, grp, read_at, title, markets, quoted, inactive,
         ask, bid, fee_ask, fee_bid)
       VALUES (?, '0xg', ?, ?, 3, 3, 0, ?, 0.98, 0, 0)`,
    ).run(slug, now - 60, `Event ${slug}`, ask);
  } finally {
    db.close();
  }
}

describe("GET /api/yield", () => {
  it("新库:两张空表,不是错误", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      asOf: null,
      stale: false,
      partial: false,
      tail: [],
      tailNoQuote: 0,
      sums: [],
      passAt: null,
      passStale: false,
    });
    expect(typeof body.nowSec).toBe("number");
  });

  it("有数:尾盘按年化排,加总按偏离排;带可公开缓存 30 秒的头", async () => {
    seedTail(1, 30);
    seedTail(2, 3);
    seedSum("a", 1.01);
    seedSum("b", 0.97);
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=30");
    expect(
      body.tail.map((r: { conditionId: string }) => r.conditionId),
    ).toEqual([cid(2), cid(1)]);
    expect(body.tail[0]).toMatchObject({
      side: 0,
      outcome: "Yes",
      entry: 0.96,
      book: null,
      settle: null,
    });
    expect(body.sums.map((r: { eventSlug: string }) => r.eventSlug)).toEqual([
      "b",
      "a",
    ]);
  });

  it("30 秒内的第二次请求用缓存,不重新读库;参数不看", async () => {
    seedSum("a", 0.99);
    const first = await call();
    seedSum("b", 0.97);
    const second = await call({}, "?cat=Sports&watch=1&end=7d");
    expect(first.body.sums).toHaveLength(1);
    expect(second.body.sums).toHaveLength(1);
  });

  it("收 gzip 的请求拿到压过的字节,解开和不压的那份是同一份", async () => {
    for (let k = 1; k <= 40; k++) seedTail(k, k + 1);
    const plain = await call();
    const res = await GET(
      new Request("http://localhost/api/yield", {
        headers: { "accept-encoding": "gzip, deflate, br" },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-encoding")).toBe("gzip");
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(JSON.parse(gunzipSync(bytes).toString("utf8"))).toEqual(plain.body);
    expect(bytes.length).toBeLessThan(
      Number(plain.res.headers.get("content-length")) / 3,
    );
  });

  it("ETag 不看生成时刻:隔一会儿重算,内容没变还是同一个,答 304", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      seedSum("a", 0.99);
      const first = await call();
      const etag = first.res.headers.get("etag");
      expect(etag).toMatch(/^W\/"/);
      vi.setSystemTime(Date.now() + 31_000);
      const again = await GET(
        new Request("http://localhost/api/yield", {
          headers: { "if-none-match": etag as string },
        }),
      );
      expect(again.status).toBe(304);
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
    expect((await call(ip)).res.status).toBe(429);
    expect((await call({ "x-forwarded-for": "203.0.113.8" })).res.status).toBe(
      200,
    );
  });
});
