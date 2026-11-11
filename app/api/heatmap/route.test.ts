import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { gunzipSync } from "zlib";

// 热力图路由:真库(临时文件)+ 真读取层,零上游。读取层的口径在 lib/heatmap.test.ts;
// 这里只锁路由自己的事:响应的形状、品类参数、缓存头、30 秒的进程内缓存、gzip 与 304、
// 公开部署下的限流。路由有进程内缓存,所以每个用例换一个库、重新载入模块。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "heatmap-route-"));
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

const call = async (query = "", headers: Record<string, string> = {}) => {
  const res = await GET(
    new Request(`http://localhost/api/heatmap${query}`, { headers }),
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

const cid = (k: number): string => "0x" + k.toString(16).padStart(64, "0");
const ids = (body: Record<string, any>): string[] =>
  body.tiles.map((x: { conditionId: string }) => x.conditionId);

/** 一个市场,在快照里;category 是 gamma 的品类名。 */
function seed(k: number, category: string | null, vol24 = 100_000): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    const now = Math.floor(Date.now() / 1000);
    db.prepare(
      `INSERT INTO series_market (id, condition_id, slug, title, event_slug, first_seen, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(k, cid(k), `m-${k}`, `Market ${k}?`, `event-${k}`, now - 86_400, now);
    db.prepare(
      `INSERT INTO market_latest (condition_id, market_id, rank, seen_at, slug, title, event_slug, category, price, ch24h, vol24)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0.4, 0.02, ?)`,
    ).run(
      cid(k),
      k,
      k,
      now - 30,
      `m-${k}`,
      `Market ${k}?`,
      `event-${k}`,
      category,
      vol24,
    );
  } finally {
    db.close();
  }
}

describe("GET /api/heatmap", () => {
  it("新库:没有块、没有格子,不是错误;两档格子的列都在", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      asOf: null,
      cat: null,
      known: true,
      cats: [],
      tiles: [],
      tileTotal: 0,
    });
    expect(body.hours.cols).toHaveLength(48);
    expect(body.days.cols).toHaveLength(30);
    expect(body.hours.rows).toEqual([]);
    expect(typeof body.nowSec).toBe("number");
  });

  it("不带品类:全部品类的块;带可公开缓存 30 秒的头", async () => {
    seed(1, "Politics", 300_000);
    seed(2, "Sports", 500_000);
    seed(3, null, 2_000);
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=30");
    expect(ids(body).sort()).toEqual([cid(1), cid(2), cid(3)]);
    expect(body.tileTotal).toBe(3);
    expect(
      body.tiles.find((x: { conditionId: string }) => x.conditionId === cid(3)),
    ).toMatchObject({ cat: "other", vol24: 2_000 });
    expect(body.cats.map((c: { key: string }) => c.key)).toEqual([
      "Sports",
      "Politics",
      "other",
    ]);
    // all 和空的也是全部品类。
    expect((await call("?cat=all")).body.cat).toBeNull();
    expect((await call("?cat=")).body.cat).toBeNull();
  });

  it("带品类:只有这个品类的块;没有这个品类不是错误,known = false", async () => {
    seed(1, "Politics");
    seed(2, "Pop Culture");
    const hit = await call("?cat=Pop%20Culture");
    expect(hit.res.status).toBe(200);
    expect(hit.body).toMatchObject({ cat: "Pop Culture", known: true, tileTotal: 1 });
    expect(ids(hit.body)).toEqual([cid(2)]);
    // 品类下拉不跟着品类变。
    expect(hit.body.cats).toHaveLength(2);
    const miss = await call("?cat=Weather");
    expect(miss.res.status).toBe(200);
    expect(miss.body).toMatchObject({ cat: "Weather", known: false, tiles: [] });
  });

  it("30 秒内的第二次请求用缓存,不重新读库;换一个品类也是同一份", async () => {
    seed(1, "Politics");
    const first = await call();
    seed(2, "Sports");
    const second = await call("?cat=Sports");
    expect(first.body.tiles).toHaveLength(1);
    expect(second.body.tiles).toEqual([]);
    expect(second.body.known).toBe(false);
  });

  it("收 gzip 的请求拿到压过的字节,解开和不压的那份是同一份", async () => {
    for (let k = 1; k <= 30; k++) seed(k, `Cat ${k % 6}`);
    const plain = await call();
    const res = await GET(
      new Request("http://localhost/api/heatmap", {
        headers: { "accept-encoding": "gzip, deflate, br" },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-encoding")).toBe("gzip");
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(JSON.parse(gunzipSync(bytes).toString("utf8"))).toEqual(plain.body);
  });

  it("ETag 不看生成时刻:隔一会儿重算,内容没变还是同一个,答 304", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      // 定在一个整点后 20 分钟:隔 31 秒格子的列不会跨过整点。
      vi.setSystemTime(Date.UTC(2026, 10, 10, 12, 20, 0));
      seed(1, "Politics");
      const first = await call("?cat=Politics");
      const etag = first.res.headers.get("etag");
      expect(etag).toMatch(/^W\/"/);
      vi.setSystemTime(Date.now() + 31_000);
      const again = await GET(
        new Request("http://localhost/api/heatmap?cat=Politics", {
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
      expect((await call("", ip)).res.status).toBe(200);
    }
    expect((await call("", ip)).res.status).toBe(429);
    expect(
      (await call("", { "x-forwarded-for": "203.0.113.8" })).res.status,
    ).toBe(200);
  });
});
