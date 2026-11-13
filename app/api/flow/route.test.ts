import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { gunzipSync } from "zlib";

// 资金流向页的路由:真库(临时文件)+ 真读取层,零上游。读取层的口径在 lib/flowBoard.test.ts;
// 这里只锁路由自己的事:参数、形状、缓存头、30 秒的进程内缓存(按参数各一份)、gzip 与
// 304、公开部署下的限流。路由有进程内缓存,所以每个用例换一个库、重新载入模块。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "flow-route-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  if (saved.publicReadonly === undefined) delete process.env.PUBLIC_READONLY;
  else process.env.PUBLIC_READONLY = saved.publicReadonly;
});

// 2026-11-11 14:20:00 UTC:13 点那一小时读全了。
const T = Date.UTC(2026, 10, 11, 14, 20, 0);
const NOW = T / 1000;
const H13 = Date.UTC(2026, 10, 11, 13, 0, 0) / 1000;

let GET: typeof import("./route").GET;
let openDb: typeof import("../../../lib/db").openDb;
let n = 0;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T);
  process.env.DASH_DB = join(dir, `t${n++}.sqlite`);
  delete process.env.PUBLIC_READONLY;
  vi.resetModules();
  ({ GET } = await import("./route"));
  ({ openDb } = await import("../../../lib/db"));
});
afterEach(() => {
  vi.useRealTimers();
});

const call = async (query = "", headers: Record<string, string> = {}) => {
  const res = await GET(
    new Request(`http://localhost/api/flow${query}`, { headers }),
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

const cid = (k: number): string => "0x" + k.toString(16).padStart(64, "0");

/** 市场 k 在 13 点那一小时有一笔 1 档、一笔 2 档的买入;全站那一小时的合计跟着加。 */
function seed(k: number): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    db.prepare(
      `INSERT OR IGNORE INTO series_market (id, condition_id, first_seen, updated_at)
       VALUES (?, ?, 0, 0)`,
    ).run(k, cid(k));
    db.prepare(
      `INSERT INTO market_latest (condition_id, market_id, rank, seen_at, title, event_slug,
         outcome0, outcome1, price)
       VALUES (?, ?, ?, ?, ?, ?, 'Yes', 'No', 0.5)`,
    ).run(cid(k), k, k, NOW - 30, `Market ${k}?`, `event-${k}`);
    const ins = db.prepare(
      `INSERT INTO series_flow_1h (ts, market_id, bucket, buy0, sell0, buy1, sell1, n)
       VALUES (?, ?, ?, ?, 0, 0, 0, 1)`,
    );
    ins.run(H13, k, 1, 3_000);
    ins.run(H13, k, 2, 20_000);
    db.prepare(
      `INSERT INTO series_flow_hour (ts, through, fills, usd, updated_at,
         fills_10k, usd_10k, fills_50k, usd_50k, buy, buy_10k, buy_50k,
         smart_fills, smart_usd, smart_buy, fresh_fills, fresh_usd, fresh_buy)
       VALUES (?, ?, 2, 23000, ?, 1, 20000, 0, 0, 23000, 20000, 0, 0, 0, 0, 0, 0, 0)
       ON CONFLICT (ts) DO UPDATE SET fills = fills + 2, usd = usd + 23000,
         fills_10k = fills_10k + 1, usd_10k = usd_10k + 20000,
         buy = buy + 23000, buy_10k = buy_10k + 20000`,
    ).run(H13, H13 + 3600, H13 + 4200);
  } finally {
    db.close();
  }
}

describe("GET /api/flow", () => {
  it("新库:空的,不是错误", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      nowSec: NOW,
      windowHours: 24,
      minUsd: 2000,
      end: null,
      stale: false,
      since: null,
      site: null,
      hourly: null,
      daily: null,
      markets: [],
      cats: null,
    });
  });

  it("认不出来的时间窗或最小金额答 400", async () => {
    expect((await call("?win=2h")).res.status).toBe(400);
    expect((await call("?min=5000")).res.status).toBe(400);
  });

  it("有数:全站合计和市场按参数算;带可公开缓存 30 秒的头", async () => {
    seed(1);
    seed(2);
    const { res, body } = await call("?win=1h&min=10000");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=30");
    expect(body.windowHours).toBe(1);
    expect(body.minUsd).toBe(10_000);
    expect(body.site.whale).toEqual({ buy: 40_000, sell: 0, fills: 2 });
    expect(
      body.markets.map((m: { conditionId: string }) => m.conditionId),
    ).toEqual([cid(1), cid(2)]);
    expect(body.markets[0].whale).toEqual([20_000, 0, 0, 0, 1]);
    // 页尾按品类的每天净流:跟着最小金额,不跟时间窗;这两个市场的事件没有品类,都在「其他」。
    expect(body.cats).toMatchObject({
      minUsd: 10_000,
      keys: [null],
      t0: Date.UTC(2026, 10, 11) / 1000,
      net: [[40_000]],
      hours: [1],
      end: H13 + 3600,
    });
  });

  it("30 秒内同一组参数用缓存;换一组参数是另一份", async () => {
    seed(1);
    const first = await call();
    seed(2);
    const second = await call("?cat=Sports&watch=1");
    expect(first.body.markets).toHaveLength(1);
    expect(second.body.markets).toHaveLength(1);
    const other = await call("?min=10000");
    expect(other.body.markets).toHaveLength(2);
  });

  it("收 gzip 的请求拿到压过的字节,解开和不压的那份是同一份", async () => {
    for (let k = 1; k <= 40; k++) seed(k);
    const plain = await call();
    const res = await GET(
      new Request("http://localhost/api/flow", {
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
    seed(1);
    const first = await call();
    const etag = first.res.headers.get("etag");
    expect(etag).toMatch(/^W\/"/);
    vi.setSystemTime(T + 31_000);
    const again = await GET(
      new Request("http://localhost/api/flow", {
        headers: { "if-none-match": etag as string },
      }),
    );
    expect(again.status).toBe(304);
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
