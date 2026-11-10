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

/** 一笔 usd 美元的大单告警和一笔 usd 美元的组合单,都发生在 k 分钟前。 */
function seed(k: number, usd: number): void {
  const db = openDb(process.env.DASH_DB as string);
  try {
    const ts = Math.floor(Date.now() / 1000) - k * 60;
    db.prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)",
    ).run(
      `t-${k}`,
      JSON.stringify({
        proxyWallet: wallet(k),
        side: "BUY",
        size: usd * 2,
        price: 0.5,
        title: `Market ${k}?`,
        outcome: "Yes",
      }),
      ts,
    );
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
  it("新库:空的流,不是错误;不带参数就是全部种类、$10,000 起", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=15");
    expect(body).toMatchObject({
      kind: "all",
      minUsd: 10_000,
      items: [],
      more: false,
      movesAt: null,
    });
    expect(body.since).toBe(body.nowSec - 86_400);
  });

  it("种类和金额档照参数来", async () => {
    seed(1, 20_000);
    seed(2, 70_000);
    expect(keysOf((await call()).body)).toEqual([
      "trade:t-1",
      "combo:combo-1",
      "trade:t-2",
      "combo:combo-2",
    ]);
    expect(keysOf((await call("?kind=combo")).body)).toEqual([
      "combo:combo-1",
      "combo:combo-2",
    ]);
    const big = await call("?kind=trade&minUsd=50000");
    expect(big.body).toMatchObject({ kind: "trade", minUsd: 50_000 });
    expect(keysOf(big.body)).toEqual(["trade:t-2"]);
    expect(keysOf((await call("?minUsd=100000")).body)).toEqual([]);
  });

  it("认不出来的参数答 400,不悄悄换成默认值", async () => {
    for (const q of [
      "?kind=whales",
      "?kind=",
      "?minUsd=5000",
      "?minUsd=abc",
      "?minUsd=",
      "?minUsd=-10000",
      "?kind=trade&minUsd=10001",
    ]) {
      const { res, body } = await call(q);
      expect(res.status, q).toBe(400);
      expect(body).toEqual({ error: "bad kind or minUsd" });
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
