import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { gunzipSync } from "zlib";

// 流动性奖励看板路由：真库（临时文件）+ 真读取层，零上游。读取层的口径在 lib/rewardsBoard.test.ts；这里只锁
// 路由自己的事：形状、min 参数、缓存头、60 秒的进程内缓存（按档分开）、gzip 与 304、公开部署下的限流；
// 外加市场卡那条接口的形状。路由有进程内缓存，所以每个用例换一个库、重新载入模块。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "rewards-route-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  if (saved.publicReadonly === undefined) delete process.env.PUBLIC_READONLY;
  else process.env.PUBLIC_READONLY = saved.publicReadonly;
});

let GET: typeof import("./route").GET;
let cardGET: typeof import("../market/[conditionId]/rewards/route").GET;
let openDb: typeof import("../../../lib/db").openDb;
let n = 0;
beforeEach(async () => {
  process.env.DASH_DB = join(dir, `t${n++}.sqlite`);
  delete process.env.PUBLIC_READONLY;
  vi.resetModules();
  ({ GET } = await import("./route"));
  ({ GET: cardGET } = await import("../market/[conditionId]/rewards/route"));
  ({ openDb } = await import("../../../lib/db"));
});

const call = async (headers: Record<string, string> = {}, query = "") => {
  const res = await GET(
    new Request(`http://localhost/api/rewards${query}`, { headers }),
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

const cid = (k: number): string => "0x" + k.toString(16).padStart(64, "0");

/** 一个有奖励的市场：每天 rate 美元。 */
function seed(k: number, rate: number): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    const now = Math.floor(Date.now() / 1000);
    db.prepare(
      `INSERT INTO rewards_latest (condition_id, question, rate, max_spread, min_size, token0, token1,
         rank, first_seen, seen_at)
       VALUES (?, ?, ?, 3.5, 200, ?, ?, ?, ?, ?)`,
    ).run(cid(k), `Market ${k}?`, rate, `${k}01`, `${k}02`, k, now, now);
  } finally {
    db.close();
  }
}

describe("GET /api/rewards", () => {
  it("新库：空表，不是错误", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      readAt: null,
      stale: true,
      min: 10,
      markets: 0,
      matched: 0,
      estimate: false,
      check: null,
      rows: [],
    });
    expect(typeof body.nowSec).toBe("number");
  });

  it("按 min 那一档筛，认不出的档回到默认；带可公开缓存 60 秒的头", async () => {
    seed(1, 300);
    seed(2, 40);
    seed(3, 5);
    const { res, body } = await call();
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(body.rows.map((r: { rate: number }) => r.rate)).toEqual([300, 40]);
    expect(body.markets).toBe(3);
    expect((await call({}, "?min=1")).body.rows).toHaveLength(3);
    expect((await call({}, "?min=100")).body.rows).toHaveLength(1);
    expect((await call({}, "?min=7")).body.min).toBe(10);
  });

  it("60 秒内同一档的第二次请求用缓存，不重新读库", async () => {
    seed(1, 300);
    const first = await call();
    seed(2, 200);
    const second = await call({}, "?cat=Sports&watch=1");
    expect(first.body.rows).toHaveLength(1);
    expect(second.body.rows).toHaveLength(1);
  });

  it("收 gzip 的请求拿到压过的字节；ETag 不看生成时刻，答 304", async () => {
    for (let k = 1; k <= 40; k++) seed(k, 1000 - k);
    const plain = await call();
    const res = await GET(
      new Request("http://localhost/api/rewards", {
        headers: { "accept-encoding": "gzip" },
      }),
    );
    expect(res.headers.get("content-encoding")).toBe("gzip");
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(JSON.parse(gunzipSync(bytes).toString("utf8"))).toEqual(plain.body);
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const etag = plain.res.headers.get("etag") as string;
      vi.setSystemTime(Date.now() + 61_000);
      const again = await GET(
        new Request("http://localhost/api/rewards", {
          headers: { "if-none-match": etag },
        }),
      );
      expect(again.status).toBe(304);
    } finally {
      vi.useRealTimers();
    }
  });

  it("公开部署：同一个来源一分钟超过 60 次就 429", async () => {
    process.env.PUBLIC_READONLY = "1";
    const ip = { "x-forwarded-for": "203.0.113.9" };
    for (let i = 0; i < 60; i++) {
      expect((await call(ip)).res.status).toBe(200);
    }
    expect((await call(ip)).res.status).toBe(429);
  });
});

describe("GET /api/market/[conditionId]/rewards", () => {
  const card = async (id: string) => {
    const res = await cardGET(
      new Request(`http://localhost/api/market/${id}/rewards`),
      { params: Promise.resolve({ conditionId: id }) },
    );
    return { res, body: (await res.json()) as Record<string, any> };
  };

  it("有奖励给一块，没有是 null，坏 id 是 400", async () => {
    seed(1, 300);
    const a = await card(cid(1));
    expect(a.res.status).toBe(200);
    expect(a.body.reward).toMatchObject({
      rate: 300,
      maxSpread: 3.5,
      minSize: 200,
      rank: 1,
      markets: 1,
      estimateState: "closed",
      est: null,
    });
    expect((await card(cid(2))).body).toEqual({
      conditionId: cid(2),
      reward: null,
    });
    expect((await card("0x123")).res.status).toBe(400);
  });
});
