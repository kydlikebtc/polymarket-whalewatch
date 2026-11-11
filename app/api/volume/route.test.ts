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
import { CATEGORY_SLUG_MAX_LEN } from "../../../lib/categoryRules";

// 成交额历史(全站、一个品类)的路由:真库(临时文件)+ 真读取层,零上游。读取层的口径在
// lib/volumeHistory.test.ts;这里只锁路由自己的事:参数、形状、缓存头、10 分钟的进程内缓存、
// 304、公开部署下的限流。路由有进程内缓存,所以每个用例换一个库、重新载入模块。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "volume-route-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  if (saved.publicReadonly === undefined) delete process.env.PUBLIC_READONLY;
  else process.env.PUBLIC_READONLY = saved.publicReadonly;
});

// 2026-11-11 12:00 UTC。
const T = Date.UTC(2026, 10, 11, 12, 0, 0);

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
    new Request(`http://localhost/api/volume${query}`, { headers }),
  );
  return {
    res,
    body: (res.status === 304 ? null : await res.json()) as Record<string, any>,
  };
};

const cid = (k: number): string => "0x" + k.toString(16).padStart(64, "0");
const start = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 1000;

/** 市场 k 在 day 那天单笔 ≥ $2k 的成交 usd(其中 small 是 $2k–10k、whale 是 ≥ $50k)。 */
function seed(
  rows: {
    day: string;
    k: number;
    usd: number;
    small?: number;
    whale?: number;
  }[],
  cats: Record<string, string | null> = {},
): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    for (const [event, category] of Object.entries(cats)) {
      db.prepare(
        "INSERT OR REPLACE INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, NULL, 0)",
      ).run(event, category);
    }
    const ins = db.prepare(
      `INSERT INTO market_daily
         (day, condition_id, title, slug, event_slug, trades, volume_usd, wallet_count,
          small_usd, whale_usd, covered_from_sec, truncated, max_fill_usd)
       VALUES (?, ?, ?, ?, ?, 4, ?, 2, ?, ?, ?, 0, NULL)`,
    );
    for (const r of rows) {
      ins.run(
        r.day,
        cid(r.k),
        `Market ${r.k}?`,
        `m-${r.k}`,
        `e-${r.k}`,
        r.usd,
        r.small ?? 0,
        r.whale ?? 0,
        start(r.day),
      );
    }
  } finally {
    db.close();
  }
}

describe("GET /api/volume", () => {
  it("新库:一天都没有,不是错误;带可公开缓存 5 分钟的头", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
    expect(body).toEqual({ scope: "site", first: null, last: null, days: [] });
  });

  it("空的、太长的品类答 400", async () => {
    expect((await call("?cat=")).res.status).toBe(400);
    expect((await call("?cat=%20")).res.status).toBe(400);
    const long = await call(`?cat=${"x".repeat(CATEGORY_SLUG_MAX_LEN + 1)}`);
    expect(long.res.status).toBe(400);
    expect(long.body.error).toBe("bad cat");
  });

  it("不带品类是全站;带了是那个品类,和全站同一组天;没有这个品类是空的", async () => {
    seed(
      [
        { day: "2026-11-01", k: 1, usd: 100_000, small: 10_000, whale: 60_000 },
        { day: "2026-11-01", k: 2, usd: 20_000, small: 20_000 },
        { day: "2026-11-03", k: 2, usd: 30_000, small: 30_000 },
      ],
      { "e-1": "Politics", "e-2": "Sports" },
    );
    const site = (await call()).body;
    expect(site.scope).toBe("site");
    expect(site.days.map((d: { usd: number | null }) => d.usd)).toEqual([
      120_000,
      null,
      30_000,
    ]);
    const p = (await call("?cat=Politics")).body;
    expect(p).toMatchObject({
      scope: "category",
      category: "Politics",
      first: "2026-11-01",
      last: "2026-11-03",
    });
    expect(p.days.map((d: { usd: number | null }) => d.usd)).toEqual([
      100_000,
      null,
      0,
    ]);
    expect(p.days[0]).toMatchObject({
      small: 10_000,
      mid: 30_000,
      whale: 60_000,
    });
    expect((await call("?cat=crypto")).body).toEqual({
      scope: "category",
      first: "2026-11-01",
      last: "2026-11-03",
      category: null,
      days: [],
    });
  });

  it("10 分钟内用缓存;过了再读库", async () => {
    seed([{ day: "2026-11-01", k: 1, usd: 5_000, small: 5_000 }]);
    expect((await call()).body.last).toBe("2026-11-01");
    seed([{ day: "2026-11-02", k: 1, usd: 5_000, small: 5_000 }]);
    expect((await call()).body.last).toBe("2026-11-01");
    expect((await call("?cat=other")).body.last).toBe("2026-11-01");
    vi.setSystemTime(T + 10 * 60_000 + 1_000);
    expect((await call()).body.last).toBe("2026-11-02");
  });

  it("内容没变:同一个 ETag,答 304", async () => {
    seed([{ day: "2026-11-01", k: 1, usd: 5_000, small: 5_000 }]);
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
