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

// 仓位总表的路由(/holdings 的「按仓位」视图):真库(临时文件)+ 真读取层,零上游。读取层的
// 口径在 lib/positionsBoard.test.ts;这里只锁路由自己的事:参数、形状、缓存头、60 秒的进程内
// 缓存、304、公开部署下的限流。路由有进程内缓存,所以每个用例换一个库、重新载入模块。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "positions-route-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  if (saved.publicReadonly === undefined) delete process.env.PUBLIC_READONLY;
  else process.env.PUBLIC_READONLY = saved.publicReadonly;
});

// 2026-11-11 12:00 UTC。
const T = Date.UTC(2026, 10, 11, 12, 0, 0);
const NOW = T / 1000;

let GET: typeof import("./route").GET;
let openDb: typeof import("../../../../lib/db").openDb;
let n = 0;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T);
  process.env.DASH_DB = join(dir, `t${n++}.sqlite`);
  delete process.env.PUBLIC_READONLY;
  vi.resetModules();
  ({ GET } = await import("./route"));
  ({ openDb } = await import("../../../../lib/db"));
});
afterEach(() => {
  vi.useRealTimers();
});

const call = async (query = "", headers: Record<string, string> = {}) => {
  const res = await GET(
    new Request(`http://localhost/api/holdings/positions${query}`, {
      headers,
    }),
  );
  return {
    res,
    body: (res.status === 304 ? null : await res.json()) as Record<string, any>,
  };
};

const W = (k: number) => `0xab${k.toString(16).padStart(38, "0")}`;
const CID = (k: number) => `0x${k.toString(16).padStart(64, "0")}`;

/** 钱包 w 在市场 m 的 Yes 一边,现值 usd(成本是它的八成),快照时刻 at。 */
function seed(rows: { w: number; m: number; usd: number; at?: number }[]) {
  const db = openDb(process.env.DASH_DB as string);
  try {
    const ins = db.prepare(
      `INSERT OR REPLACE INTO smart_positions (wallet, condition_id, outcome_index, outcome, title, slug, event_slug, size, cost_usd, cur_price, value_usd, first_entry_at, fetched_at)
       VALUES (?, ?, 0, 'Yes', ?, ?, ?, ?, ?, 0.5, ?, ?, ?)`,
    );
    for (const r of rows) {
      const at = r.at ?? NOW - 600;
      ins.run(
        W(r.w),
        CID(r.m),
        `Market ${r.m}?`,
        `m-${r.m}`,
        `e-${r.m}`,
        r.usd * 2,
        r.usd * 0.8,
        r.usd,
        at - 86_400,
        at,
      );
    }
  } finally {
    db.close();
  }
}

describe("GET /api/holdings/positions", () => {
  it("还没拍过快照:空的,不是错误;带可公开缓存 60 秒的头;默认那一档", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(body).toEqual({
      snapshotAt: null,
      stale: false,
      run: null,
      minUsd: 10_000,
      total: 0,
      markets: [],
      wallets: [],
      positions: [],
    });
  });

  it("金额下限不是那几档答 400", async () => {
    for (const q of ["?min=5", "?min=", "?min=abc", "?min=10000.5"]) {
      const { res, body } = await call(q);
      expect(res.status).toBe(400);
      expect(body.error).toBe("bad min");
    }
  });

  it("每一档列过了下限的仓,金额大的在前", async () => {
    seed([
      { w: 1, m: 1, usd: 120_000 },
      { w: 2, m: 1, usd: 20_000 },
      { w: 2, m: 2, usd: 3_000 },
    ]);
    const def = (await call()).body;
    expect(def).toMatchObject({
      minUsd: 10_000,
      total: 2,
      snapshotAt: NOW - 600,
    });
    expect(
      def.positions.map((p: any) => [
        def.wallets[p.w].address,
        def.markets[p.m].conditionId,
        p.valueUsd,
      ]),
    ).toEqual([
      [W(1), CID(1), 120_000],
      [W(2), CID(1), 20_000],
    ]);
    expect((await call("?min=1000")).body.total).toBe(3);
    expect((await call("?min=100000")).body.total).toBe(1);
  });

  it("60 秒内用缓存;过了再读库", async () => {
    seed([{ w: 1, m: 1, usd: 20_000 }]);
    expect((await call()).body.total).toBe(1);
    seed([{ w: 2, m: 2, usd: 20_000 }]);
    expect((await call()).body.total).toBe(1);
    // 别的一档各缓存各的。
    expect((await call("?min=1000")).body.total).toBe(2);
    vi.setSystemTime(T + 61_000);
    expect((await call()).body.total).toBe(2);
  });

  it("内容没变:同一个 ETag,答 304", async () => {
    seed([{ w: 1, m: 1, usd: 20_000 }]);
    const first = await call();
    const etag = first.res.headers.get("etag");
    expect(etag).toMatch(/^W\/"/);
    const again = await call("", { "if-none-match": etag as string });
    expect(again.res.status).toBe(304);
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
