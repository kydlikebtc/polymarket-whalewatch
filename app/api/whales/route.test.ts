import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { gunzipSync } from "zlib";

// 鲸鱼排行路由:真库(临时文件)+ 真读取层,零上游。读取层的口径在 lib/whalesBoard.test.ts;
// 这里只锁路由自己的事:形状、缓存头、30 秒的进程内缓存、gzip 与 304、公开部署下的限流。
// 路由有进程内缓存,所以每个用例换一个库、重新载入模块。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "whales-route-"));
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
    new Request(`http://localhost/api/whales${query}`, { headers }),
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

const addr = (k: number): string => "0x" + k.toString(16).padStart(40, "0");

/** 池子里的一个钱包,和它在周榜上的一行。 */
function seedWallet(k: number, score: number): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    const now = Math.floor(Date.now() / 1000);
    db.prepare(
      `INSERT INTO smart_wallets (address, score, realized_pnl, win_rate, roi, is_whitelist, updated_at, source)
       VALUES (?, ?, ?, 0.6, 0.2, 0, ?, 'leaderboard')`,
    ).run(addr(k), score, 1000 * k, now - 600);
    db.prepare(
      `INSERT INTO official_board (period, rank, wallet, name, pnl, volume, read_at)
       VALUES ('week', ?, ?, ?, ?, 1000, ?)`,
    ).run(k, addr(k), `Whale ${k}`, 50_000 / k, now - 300);
  } finally {
    db.close();
  }
}

describe("GET /api/whales", () => {
  it("新库:空表,不是错误", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      pool: [],
      boards: {
        day: { rows: [], readAt: null, stale: false },
        week: { rows: [], readAt: null, stale: false },
        month: { rows: [], readAt: null, stale: false },
        all: { rows: [], readAt: null, stale: false },
      },
      holdingsAt: null,
      holdingsStale: false,
      boardsOkAt: null,
    });
    expect(typeof body.nowSec).toBe("number");
  });

  it("有数:池子按评分从高到低,周榜按名次;带可公开缓存 30 秒的头", async () => {
    seedWallet(1, 65);
    seedWallet(2, 90);
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=30");
    expect(body.pool.map((r: { address: string }) => r.address)).toEqual([
      addr(2),
      addr(1),
    ]);
    expect(body.pool[0]).toMatchObject({
      name: "Whale 2",
      score: 90,
      ranks: { week: 2 },
    });
    expect(
      body.boards.week.rows.map((r: { rank: number; status: string }) => [
        r.rank,
        r.status,
      ]),
    ).toEqual([
      [1, "pool"],
      [2, "pool"],
    ]);
  });

  it("30 秒内的第二次请求用缓存,不重新读库;参数不看", async () => {
    seedWallet(1, 70);
    const first = await call();
    seedWallet(2, 80);
    const second = await call({}, "?v=week&cat=sports&q=whale");
    expect(first.body.pool).toHaveLength(1);
    expect(second.body.pool).toHaveLength(1);
  });

  it("收 gzip 的请求拿到压过的字节,解开和不压的那份是同一份", async () => {
    for (let k = 1; k <= 40; k++) seedWallet(k, 50 + k);
    const plain = await call();
    const res = await GET(
      new Request("http://localhost/api/whales", {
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
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      seedWallet(1, 70);
      const first = await call();
      const etag = first.res.headers.get("etag");
      expect(etag).toMatch(/^W\/"/);
      vi.setSystemTime(Date.now() + 31_000);
      const again = await GET(
        new Request("http://localhost/api/whales", {
          headers: { "if-none-match": etag as string },
        }),
      );
      expect(again.status).toBe(304);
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
    expect((await call(ip)).res.status).toBe(429);
    expect((await call({ "x-forwarded-for": "203.0.113.8" })).res.status).toBe(
      200,
    );
  });
});
