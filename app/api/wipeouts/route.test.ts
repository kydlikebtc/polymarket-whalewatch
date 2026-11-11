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

// 结算清零页的路由:真库(临时文件)+ 真读取层,零上游。读取层的口径在
// lib/wipeoutBoard.test.ts;这里只锁路由自己的事:参数、形状、缓存头、30 秒的进程内缓存
// (按时间窗各一份)、gzip 与 304、公开部署下的限流。路由有进程内缓存,所以每个用例换一个
// 库、重新载入模块。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "wipeouts-route-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  if (saved.publicReadonly === undefined) delete process.env.PUBLIC_READONLY;
  else process.env.PUBLIC_READONLY = saved.publicReadonly;
});

// 2026-11-11 14:23:20 UTC;最近一轮记录 14:20 跑过。
const T = Date.UTC(2026, 10, 11, 14, 23, 20);
const NOW = T / 1000;
const RUN = Date.UTC(2026, 10, 11, 14, 20, 0) / 1000;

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
    new Request(`http://localhost/api/wipeouts${query}`, { headers }),
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

const cid = (k: number): string => "0x" + k.toString(16).padStart(64, "0");

/** 跑过一轮(14:20);市场 k 在 closedAt 结算,输的一侧 12 人、成本 $3,000,一个钱包。 */
function seed(k: number, closedAt: number, runAt = RUN): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    db.prepare(
      "INSERT OR REPLACE INTO config (key, value) VALUES ('wipeout_run_at', ?), ('wipeout_since', ?)",
    ).run(String(runAt), String(NOW - 3 * 86_400));
    const id = db
      .prepare(
        `INSERT INTO settle_wipeout
           (condition_id, closed_at, read_at, slug, title, event_slug, loser, loser_name,
            winner_name, neg_risk, vol, holders, capped, shares, cost, cost_holders, cost_shares)
         VALUES (?, ?, ?, ?, ?, ?, 1, 'No', 'Yes', 0, 250000, 12, 0, 5000, 3000, 12, 5000)`,
      )
      .run(
        cid(k),
        closedAt,
        closedAt + 600,
        `m-${k}`,
        `Market ${k}?`,
        `e-${k}`,
      ).lastInsertRowid;
    db.prepare(
      `INSERT INTO settle_wipeout_loser (closed_at, wipeout_id, rank, wallet, shares, cost, both_sides)
       VALUES (?, ?, 1, ?, 900, 1500, 0)`,
    ).run(closedAt, Number(id), "0x" + k.toString(16).padStart(40, "0"));
  } finally {
    db.close();
  }
}

describe("GET /api/wipeouts", () => {
  it("新库:空的,不是错误", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      nowSec: NOW,
      win: "24h",
      since: null,
      runAt: null,
      stale: false,
      end: NOW,
      markets: [],
      losers: [],
      hourly: null,
      daily: null,
    });
    expect(body.window.totals.markets).toBe(0);
  });

  it("认不出来的时间窗答 400;别的参数不看", async () => {
    expect((await call("?win=2h")).res.status).toBe(400);
    expect((await call("?win=")).res.status).toBe(400);
    expect((await call("?min=5000&cat=Sports&watch=1")).res.status).toBe(200);
  });

  it("有数:按时间窗算,到最近一轮为止;带可公开缓存 30 秒的头", async () => {
    seed(1, RUN - 30 * 60);
    seed(2, RUN - 3 * 3600);
    const { res, body } = await call("?win=1h");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=30");
    expect(body.win).toBe("1h");
    expect(body.end).toBe(RUN);
    expect(body.window.totals).toMatchObject({ markets: 1, cost: 3_000 });
    expect(
      body.markets.map((m: { conditionId: string }) => m.conditionId),
    ).toEqual([cid(1)]);
    expect(body.markets[0].top).toMatchObject({ cost: 1_500, shares: 900 });
    expect(body.losers).toHaveLength(1);
    expect((await call("?win=4h")).body.window.totals.markets).toBe(2);
  });

  it("30 秒内同一个时间窗用缓存;换一个时间窗是另一份", async () => {
    seed(1, RUN - 600);
    const first = await call();
    seed(2, RUN - 300);
    const second = await call("?win=24h");
    expect(first.body.markets).toHaveLength(1);
    expect(second.body.markets).toHaveLength(1);
    expect((await call("?win=7d")).body.markets).toHaveLength(2);
  });

  it("收 gzip 的请求拿到压过的字节,解开和不压的那份是同一份", async () => {
    for (let k = 1; k <= 40; k++) seed(k, RUN - k * 60);
    const plain = await call();
    const res = await GET(
      new Request("http://localhost/api/wipeouts", {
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

  it("两轮之间重算,内容没变:同一个 ETag,答 304", async () => {
    seed(1, RUN - 600);
    const first = await call();
    const etag = first.res.headers.get("etag");
    expect(etag).toMatch(/^W\/"/);
    vi.setSystemTime(T + 31_000);
    const again = await GET(
      new Request("http://localhost/api/wipeouts", {
        headers: { "if-none-match": etag as string },
      }),
    );
    expect(again.status).toBe(304);
  });

  it("引擎停了:stale 变了就是新的 ETag,页面拿得到停了的标记", async () => {
    seed(1, RUN - 600);
    const first = await call();
    expect(first.body.stale).toBe(false);
    vi.setSystemTime(T + 60 * 60_000);
    const again = await GET(
      new Request("http://localhost/api/wipeouts", {
        headers: { "if-none-match": first.res.headers.get("etag") as string },
      }),
    );
    expect(again.status).toBe(200);
    expect(((await again.json()) as { stale: boolean }).stale).toBe(true);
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
