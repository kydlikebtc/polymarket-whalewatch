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

const call = async (headers: Record<string, string> = {}, query = "") => {
  const res = await GET(
    new Request(`http://localhost/api/overview${query}`, { headers }),
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

const cid = (k: number): string => "0x" + k.toString(16).padStart(64, "0");

function seed(
  k: number,
  vol24: number,
  ch1h = 0.04,
  category: string | null = "Politics",
): void {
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
       VALUES (?, ?, ?, ?, ?, ?, ?, 0.4, ?, ?, ?)`,
    ).run(
      cid(k),
      k,
      k,
      now - 30,
      `m-${k}`,
      `Market ${k}?`,
      category,
      ch1h,
      vol24,
      now + 7200,
    );
  } finally {
    db.close();
  }
}

const topOf = (body: Record<string, any>): string[] =>
  body.top.map((r: { conditionId: string }) => r.conditionId);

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
      surge: null,
      categories: { refAt: null, rows: [] },
      top: [],
      cat: null,
      flowWindowHours: 24,
      flowMinUsd: 2000,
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
        week: null,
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

  it("cat:榜单、日历、总表预览只列这个品类的;指标条和品类分布还是全站", async () => {
    seed(1, 90_000, 0.04, "Politics");
    seed(2, 80_000, -0.09, "Sports");
    seed(3, 70_000, 0.02, null);
    const all = (await call()).body;
    expect(all.cat).toBeNull();
    expect(topOf(all)).toEqual([cid(1), cid(2), cid(3)]);
    const sports = (await call({}, "?cat=Sports")).body;
    expect(sports.cat).toBe("Sports");
    expect(sports.markets).toBe(1);
    expect(topOf(sports)).toEqual([cid(2)]);
    expect(
      sports.movers["1h"].map((m: { conditionId: string }) => m.conditionId),
    ).toEqual([cid(2)]);
    expect(sports.calendar.items).toHaveLength(1);
    expect(sports.ending).toEqual({ markets: 1, events: 1 });
    expect(sports.kpi).toEqual(all.kpi);
    expect(sports.categories).toEqual(all.categories);
    expect(topOf((await call({}, "?cat=other")).body)).toEqual([cid(3)]);
    // 没有的品类是几张空榜,不是 400:品类名是上游给的,本站没有一份名单可对。
    const none = await call({}, "?cat=Nope");
    expect(none.res.status).toBe(200);
    expect(none.body).toMatchObject({ cat: "Nope", markets: 0, top: [] });
    // 不带、空的、all 都是全部品类。
    for (const q of ["?cat=", "?cat=all", "?cat=%20"]) {
      const { body } = await call({}, q);
      expect(body.cat, q).toBeNull();
      expect(topOf(body), q).toHaveLength(3);
    }
  });

  it("win 和 min:总表预览的大单净流看多久、多少钱起", async () => {
    seed(1, 90_000);
    expect((await call({}, "?win=7d&min=50000")).body).toMatchObject({
      flowWindowHours: 168,
      flowMinUsd: 50_000,
    });
    expect((await call({}, "?win=4h&cat=Politics")).body).toMatchObject({
      flowWindowHours: 4,
      flowMinUsd: 2000,
      cat: "Politics",
    });
  });

  it("win 和 min 认不出来答 400,不悄悄换成默认值", async () => {
    for (const q of [
      "?win=2h",
      "?win=",
      "?min=5000",
      "?min=abc",
      "?min=",
      "?cat=Sports&win=30m",
    ]) {
      const { res, body } = await call({}, q);
      expect(res.status, q).toBe(400);
      expect(body).toEqual({ error: "bad win or min" });
    }
  });

  it("换品类不重新读库:同一个 30 秒里各个品类排的是同一份读数", async () => {
    seed(1, 90_000, 0.04, "Politics");
    expect(topOf((await call()).body)).toEqual([cid(1)]);
    seed(2, 80_000, -0.09, "Sports");
    // 读库的那一份还在缓存里:新来的 Sports 市场这 30 秒里哪个品类都看不到。
    expect(topOf((await call({}, "?cat=Sports")).body)).toEqual([]);
    expect(topOf((await call({}, "?cat=Politics")).body)).toEqual([cid(1)]);
    // 换一组 win × min 才会重新读库。
    expect(topOf((await call({}, "?cat=Sports&win=4h")).body)).toEqual([
      cid(2),
    ]);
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
    // 定在一个整点小时的中间:指标条下面小走势的横轴按整点走,跨了整点内容本来就该变。
    vi.setSystemTime(Date.UTC(2026, 10, 13, 12, 10, 0));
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
