import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// 市场卡 01 段 K 线的站内路由:真库(临时文件)+ 真读取层,零上游。读取层的口径在
// lib/marketKline.test.ts;这里只锁路由自己的事:坏 id、坏粒度、缺省粒度、缓存头、60 秒的
// 进程内缓存、公开部署下的限流。路由有进程内缓存,所以每个用例换一个库、重新载入模块。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "market-kline-route-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  if (saved.publicReadonly === undefined) delete process.env.PUBLIC_READONLY;
  else process.env.PUBLIC_READONLY = saved.publicReadonly;
});

const T = Date.UTC(2026, 10, 13, 10, 22, 0);
const H = Date.UTC(2026, 10, 13, 10, 0, 0) / 1000;
const CID = `0x${"ab".repeat(32)}`;

let GET: typeof import("./route").GET;
let openDb: typeof import("../../../../../lib/db").openDb;
let n = 0;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T);
  process.env.DASH_DB = join(dir, `t${n++}.sqlite`);
  delete process.env.PUBLIC_READONLY;
  vi.resetModules();
  ({ GET } = await import("./route"));
  ({ openDb } = await import("../../../../../lib/db"));
});
afterEach(() => {
  vi.useRealTimers();
});

async function call(
  conditionId: string,
  qs = "",
  headers: Record<string, string> = {},
) {
  const res = await GET(
    new Request(`http://localhost/api/market/${conditionId}/kline${qs}`, {
      headers,
    }),
    { params: Promise.resolve({ conditionId }) },
  );
  return { res, body: (await res.json()) as Record<string, any> };
}

/** 一个还在快照里的市场,最新一轮是 10:20,10:00 和 10:20 两个读数。 */
function seed(price = 5000): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    db.prepare(
      `INSERT OR IGNORE INTO series_market (id, condition_id, outcome0, outcome1, first_seen, updated_at)
       VALUES (1, ?, 'Yes', 'No', ?, ?)`,
    ).run(CID, H - 3600, H - 3600);
    db.prepare(
      `INSERT OR REPLACE INTO market_latest (condition_id, market_id, rank, seen_at, neg_risk)
       VALUES (?, 1, 1, ?, 1)`,
    ).run(CID, T / 1000 - 60);
    db.prepare(
      `INSERT OR REPLACE INTO series_sweep (ts, started_at, ms, pages, listed, stored, complete)
       VALUES (?, ?, 1, 1, 1, 1, 1)`,
    ).run(H + 1200, H + 1200);
    const five = db.prepare(
      "INSERT OR REPLACE INTO series_market_5m (ts, market_id, price, spread, liq, vol) VALUES (?, 1, ?, 100, 5000, ?)",
    );
    five.run(H, price, 1_000_000);
    five.run(H + 1200, price + 200, 1_010_000);
  } finally {
    db.close();
  }
}

describe("GET /api/market/[conditionId]/kline", () => {
  it("坏 id、认不出的粒度都是 400", async () => {
    expect((await call("0x12")).res.status).toBe(400);
    const { res, body } = await call(CID, "?interval=4h");
    expect(res.status).toBe(400);
    expect(body.error).toBe("bad interval");
  });

  it("缺省是小时线;可缓存 60 秒;负风险盘带着标记", async () => {
    seed();
    const { res, body } = await call(CID);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(body).toMatchObject({
      status: "ok",
      interval: "1h",
      live: true,
      negRisk: true,
      running: true,
      from: H - 3600,
      to: H + 3600,
    });
    expect(body.bars.at(-1)).toMatchObject({ ts: H, o: 0.5, c: 0.52, n: 2 });
  });

  it("5 分钟线;大写的 id 也认", async () => {
    seed();
    const { body } = await call(
      CID.toUpperCase().replace("0X", "0x"),
      "?interval=5m",
    );
    expect(body).toMatchObject({ interval: "5m", to: H + 1500 });
    // 10:15 没拍到:开收一样,成交不知道。
    expect(body.bars.at(-1)).toMatchObject({ o: 0.52, c: 0.52, vol: null });
  });

  it("没进过快照的市场:none,不是错误", async () => {
    const { res, body } = await call(CID, "?interval=1d");
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ status: "none", bars: [] });
  });

  it("60 秒内用缓存;过了再读库", async () => {
    seed(5000);
    expect((await call(CID)).body.bars.at(-1).c).toBe(0.52);
    seed(6000);
    expect((await call(CID)).body.bars.at(-1).c).toBe(0.52);
    vi.setSystemTime(T + 61_000);
    expect((await call(CID)).body.bars.at(-1).c).toBe(0.62);
  });

  it("公开部署:没登录的同一个来源一分钟超过 30 次(60 的一半)就 429", async () => {
    process.env.PUBLIC_READONLY = "1";
    const ip = { "x-forwarded-for": "203.0.113.7" };
    for (let i = 0; i < 30; i++) {
      expect((await call(CID, "", ip)).res.status).toBe(200);
    }
    expect((await call(CID, "", ip)).res.status).toBe(429);
  });
});
