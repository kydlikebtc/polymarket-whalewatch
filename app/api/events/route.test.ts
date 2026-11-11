import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { gunzipSync } from "zlib";

// 事件总表路由:真库(临时文件)+ 真读取层,零上游。读取层的口径在 lib/eventsBoard.test.ts;
// 这里只锁路由自己的事:形状、缓存头、30 秒的进程内缓存、gzip 与 304、公开部署下的限流。
// 路由有进程内缓存,所以每个用例换一个库、重新载入模块。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "events-route-"));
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
    new Request(`http://localhost/api/events${query}`, { headers }),
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

const cid = (k: number): string => "0x" + k.toString(16).padStart(64, "0");

/** 事件 slug 下的一个市场,事件 24h 成交 vol。 */
function seedMarket(k: number, slug: string, vol: number): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    const now = Math.floor(Date.now() / 1000);
    db.prepare(
      `INSERT INTO market_latest (condition_id, rank, seen_at, title, event_slug, event_title,
         outcome0, outcome1, price, vol24, event_vol24)
       VALUES (?, ?, ?, ?, ?, ?, 'Yes', 'No', 0.62, ?, ?)`,
    ).run(cid(k), k, now - 30, `Market ${k}?`, slug, `Event ${slug}`, vol, vol);
  } finally {
    db.close();
  }
}

describe("GET /api/events", () => {
  it("新库:空表,不是错误", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      asOf: null,
      stale: false,
      partial: false,
      passAt: null,
      passStale: false,
      events: [],
    });
    expect(typeof body.nowSec).toBe("number");
  });

  it("有数:按事件 24h 成交从大到小;带可公开缓存 30 秒的头", async () => {
    seedMarket(1, "small", 1000);
    seedMarket(2, "big", 9000);
    seedMarket(3, "big", 9000);
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=30");
    expect(
      body.events.map((e: { slug: string; listed: number }) => [
        e.slug,
        e.listed,
      ]),
    ).toEqual([
      ["big", 2],
      ["small", 1],
    ]);
    expect(body.events[1]).toMatchObject({
      title: "Event small",
      cids: [cid(1)],
      lead: { kind: "side", label: "Yes", price: 0.62 },
      sum: null,
    });
  });

  it("30 秒内的第二次请求用缓存,不重新读库;参数不看", async () => {
    seedMarket(1, "a", 1000);
    const first = await call();
    seedMarket(2, "b", 2000);
    const second = await call({}, "?cat=Sports&watch=1&q=fed");
    expect(first.body.events).toHaveLength(1);
    expect(second.body.events).toHaveLength(1);
  });

  it("收 gzip 的请求拿到压过的字节,解开和不压的那份是同一份", async () => {
    for (let k = 1; k <= 40; k++) seedMarket(k, `event-${k % 8}`, 1000 * k);
    const plain = await call();
    const res = await GET(
      new Request("http://localhost/api/events", {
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
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      seedMarket(1, "a", 1000);
      const first = await call();
      const etag = first.res.headers.get("etag");
      expect(etag).toMatch(/^W\/"/);
      vi.setSystemTime(Date.now() + 31_000);
      const again = await GET(
        new Request("http://localhost/api/events", {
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
