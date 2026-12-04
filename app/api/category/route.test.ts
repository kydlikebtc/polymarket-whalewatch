import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { gunzipSync } from "zlib";

// 品类看板路由:真库(临时文件)+ 真读取层,零上游。读取层的口径在
// lib/categoryBoard.test.ts;这里只锁路由自己的事:两种响应的形状、参数、缓存头、30 秒的
// 进程内缓存、gzip 与 304、公开部署下的限流。路由有进程内缓存,所以每个用例换一个库、
// 重新载入模块。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "category-route-"));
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
    new Request(`http://localhost/api/category${query}`, { headers }),
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

const cid = (k: number): string => "0x" + k.toString(16).padStart(64, "0");

/** 一个市场,在快照里;category 是 gamma 的品类名。 */
function seed(k: number, category: string | null, vol24 = 100_000): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    const now = Math.floor(Date.now() / 1000);
    db.prepare(
      `INSERT INTO series_market (id, condition_id, slug, title, first_seen, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(k, cid(k), `m-${k}`, `Market ${k}?`, now - 86_400, now);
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

describe("GET /api/category", () => {
  it("新库:一张空的品类表,不是错误", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      asOf: null,
      markets: 0,
      vol24: null,
      refAt: null,
      smartAt: null,
      rows: [],
      // 表格上方的小倍图(图表化 V14):日聚合、分品类的整点合计都还没有。
      multiples: { vol: null, oi: null },
    });
    expect(body.detail).toBeUndefined();
  });

  it("不带参数:品类表,按 24h 成交排;带可公开缓存 30 秒的头", async () => {
    seed(1, "Politics", 300_000);
    seed(2, "Sports", 500_000);
    seed(3, null, 2_000);
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=30");
    expect(body.rows.map((r: { key: string }) => r.key)).toEqual([
      "Sports",
      "Politics",
      "other",
    ]);
    expect(body.rows[1]).toMatchObject({
      slug: "politics",
      markets: 1,
      vol24: 300_000,
      breadth: { up: 1, down: 0, flat: 0 },
    });
  });

  it("带 slug:品类表加上这个品类;没有这个品类 detail 是 null;空的答 400", async () => {
    seed(1, "Pop Culture");
    const hit = await call("?slug=pop-culture");
    expect(hit.res.status).toBe(200);
    expect(hit.body.rows).toHaveLength(1);
    expect(hit.body.detail).toMatchObject({
      key: "Pop Culture",
      slug: "pop-culture",
      stat: { markets: 1 },
      smart: null,
      settled: { day: 0, week: 0, rows: [] },
    });
    // 地址里的大小写和空白不算数。
    expect((await call("?slug=%20Pop-Culture")).body.detail?.key).toBe(
      "Pop Culture",
    );
    expect((await call("?slug=weather")).body.detail).toBeNull();
    // 小倍图只在品类表那一份里。
    expect(hit.body.multiples).toBeUndefined();
    const bad = await call("?slug=");
    expect(bad.res.status).toBe(400);
  });

  it("30 秒内的第二次请求用缓存,不重新读库;换一个品类也是同一份", async () => {
    seed(1, "Politics");
    const first = await call();
    seed(2, "Sports");
    const second = await call("?slug=sports");
    expect(first.body.rows).toHaveLength(1);
    expect(second.body.rows).toHaveLength(1);
    expect(second.body.detail).toBeNull();
  });

  it("小倍图带着近 30 天的成交和近 7 天的未平仓量;单独缓存,30 秒那一份重算也不重读", async () => {
    seed(1, "Politics");
    const db = openDb(process.env.DASH_DB as string);
    const hour = Math.floor(Date.now() / 3_600_000) * 3600;
    try {
      db.prepare(
        `INSERT INTO series_cat_1h (ts, category, subcategory, markets, events, vol24, liq, oi)
         VALUES (?, 'Politics', '', 1, 1, 0, 0, 5000)`,
      ).run(hour);
    } finally {
      db.close();
    }
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const first = await call();
      expect(first.body.multiples.vol).toBeNull();
      expect(first.body.multiples.oi.byCat.Politics.at(-1)).toBe(5000);
      const db2 = openDb(process.env.DASH_DB as string);
      try {
        db2
          .prepare(
            `INSERT INTO series_cat_1h (ts, category, subcategory, markets, events, vol24, liq, oi)
             VALUES (?, 'Politics', '', 1, 1, 0, 0, 9000)`,
          )
          .run(hour + 3600);
      } finally {
        db2.close();
      }
      vi.setSystemTime(Date.now() + 31_000);
      const again = await call();
      expect(again.body.multiples.oi.byCat.Politics.at(-1)).toBe(5000);
      vi.setSystemTime(Date.now() + 10 * 60_000);
      const later = await call();
      expect(later.body.multiples.oi.byCat.Politics.at(-1)).toBe(9000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("收 gzip 的请求拿到压过的字节,解开和不压的那份是同一份", async () => {
    for (let k = 1; k <= 30; k++) seed(k, `Cat ${k % 6}`);
    const plain = await call();
    const res = await GET(
      new Request("http://localhost/api/category", {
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
    // 钉在整点后一分钟再往后拨:小倍图按整点切小时网格、看板的 24 小时前对照点四舍五入到整点,
    // 用真时钟时,整点前 31 秒内(或半点前)开跑,拨过去内容就变了,ETag 跟着变(阶段 2 收尾验收时撞上过)。
    vi.setSystemTime(Math.floor(Date.now() / 3_600_000) * 3_600_000 + 60_000);
    try {
      seed(1, "Politics");
      const first = await call("?slug=politics");
      const etag = first.res.headers.get("etag");
      expect(etag).toMatch(/^W\/"/);
      vi.setSystemTime(Date.now() + 31_000);
      const again = await GET(
        new Request("http://localhost/api/category?slug=politics", {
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
