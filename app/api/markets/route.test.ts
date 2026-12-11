import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { gunzipSync } from "zlib";

// 全市场总表路由:真库(临时文件)+ 真读取层,零上游。读取层的口径在
// lib/marketsBoard.test.ts;这里只锁路由自己的事:形状、缓存头、30 秒的进程内缓存、
// gzip 与 304、公开部署下的限流。路由有进程内缓存,所以每个用例换一个库、重新载入模块。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "markets-route-"));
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
    new Request(`http://localhost/api/markets${query}`, { headers }),
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

const cid = (k: number): string => "0x" + k.toString(16).padStart(64, "0");

function seed(k: number, vol24: number): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    const now = Math.floor(Date.now() / 1000);
    db.prepare(
      `INSERT INTO series_market (id, condition_id, slug, title, first_seen, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(k, cid(k), `m-${k}`, `Market ${k}?`, now - 86_400, now);
    db.prepare(
      `INSERT INTO market_latest (condition_id, market_id, rank, seen_at, slug, title, price, vol24)
       VALUES (?, ?, ?, ?, ?, ?, 0.4, ?)`,
    ).run(cid(k), k, k, now - 30, `m-${k}`, `Market ${k}?`, vol24);
  } finally {
    db.close();
  }
}

describe("GET /api/markets", () => {
  it("新库:空表,不是错误", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      asOf: null,
      stale: false,
      partial: false,
      rows: [],
    });
  });

  it("有快照:行按排名给出,带可公开缓存 30 秒的头", async () => {
    seed(2, 5000);
    seed(1, 90_000);
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=30");
    expect(
      body.rows.map((r: { conditionId: string }) => r.conditionId),
    ).toEqual([cid(1), cid(2)]);
    expect(body.rows[0]).toMatchObject({
      marketId: 1,
      title: "Market 1?",
      price: 0.4,
      vol24: 90_000,
      oi: null,
      flowNet: null,
      smart: null,
      spark: null,
    });
    expect(typeof body.asOf).toBe("number");
    expect(typeof body.sparkStart).toBe("number");
  });

  it("30 秒内的第二次请求用缓存,不重新读库", async () => {
    seed(1, 90_000);
    const first = await call();
    seed(2, 5000);
    const second = await call();
    expect(first.body.rows).toHaveLength(1);
    expect(second.body.rows).toHaveLength(1);
  });

  it("win 和 min:大单净流看多久、多少钱起,结果里写着这一次看的是什么", async () => {
    seed(1, 90_000);
    expect((await call()).body).toMatchObject({
      flowWindowHours: 24,
      flowMinUsd: 2000,
    });
    expect((await call({}, "?win=7d&min=50000")).body).toMatchObject({
      flowWindowHours: 168,
      flowMinUsd: 50_000,
    });
    expect((await call({}, "?win=1h")).body).toMatchObject({
      flowWindowHours: 1,
      flowMinUsd: 2000,
    });
    expect((await call({}, "?min=10000")).body).toMatchObject({
      flowWindowHours: 24,
      flowMinUsd: 10_000,
    });
    // 默认值写出来和不写是同一份;别的参数(品类、自选是页面里筛的)不看。
    expect(
      (await call({}, "?win=24h&min=2000&cat=Sports&watch=1")).body,
    ).toMatchObject({ flowWindowHours: 24, flowMinUsd: 2000 });
  });

  it("每一组 win × min 各缓存各的", async () => {
    seed(1, 90_000);
    expect((await call()).body.rows).toHaveLength(1);
    seed(2, 5000);
    // 没问过的那一组:现读,看得到新的一行;问过的那一组还是缓存里的。
    expect((await call({}, "?win=4h")).body.rows).toHaveLength(2);
    expect((await call()).body.rows).toHaveLength(1);
    expect((await call({}, "?win=24h&min=2000")).body.rows).toHaveLength(1);
  });

  it("win 和 min 认不出来答 400,不悄悄换成默认值", async () => {
    for (const q of [
      "?win=2h",
      "?win=",
      "?win=5m",
      "?min=5000",
      "?min=abc",
      "?min=",
      "?win=4h&min=1",
    ]) {
      const { res, body } = await call({}, q);
      expect(res.status, q).toBe(400);
      expect(body).toEqual({ error: "bad win or min" });
    }
  });

  it("收 gzip 的请求拿到压过的字节,解开和不压的那份是同一份", async () => {
    for (let k = 1; k <= 40; k++) seed(k, 100_000 / k);
    const plain = await call();
    const res = await GET(
      new Request("http://localhost/api/markets", {
        headers: { "accept-encoding": "gzip, deflate, br" },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-encoding")).toBe("gzip");
    expect(res.headers.get("vary")).toBe("Accept-Encoding");
    expect(res.headers.get("cache-control")).toBe("public, max-age=30");
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(res.headers.get("content-length")).toBe(String(bytes.length));
    expect(JSON.parse(gunzipSync(bytes).toString("utf8"))).toEqual(plain.body);
    expect(bytes.length).toBeLessThan(
      Number(plain.res.headers.get("content-length")) / 3,
    );
  });

  it("带着上一份的 ETag 再来:内容没变答 304,没有正文", async () => {
    seed(1, 90_000);
    const first = await call();
    const etag = first.res.headers.get("etag");
    expect(etag).toMatch(/^W\/"/);
    const again = await GET(
      new Request("http://localhost/api/markets", {
        headers: { "if-none-match": etag as string },
      }),
    );
    expect(again.status).toBe(304);
    expect(again.headers.get("etag")).toBe(etag);
    expect(await again.text()).toBe("");
  });

  it("ETag 不看生成时刻:隔一会儿重算,内容没变还是同一个;表变了才换", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 钉在整点后一分钟再往后拨:看板按整点取 24 小时前的对照点,用真时钟时整点前 31 秒内开跑,拨过去
    // 内容就变了,ETag 跟着变(2026-12-11 CI 在 18:00 前撞上过;和 /api/category 那个用例同一个坑)。
    vi.setSystemTime(Math.floor(Date.now() / 3_600_000) * 3_600_000 + 60_000);
    try {
      seed(1, 90_000);
      const first = await call();
      // 过了 30 秒的缓存:重新读库,nowSec 变了,行没变。
      vi.setSystemTime(Date.now() + 31_000);
      const second = await call();
      expect(second.body.nowSec).toBeGreaterThan(first.body.nowSec);
      expect(second.res.headers.get("etag")).toBe(
        first.res.headers.get("etag"),
      );
      seed(2, 5000);
      vi.setSystemTime(Date.now() + 31_000);
      const third = await call();
      expect(third.body.rows).toHaveLength(2);
      expect(third.res.headers.get("etag")).not.toBe(
        first.res.headers.get("etag"),
      );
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
