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

// 鲸鱼排行页的路由(lib/whalesBoard.ts 的读数口径在它自己的测试里):这里锁 basis 参数
// (拆单聚合 S24,P22 验收 5 的这一半)。不带和 fill 逐字节一样、flow 里没有 order;order 在
// flow 里多给一块;认不出来答 400;按合单另缓存一份。路由有进程内缓存,所以每个用例换一个库、
// 重新载入模块。
const saved = { dashDb: process.env.DASH_DB };
const dir = mkdtempSync(join(tmpdir(), "whales-basis-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  if (saved.dashDb === undefined) delete process.env.DASH_DB;
  else process.env.DASH_DB = saved.dashDb;
});

// 2026-11-11 14:20:00 UTC:13 点那一小时读全了。
const T = Date.UTC(2026, 10, 11, 14, 20, 0);
const H13 = Date.UTC(2026, 10, 11, 13, 0, 0) / 1000;

let GET: typeof import("./route").GET;
let openDb: typeof import("../../../lib/db").openDb;
let n = 0;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T);
  process.env.DASH_DB = join(dir, `t${n++}.sqlite`);
  vi.resetModules();
  ({ GET } = await import("./route"));
  ({ openDb } = await import("../../../lib/db"));
});
afterEach(() => {
  vi.useRealTimers();
});

const call = async (query = "") => {
  const res = await GET(new Request(`http://localhost/api/whales${query}`));
  const text = await res.text();
  return { res, text, body: JSON.parse(text) as Record<string, any> };
};

/** 13 点:逐笔四笔 $30k 买入;按合单一张 $120k。 */
function seed(): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    db.prepare(
      `INSERT INTO series_flow_hour (ts, through, fills, usd, updated_at,
         fills_10k, usd_10k, fills_50k, usd_50k, fills_100k, usd_100k, fills_1m, usd_1m,
         ord_n, ord_usd, ord_n_10k, ord_usd_10k, ord_n_50k, ord_usd_50k,
         ord_n_100k, ord_usd_100k, ord_n_1m, ord_usd_1m, ord_buy, ord_buy_10k, ord_buy_50k)
       VALUES (?, ?, 4, 120000, ?, 4, 120000, 0, 0, 0, 0, 0, 0,
               1, 120000, 1, 120000, 1, 120000, 1, 120000, 0, 0,
               120000, 120000, 120000)`,
    ).run(H13, H13 + 3600, H13 + 4200);
  } finally {
    db.close();
  }
}

describe("GET /api/whales 的 basis", () => {
  it("认不出来答 400,不悄悄换成默认", async () => {
    for (const bad of ["", "orders", "ORDER"]) {
      const { res, body } = await call(`?basis=${bad}`);
      expect(res.status).toBe(400);
      expect(body).toEqual({ error: "bad basis" });
    }
  });

  it("不带和 basis=fill 逐字节一样,flow 里没有 order;别的参数照旧不看", async () => {
    seed();
    const plain = await call();
    expect(plain.res.status).toBe(200);
    expect("order" in plain.body.flow).toBe(false);
    expect((await call("?basis=fill")).text).toBe(plain.text);
    expect((await call("?v=boards&q=x")).text).toBe(plain.text);
  });

  it("basis=order 在 flow 里多给一块 order,别的不动;按合单另缓存一份", async () => {
    seed();
    const plain = await call();
    const { res, body } = await call("?basis=order");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=30");
    const { order, ...flow } = body.flow;
    expect(flow).toEqual(plain.body.flow);
    expect({ ...body, flow: null }).toEqual({ ...plain.body, flow: null });
    expect(order.rule).toEqual({ gapSec: 120, maxSpanSec: 600 });
    expect(order.since).toBe(H13);
    // 按单笔四笔在 $10k–50k;按合单一张在 $100k–1M。
    expect(flow.windows["1h"].tiers[1]).toEqual({ fills: 4, usd: 120_000 });
    expect(order.windows["1h"].tiers[3]).toEqual({ fills: 1, usd: 120_000 });
    expect(order.windows["1h"].total).toEqual({ fills: 1, usd: 120_000 });
  });
});
