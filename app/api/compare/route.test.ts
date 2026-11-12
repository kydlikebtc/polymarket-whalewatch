import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { gunzipSync } from "zlib";

// 跨平台价差路由:真库(临时文件)+ 真读取层,零上游。读取层的口径在
// lib/compareBoard.test.ts;这里只锁路由自己的事:形状、缓存头、30 秒的进程内缓存、gzip 与
// 304、公开部署下的限流。路由有进程内缓存,所以每个用例换一个库、重新载入模块。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "compare-route-"));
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
    new Request(`http://localhost/api/compare${query}`, { headers }),
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

const cid = (k: number): string => "0x" + k.toString(16).padStart(64, "0");

/** 一个 Yes/No 市场和它配上的 Kalshi 市场。 */
function seedPair(k: number, vol24 = 1000 * k): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    const now = Math.floor(Date.now() / 1000);
    db.prepare(
      `INSERT INTO market_latest (condition_id, rank, seen_at, title, event_slug, event_title,
         outcome0, outcome1, price, bid, ask, vol24)
       VALUES (?, ?, ?, ?, ?, ?, 'Yes', 'No', 0.5, 0.49, 0.51, ?)`,
    ).run(cid(k), k, now - 30, `Market ${k}?`, `ev-${k}`, `Event ${k}`, vol24);
    db.prepare(
      `INSERT INTO cross_pair (condition_id, side, pm_event, pm_label, kind, ticker,
         event_ticker, series_ticker, kalshi_title, kalshi_label, single, event_score,
         leg_score, yes_bid, yes_ask, last_price, quoted_at)
       VALUES (?, 0, ?, ?, 'question', ?, ?, 'KXEV', ?, ?, 1, 0.8, 0.8, 0.52, 0.54, 0.53, ?)`,
    ).run(
      cid(k),
      `ev-${k}`,
      `Market ${k}?`,
      `KXEV-${k}`,
      `KXEV-${k}`,
      `Kalshi ${k}`,
      `Band ${k}`,
      now - 120,
    );
  } finally {
    db.close();
  }
}

describe("GET /api/compare", () => {
  it("新库:空表,不是错误", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      rows: [],
      asOf: null,
      stale: false,
      passAt: null,
      passStale: false,
      run: null,
    });
    expect(typeof body.nowSec).toBe("number");
  });

  it("有数:按事件成交排,带可公开缓存 30 秒的头", async () => {
    seedPair(1);
    seedPair(2);
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=30");
    expect(
      body.rows.map((r: { conditionId: string }) => r.conditionId),
    ).toEqual([cid(2), cid(1)]);
    expect(body.rows[0]).toMatchObject({
      side: 0,
      kind: "question",
      ticker: "KXEV-2",
      pmPrice: 0.5,
      kalshiPrice: 0.53,
      gap: 0.03,
    });
  });

  it("30 秒内的第二次请求用缓存,不重新读库;参数不看", async () => {
    seedPair(1);
    const first = await call();
    seedPair(2);
    const second = await call({}, "?cat=Sports&watch=1&gap=0.05");
    expect(first.body.rows).toHaveLength(1);
    expect(second.body.rows).toHaveLength(1);
  });

  it("收 gzip 的请求拿到压过的字节,解开和不压的那份是同一份", async () => {
    for (let k = 1; k <= 40; k++) seedPair(k);
    const plain = await call();
    const res = await GET(
      new Request("http://localhost/api/compare", {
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
      seedPair(1);
      const first = await call();
      const etag = first.res.headers.get("etag");
      expect(etag).toMatch(/^W\/"/);
      vi.setSystemTime(Date.now() + 31_000);
      const again = await GET(
        new Request("http://localhost/api/compare", {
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
