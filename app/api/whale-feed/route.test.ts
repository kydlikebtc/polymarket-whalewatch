import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 鲸鱼动作流路由:真库(临时文件)+ 真读取层,零上游。六样怎么并在
// lib/whaleFeed.test.ts;这里只锁路由自己的事:参数、缓存、公开部署下的限流。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "whale-feed-route-"));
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

const call = async (query = "", headers: Record<string, string> = {}) => {
  const res = await GET(
    new Request(`http://localhost/api/whale-feed${query}`, { headers }),
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

const wallet = (k: number): string => "0x" + k.toString(16).padStart(40, "0");
const cid = (k: number): string => "0x" + k.toString(16).padStart(64, "0");

/**
 * 一笔 usd 美元的大单告警和一笔 usd 美元的组合单,都发生在 k 分钟前。category 给了
 * (包括 null = 上游没给品类)就把大单的那个市场也记进行情快照。
 */
function seed(k: number, usd: number, category?: string | null): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    const ts = Math.floor(Date.now() / 1000) - k * 60;
    db.prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)",
    ).run(
      `t-${k}`,
      JSON.stringify({
        proxyWallet: wallet(k),
        conditionId: cid(k),
        side: "BUY",
        size: usd * 2,
        price: 0.5,
        title: `Market ${k}?`,
        outcome: "Yes",
      }),
      ts,
    );
    if (category !== undefined) {
      db.prepare(
        `INSERT INTO market_latest (condition_id, rank, seen_at, title, category)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(cid(k), k, ts, `Market ${k}?`, category);
    }
    db.prepare(
      `INSERT INTO combo_fills (key, tx_hash, wallet, combo_id, position_id, side, size, price, usd, ts, title)
       VALUES (?, ?, ?, 'c', 'p', 'BUY', 100, 0.3, ?, ?, 'A + B')`,
    ).run(`combo-${k}`, `0xtx${k}`, wallet(k), usd, ts - 1);
  } finally {
    db.close();
  }
}

const keysOf = (body: Record<string, any>): string[] =>
  body.items.map((i: { key: string }) => i.key);

describe("GET /api/whale-feed", () => {
  it("新库:空的流,不是错误;不带参数就是全部种类、$2,000 起、近 24 小时、全部品类", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=15");
    expect(body).toMatchObject({
      kind: "all",
      minUsd: 2000,
      cat: null,
      limit: 60,
      items: [],
      more: false,
      movesAt: null,
    });
    expect(body.since).toBe(body.nowSec - 86_400);
  });

  it("种类和金额档照参数来", async () => {
    seed(1, 20_000);
    seed(2, 70_000);
    seed(3, 3000);
    expect(keysOf((await call()).body)).toEqual([
      "trade:t-1",
      "combo:combo-1",
      "trade:t-2",
      "combo:combo-2",
      "trade:t-3",
      "combo:combo-3",
    ]);
    expect(keysOf((await call("?kind=combo")).body)).toEqual([
      "combo:combo-1",
      "combo:combo-2",
      "combo:combo-3",
    ]);
    const mid = await call("?minUsd=10000");
    expect(mid.body).toMatchObject({ kind: "all", minUsd: 10_000 });
    expect(keysOf(mid.body)).toEqual([
      "trade:t-1",
      "combo:combo-1",
      "trade:t-2",
      "combo:combo-2",
    ]);
    const big = await call("?kind=trade&minUsd=50000");
    expect(big.body).toMatchObject({ kind: "trade", minUsd: 50_000 });
    expect(keysOf(big.body)).toEqual(["trade:t-2"]);
  });

  it("win:往回看多久(全局筛选的时间窗)", async () => {
    seed(30, 20_000);
    seed(90, 20_000);
    seed(60 * 30, 20_000);
    const h1 = await call("?kind=trade&win=1h");
    expect(h1.body.since).toBe(h1.body.nowSec - 3600);
    expect(keysOf(h1.body)).toEqual(["trade:t-30"]);
    const h4 = await call("?kind=trade&win=4h");
    expect(h4.body.since).toBe(h4.body.nowSec - 4 * 3600);
    expect(keysOf(h4.body)).toEqual(["trade:t-30", "trade:t-90"]);
    expect(keysOf((await call("?kind=trade&win=24h")).body)).toEqual(
      keysOf(h4.body),
    );
    const d7 = await call("?kind=trade&win=7d");
    expect(d7.body.since).toBe(d7.body.nowSec - 7 * 86_400);
    expect(keysOf(d7.body)).toEqual([
      "trade:t-30",
      "trade:t-90",
      "trade:t-1800",
    ]);
  });

  it("cat:只列这个品类的市场上的动作;组合单没有品类,选了品类就不列", async () => {
    seed(1, 20_000, "Sports");
    seed(2, 20_000, "Politics");
    seed(3, 20_000, null);
    // 不在行情快照里的市场:说不出是哪个品类。
    seed(4, 20_000);
    const sports = await call("?cat=Sports");
    expect(sports.body.cat).toBe("Sports");
    expect(keysOf(sports.body)).toEqual(["trade:t-1"]);
    expect(keysOf((await call("?cat=other")).body)).toEqual(["trade:t-3"]);
    // 没有的品类是一条空的流,不是 400:品类名是上游给的,本站没有一份名单可对。
    const none = await call("?cat=Nope");
    expect(none.res.status).toBe(200);
    expect(none.body).toMatchObject({ cat: "Nope", items: [] });
    // 不带、空的、all 都是全部品类。
    for (const q of ["", "?cat=", "?cat=all", "?cat=%20"]) {
      const { body } = await call(q);
      expect(body.cat, q).toBeNull();
      expect(keysOf(body), q).toHaveLength(8);
    }
  });

  it("wide=1:多给一些,让页面自己从里面挑自选市场上的", async () => {
    for (let k = 1; k <= 70; k++) seed(k, 20_000);
    const normal = await call("?kind=trade");
    expect(normal.body.limit).toBe(60);
    expect(keysOf(normal.body)).toHaveLength(60);
    expect(normal.body.more).toBe(true);
    const wide = await call("?kind=trade&wide=1");
    expect(wide.body.limit).toBe(240);
    expect(keysOf(wide.body)).toHaveLength(70);
    expect(wide.body.more).toBe(false);
  });

  it("认不出来的参数答 400,不悄悄换成默认值", async () => {
    for (const q of [
      "?kind=whales",
      "?kind=",
      "?minUsd=5000",
      "?minUsd=100000",
      "?minUsd=abc",
      "?minUsd=",
      "?minUsd=-10000",
      "?kind=trade&minUsd=10001",
      "?win=2h",
      "?win=",
      "?win=5m",
      "?wide=0",
      "?wide=true",
      "?wide=",
    ]) {
      const { res, body } = await call(q);
      expect(res.status, q).toBe(400);
      expect(body).toEqual({ error: "bad kind, minUsd, win or wide" });
    }
  });

  it("15 秒内同一组参数用缓存;换一组参数是另一份", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      seed(1, 20_000);
      expect(keysOf((await call()).body)).toHaveLength(2);
      seed(2, 70_000);
      expect(keysOf((await call()).body)).toHaveLength(2);
      expect(keysOf((await call("?kind=trade")).body)).toHaveLength(2);
      // 时间窗、品类、多给一些,各是各的一份。
      expect(keysOf((await call("?win=4h")).body)).toHaveLength(4);
      expect(keysOf((await call("?cat=Sports")).body)).toHaveLength(0);
      expect(keysOf((await call("?wide=1")).body)).toHaveLength(4);
      // 「全部品类」的几种写法是同一份。
      expect(keysOf((await call("?cat=all")).body)).toHaveLength(2);
      vi.setSystemTime(Date.now() + 16_000);
      expect(keysOf((await call()).body)).toHaveLength(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it("公开部署:同一个来源一分钟超过 120 次就 429;参数不对的请求先被挡掉,不占名额", async () => {
    process.env.PUBLIC_READONLY = "1";
    const ip = { "x-forwarded-for": "203.0.113.7" };
    for (let i = 0; i < 30; i++) {
      expect((await call("?kind=nope", ip)).res.status).toBe(400);
    }
    for (let i = 0; i < 120; i++) {
      expect((await call("", ip)).res.status).toBe(200);
    }
    const blocked = await call("", ip);
    expect(blocked.res.status).toBe(429);
    expect(blocked.body).toHaveProperty("error");
    expect(
      (await call("", { "x-forwarded-for": "203.0.113.8" })).res.status,
    ).toBe(200);
  });
});
