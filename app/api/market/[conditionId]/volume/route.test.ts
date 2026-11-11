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

// 市场卡 09 段的站内路由:真库(临时文件)+ 真读取层,零上游。读取层的口径在
// lib/volumeHistory.test.ts;这里只锁路由自己的事:坏 id、大写 id、形状、缓存头、10 分钟的
// 进程内缓存、公开部署下的限流。路由有进程内缓存,所以每个用例换一个库、重新载入模块。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "market-volume-route-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  if (saved.publicReadonly === undefined) delete process.env.PUBLIC_READONLY;
  else process.env.PUBLIC_READONLY = saved.publicReadonly;
});

const T = Date.UTC(2026, 10, 11, 12, 0, 0);
const CID = `0x${"ab".repeat(32)}`;
const OTHER = `0x${"cd".repeat(32)}`;
const start = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 1000;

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

async function call(conditionId: string, headers: Record<string, string> = {}) {
  const res = await GET(
    new Request(`http://localhost/api/market/${conditionId}/volume`, {
      headers,
    }),
    { params: Promise.resolve({ conditionId }) },
  );
  return { res, body: (await res.json()) as Record<string, any> };
}

/** conditionId 在 day 那天单笔 ≥ $2k 的成交 usd(都算 $2k–10k)。 */
function seed(rows: { day: string; cid: string; usd: number }[]): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    const ins = db.prepare(
      `INSERT INTO market_daily
         (day, condition_id, title, slug, event_slug, trades, volume_usd, wallet_count,
          small_usd, whale_usd, covered_from_sec, truncated, max_fill_usd)
       VALUES (?, ?, 'Market?', 'm', 'e', 2, ?, 1, ?, 0, ?, 0, ?)`,
    );
    for (const r of rows)
      ins.run(r.day, r.cid, r.usd, r.usd, start(r.day), r.usd);
  } finally {
    db.close();
  }
}

describe("GET /api/market/[conditionId]/volume", () => {
  it("坏 id 400", async () => {
    const { res, body } = await call("0x12");
    expect(res.status).toBe(400);
    expect(body.error).toBe("bad conditionId");
  });

  it("从这个市场第一次有成交的那天起;大写的 id 也认;可缓存 5 分钟", async () => {
    seed([
      { day: "2026-11-01", cid: OTHER, usd: 9_000 },
      { day: "2026-11-02", cid: CID, usd: 4_000 },
      { day: "2026-11-03", cid: OTHER, usd: 9_000 },
      { day: "2026-11-04", cid: CID, usd: 6_000 },
    ]);
    const { res, body } = await call(CID.toUpperCase().replace("0X", "0x"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
    expect(body).toMatchObject({
      scope: "market",
      first: "2026-11-01",
      last: "2026-11-04",
    });
    expect(
      body.days.map((d: { day: string; usd: number }) => [d.day, d.usd]),
    ).toEqual([
      ["2026-11-02", 4_000],
      ["2026-11-03", 0],
      ["2026-11-04", 6_000],
    ]);
    expect(body.days[0]).toMatchObject({
      fills: 2,
      wallets: 1,
      maxFill: 4_000,
    });
  });

  it("这个市场一次都没有:没有天,不是错误", async () => {
    seed([{ day: "2026-11-01", cid: OTHER, usd: 9_000 }]);
    const { res, body } = await call(CID);
    expect(res.status).toBe(200);
    expect(body).toEqual({
      scope: "market",
      first: "2026-11-01",
      last: "2026-11-01",
      days: [],
    });
  });

  it("10 分钟内用缓存;过了再读库", async () => {
    seed([{ day: "2026-11-01", cid: CID, usd: 4_000 }]);
    expect((await call(CID)).body.days).toHaveLength(1);
    seed([{ day: "2026-11-02", cid: CID, usd: 5_000 }]);
    expect((await call(CID)).body.days).toHaveLength(1);
    vi.setSystemTime(T + 10 * 60_000 + 1_000);
    expect((await call(CID)).body.days).toHaveLength(2);
  });

  it("公开部署:没登录的同一个来源一分钟超过 30 次(60 的一半)就 429,别的来源照常", async () => {
    process.env.PUBLIC_READONLY = "1";
    const ip = { "x-forwarded-for": "203.0.113.7" };
    for (let i = 0; i < 30; i++) {
      expect((await call(CID, ip)).res.status).toBe(200);
    }
    expect((await call(CID, ip)).res.status).toBe(429);
    expect(
      (await call(CID, { "x-forwarded-for": "203.0.113.8" })).res.status,
    ).toBe(200);
  });
});
