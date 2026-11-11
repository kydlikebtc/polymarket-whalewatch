import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 顶栏搜索的路由:真库(临时文件)+ 真读取层,零上游。怎么找在 lib/siteSearch.test.ts;
// 这里只锁路由自己的事:参数、索引的缓存、公开部署下的限流。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "search-route-"));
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
    new Request(`http://localhost/api/search${query}`, { headers }),
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

const cid = (k: number): string => "0x" + k.toString(16).padStart(64, "0");

function seed(k: number, title: string): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    db.prepare(
      `INSERT INTO market_latest
         (condition_id, market_id, rank, seen_at, slug, title, event_slug, outcome0, outcome1,
          price, vol24, short_window)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'Yes', 'No', 0.4, 50000, 0)`,
    ).run(
      cid(k),
      k,
      k,
      Math.floor(Date.now() / 1000) - 60,
      `m-${k}`,
      title,
      `e-${k}`,
    );
  } finally {
    db.close();
  }
}

const idsOf = (body: Record<string, any>): string[] =>
  body.markets.map((m: { conditionId: string }) => m.conditionId);

describe("GET /api/search", () => {
  it("新库:没有快照也不是错误,只是什么都找不到", async () => {
    const { res, body } = await call("?q=bitcoin");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=30");
    expect(body).toEqual({
      q: "bitcoin",
      asOf: null,
      scope: 0,
      markets: [],
      marketsTotal: 0,
      events: [],
      wallets: [],
    });
  });

  it("按名字找到市场;搜索词先收拾过(多余的空白、超长的截掉)", async () => {
    seed(1, "Will Bitcoin reach $100k?");
    seed(2, "Fed decision in December?");
    const hit = await call("?q=%20%20BITCOIN%20%20%20100k%20");
    expect(hit.body.q).toBe("BITCOIN 100k");
    expect(hit.body.scope).toBe(2);
    expect(idsOf(hit.body)).toEqual([cid(1)]);
    expect(hit.body.markets[0]).toMatchObject({
      title: "Will Bitcoin reach $100k?",
      eventSlug: "e-1",
      price: 0.4,
      vol24: 50_000,
    });
    const long = await call(`?q=${"x".repeat(300)}`);
    expect(long.res.status).toBe(200);
    expect(long.body.q).toHaveLength(80);
  });

  it("没有搜索词、或者不到两个字符:400", async () => {
    for (const q of ["", "?q=", "?q=a", "?q=%20a%20", "?other=bitcoin"]) {
      const { res, body } = await call(q);
      expect(res.status, q).toBe(400);
      expect(body).toEqual({ error: "q needs at least 2 characters" });
    }
  });

  it("索引半分钟读一次库;同一份索引上换个词照样找", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      seed(1, "Will Bitcoin reach $100k?");
      expect(idsOf((await call("?q=bitcoin")).body)).toEqual([cid(1)]);
      seed(2, "Bitcoin above $120k?");
      // 还是刚才那份索引:新的一行看不到,别的词也在同一份里找。
      expect(idsOf((await call("?q=bitcoin")).body)).toEqual([cid(1)]);
      expect(idsOf((await call("?q=120k")).body)).toEqual([]);
      vi.setSystemTime(Date.now() + 31_000);
      expect(idsOf((await call("?q=120k")).body)).toEqual([cid(2)]);
      expect((await call("?q=bitcoin")).body.marketsTotal).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("公开部署:同一个来源一分钟超过 240 次就 429;没有搜索词的请求先被挡掉,不占名额", async () => {
    process.env.PUBLIC_READONLY = "1";
    const ip = { "x-forwarded-for": "203.0.113.7" };
    for (let i = 0; i < 30; i++) {
      expect((await call("?q=a", ip)).res.status).toBe(400);
    }
    for (let i = 0; i < 240; i++) {
      expect((await call("?q=bitcoin", ip)).res.status).toBe(200);
    }
    const blocked = await call("?q=bitcoin", ip);
    expect(blocked.res.status).toBe(429);
    expect(blocked.body).toHaveProperty("error");
    expect(
      (await call("?q=bitcoin", { "x-forwarded-for": "203.0.113.8" })).res
        .status,
    ).toBe(200);
  });
});
