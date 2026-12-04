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

// 资金流向页路由的 basis 参数(拆单聚合 S24,P22 验收 5 的这一半;读取层的口径在
// lib/flowReaders.order.test.ts):不带和 fill 逐字节一样、没有 order;order 多给一块;认不出来
// 答 400;按合单另缓存一份。路由有进程内缓存,所以每个用例换一个库、重新载入模块。
const saved = { dashDb: process.env.DASH_DB };
const dir = mkdtempSync(join(tmpdir(), "flow-basis-"));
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
  const res = await GET(new Request(`http://localhost/api/flow${query}`));
  const text = await res.text();
  return { res, text, body: JSON.parse(text) as Record<string, any> };
};

/** 13 点:逐笔四笔 $30k 买入;按合单一张 $120k(ordUsd 是 null = 这一小时没按合单分)。 */
function seed(ordUsd: number | null = 120_000): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    const o = ordUsd;
    db.prepare(
      `INSERT INTO series_flow_hour (ts, through, fills, usd, updated_at,
         fills_10k, usd_10k, fills_50k, usd_50k, fills_100k, usd_100k, fills_1m, usd_1m,
         buy, buy_10k, buy_50k, smart_fills, smart_usd, smart_buy,
         fresh_fills, fresh_usd, fresh_buy,
         ord_n, ord_usd, ord_n_10k, ord_usd_10k, ord_n_50k, ord_usd_50k,
         ord_n_100k, ord_usd_100k, ord_n_1m, ord_usd_1m, ord_buy, ord_buy_10k, ord_buy_50k)
       VALUES (?, ?, 4, 120000, ?, 4, 120000, 0, 0, 0, 0, 0, 0,
               120000, 120000, 0, 0, 0, 0, 0, 0, 0,
               ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`,
    ).run(
      H13,
      H13 + 3600,
      H13 + 4200,
      ...(o == null ? Array(11).fill(null) : [1, o, 1, o, 1, o, 1, o, o, o, o]),
    );
  } finally {
    db.close();
  }
}

describe("GET /api/flow 的 basis", () => {
  it("认不出来答 400,不悄悄换成默认", async () => {
    for (const bad of ["", "orders", "Order", "fills"]) {
      const { res, body } = await call(`?basis=${bad}`);
      expect(res.status).toBe(400);
      expect(body).toEqual({ error: "bad basis" });
    }
    // 时间窗、最小金额先验,错的还是原来那一句。
    expect((await call("?win=2h&basis=order")).body).toEqual({
      error: "bad win or min",
    });
  });

  it("不带和 basis=fill 逐字节一样,都没有 order", async () => {
    seed();
    const plain = await call("?win=1h&min=50000");
    const fill = await call("?win=1h&min=50000&basis=fill");
    expect(fill.text).toBe(plain.text);
    expect("order" in plain.body).toBe(false);
    expect(fill.res.headers.get("etag")).toBe(plain.res.headers.get("etag"));
  });

  it("basis=order 多给一块 order,别的不动;按合单另缓存一份", async () => {
    seed();
    // 先拉按单笔的那一份进缓存,再拉按合单的:不能拿到缓存里没有 order 的那一份。
    const plain = await call("?win=1h&min=50000");
    const { res, body } = await call("?win=1h&min=50000&basis=order");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=30");
    expect(res.headers.get("etag")).not.toBe(plain.res.headers.get("etag"));
    const { order, ...rest } = body;
    expect(rest).toEqual(plain.body);
    // 验收 3:四笔各 $30k,按单笔不进 5 万线,按合单一张 $120k 进。
    expect(plain.body.site.whale).toEqual({ buy: 0, sell: 0, fills: 0 });
    expect(order).toMatchObject({
      rule: { gapSec: 120, maxSpanSec: 600 },
      since: H13,
      site: {
        hours: 1,
        read: 1,
        before: 0,
        missing: 0,
        whale: { buy: 120_000, sell: 0, fills: 1 },
      },
    });
    expect(order.hourly.t0).toBe(plain.body.hourly.t0);
  });

  it("这一小时没按合单分:按合单的那一份算 before,不当 0", async () => {
    seed(null);
    const { body } = await call("?win=1h&basis=order");
    expect(body.order.since).toBeNull();
    expect(body.order.site).toMatchObject({ read: 0, before: 1, missing: 0 });
    expect(body.site.read).toBe(1);
  });
});
