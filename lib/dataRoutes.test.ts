import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as categories } from "../app/api/data/categories/route";
import { GET as history } from "../app/api/data/markets/[conditionId]/history/route";
import { GET as markets } from "../app/api/data/markets/route";
import { GET as site } from "../app/api/data/site/route";
import { GET as indexRoute } from "../app/api/data/index/[id]/route";
import { GET as perpsLiqHistory } from "../app/api/data/perps/liquidations/history/route";
import { GET as perpsLiq } from "../app/api/data/perps/liquidations/route";
import { GET as rewardHistory } from "../app/api/data/rewards/[conditionId]/history/route";
import { GET as rewards } from "../app/api/data/rewards/route";
import { GET as whales } from "../app/api/data/whales/route";
import { contractErrors } from "../scripts/openapi/contractCheck";
import { resetRateLimiter } from "./apiGuard";
import { issueApiKey } from "./apiKeys";
import { DATA_BAD_KEY_ERROR } from "./contractAccess";
import { VIEW_NOTICE } from "./contractViews";
import { openDb, type DB } from "./db";
import { FLOW_BUCKET } from "./flowBuckets";
import { INDEX_BY_ID } from "./indexLabels";
import { lastFreezableDay, setIndexFreshPublic, utcDay } from "./indices";
import { PERPS_TRADES_CURSOR_KEY, writeTrades } from "./perps/trades";
import { REWARDS_RUN_KEY, rewardDayOf } from "./rewards";
import { FIRST_HOUR_KEY, HOUR_SEC, ROLLED_HOUR_KEY } from "./seriesRollup";
import { ensureDevUser, grantPlan, upsertUserByTgChat } from "./users";

// 数据接口的各条路由走一遍门(docs/api-access.md §23,奖励和永续爆仓 §28):公开部署 + 真库 + 真 key。
// 读取层的口径在 lib/dataApi.test.ts;这里钉的是五条路由一致的那部分 —— 不带 key 是
// 免费档、带错 key 401、key 按主人的会员档给深度、粒度和天数的上限、限流、缓存头,
// 以及每个响应(200 和各个错误)逐字段对 /api-docs/openapi.json。

const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  feedToken: process.env.SIGNAL_FEED_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "data-routes-"));
const NOW = Math.floor(Date.now() / 1000);
const CUR_HOUR = Math.floor(NOW / HOUR_SEC) * HOUR_SEC;
const cid = (n: number): string => "0x" + n.toString(16).padStart(64, "0");
const wallet = (n: number): string => "0x" + n.toString(16).padStart(40, "0");
const CID = cid(1);

function seed(db: DB): void {
  const config = db.prepare(
    "INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)",
  );
  config.run(ROLLED_HOUR_KEY, String(CUR_HOUR - HOUR_SEC));
  config.run(FIRST_HOUR_KEY, String(CUR_HOUR - 72 * HOUR_SEC));
  db.prepare(
    `INSERT INTO series_market (id, condition_id, slug, title, event_slug, outcome0, outcome1,
                                end_ts, first_seen, updated_at)
     VALUES (1, ?, 'm-1', 'Market 1', 'e-1', 'Yes', 'No', ?, ?, ?)`,
  ).run(CID, NOW + 30 * 86_400, CUR_HOUR - 72 * HOUR_SEC, NOW);
  const hour = db.prepare(
    `INSERT INTO series_market_1h (market_id, ts, o, h, l, c, vol, liq, spread, oi, n)
     VALUES (1, ?, 5000, 5100, 4900, 5050, ?, 4000, 100, 70000, 12)`,
  );
  const day = db.prepare(
    `INSERT OR REPLACE INTO series_market_1d (market_id, ts, o, h, l, c, vol, liq, spread, oi, n)
     VALUES (1, ?, 5000, 5100, 4900, 5050, ?, 4000, 100, 70000, 288)`,
  );
  for (let k = 1; k <= 72; k++) {
    const ts = CUR_HOUR - k * HOUR_SEC;
    hour.run(ts, 100_000 - k * 100);
    day.run(Math.floor(ts / 86_400) * 86_400, 100_000 - k * 100);
  }
  const slot = Math.floor(NOW / 300) * 300 - 300;
  for (let k = 0; k < 4; k++) {
    const ts = slot - k * 300;
    db.prepare(
      "INSERT INTO series_market_5m (ts, market_id, price, spread, liq, vol) VALUES (?, 1, 5050, 100, 4000, ?)",
    ).run(ts, 100_000 - k * 10);
    db.prepare(
      "INSERT INTO series_sweep (ts, started_at, ms, pages, listed, stored, complete) VALUES (?, ?, 1000, 2, 1000, 1000, 1)",
    ).run(ts, ts);
  }
  for (let k = 1; k <= 6; k++) {
    const ts = CUR_HOUR - k * HOUR_SEC;
    db.prepare(
      `INSERT INTO series_flow_hour
         (ts, through, fills, usd, updated_at, fills_10k, usd_10k, fills_50k, usd_50k,
          fills_100k, usd_100k, fills_1m, usd_1m, buy, buy_10k, buy_50k,
          smart_fills, smart_usd, smart_buy, fresh_fills, fresh_usd, fresh_buy)
       VALUES (?, ?, 10, 50000, ?, 3, 30000, 1, 20000, 0, 0, 0, 0, 30000, 18000, 12000, 2, 8000, 5000, 1, 3000, 1000)`,
    ).run(ts, ts + HOUR_SEC, ts + HOUR_SEC + 600);
    db.prepare(
      "INSERT INTO series_flow_1h (ts, market_id, bucket, buy0, sell0, buy1, sell1, n) VALUES (?, 1, ?, 4000, 1000, 500, 2500, 3)",
    ).run(ts, FLOW_BUCKET.small);
    db.prepare(
      "INSERT INTO series_global (ts, oi, pusd, read_at) VALUES (?, ?, ?, ?)",
    ).run(ts, 400_000_000, 1_300_000_000, ts + 30);
    db.prepare(
      `INSERT INTO series_cat_1h (ts, category, subcategory, markets, events, vol24, liq, oi)
       VALUES (?, 'Sports', 'NFL', 3, 2, 900000, 50000, 700000)`,
    ).run(ts);
  }
  db.prepare(
    `INSERT INTO market_latest (condition_id, market_id, rank, seen_at, slug, title, category,
                                subcategory, outcome0, outcome1, price, vol24, liq)
     VALUES (?, 1, 1, ?, 'm-1', 'Market 1', 'Sports', 'NFL', 'Yes', 'No', 0.505, 90000, 4000)`,
  ).run(CID, NOW - 60);
  db.prepare(
    `INSERT INTO smart_wallets (address, score, realized_pnl, win_rate, roi, is_whitelist, updated_at, source)
     VALUES (?, 82, 9000, 0.6, 0.2, 0, ?, 'leaderboard')`,
  ).run(wallet(1), NOW - 3600);
  db.prepare(
    `INSERT INTO official_board (period, rank, wallet, name, pnl, volume, read_at)
     VALUES ('day', 1, ?, 'One', 50000, 9000, ?)`,
  ).run(wallet(1), NOW - 300);
  // 每日指数(T17):最晚能定稿那天往前 20 天,中间缺第 3 天(没读全的那天没有行)。
  const last = lastFreezableDay(INDEX_BY_ID.get("smart_buy_share_v1")!, NOW);
  const row = db.prepare(
    `INSERT INTO index_daily (index_id, scope, day, value, parts, version, frozen_at)
     VALUES (?, ?, ?, ?, ?, 1, ?)`,
  );
  for (let k = 0; k < 20; k++) {
    if (k === 3) continue;
    const day = utcDay(Date.parse(`${last}T00:00:00Z`) / 1000 - k * 86_400);
    row.run(
      "smart_buy_share_v1",
      "site",
      day,
      0.5 + k / 100,
      JSON.stringify({ buy: 50 + k, total: 100, hours: 24 }),
      NOW - k * 86_400,
    );
    row.run(
      "smart_buy_share_v1",
      "cat:Sports",
      day,
      0.4,
      JSON.stringify({ buy: 40, total: 100, markets: 2 }),
      NOW - k * 86_400,
    );
    row.run(
      "fresh_longshot_bets_v1",
      "site",
      day,
      k,
      JSON.stringify({ bets: k }),
      NOW - k * 86_400,
    );
  }
  config.run("index_cursor:smart_buy_share_v1", last);
  // 流动性奖励(Z10):CID 有奖励,近 3 个过完的日子各一行。
  config.run(
    REWARDS_RUN_KEY,
    JSON.stringify({ startedAt: NOW - 320, lastOkAt: NOW - 300 }),
  );
  db.prepare(
    `INSERT INTO rewards_latest (condition_id, event_slug, market_slug, question, rate, max_spread,
                                 min_size, token0, token1, rank, first_seen, seen_at)
     VALUES (?, 'e-1', 'm-1', 'Market 1', 42.5, 4.5, 20, 't0', 't1', 1, ?, ?)`,
  ).run(CID, NOW - 5 * 86_400, NOW - 300);
  for (let k = 1; k <= 3; k++) {
    db.prepare(
      "INSERT INTO rewards_day (condition_id, day, rate_c, max_spread_t, min_size) VALUES (?, ?, 4250, 45, 20)",
    ).run(CID, rewardDayOf(NOW) - k * 86_400);
  }
  // 永续爆仓(Z10):BTC-USD 一个品种,近 3 天每天一笔多头爆仓。
  db.prepare(
    `INSERT INTO perps_instruments (instrument_id, symbol, display_symbol, updated_at, settled)
     VALUES (6, 'BTC-USD', 'BTC', 0, 0)`,
  ).run();
  writeTrades(
    db,
    [1, 2, 3].map((k) => ({
      tradeId: 1000 + k,
      instrumentId: 6,
      side: "short" as const,
      price: 100,
      quantity: 1000,
      notional: 100_000,
      tsMs: (NOW - k * 86_400) * 1000,
      settlement: false,
      liq: { mark: 101, method: "backstop" },
    })),
    NOW,
  );
  config.run(
    PERPS_TRADES_CURSOR_KEY,
    JSON.stringify({ 6: { ms: NOW * 1000, ids: [], readAt: NOW - 60 } }),
  );
}

beforeAll(() => {
  process.env.DASH_DB = join(dir, "test.sqlite");
  process.env.PUBLIC_READONLY = "true";
  delete process.env.SIGNAL_FEED_TOKEN;
  const db = openDb(process.env.DASH_DB);
  try {
    seed(db);
  } finally {
    db.close();
  }
});
afterAll(() => {
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  if (saved.feedToken == null) delete process.env.SIGNAL_FEED_TOKEN;
  else process.env.SIGNAL_FEED_TOKEN = saved.feedToken;
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => resetRateLimiter());

let seq = 0;
function withDb<T>(f: (db: DB) => T): T {
  const db = openDb(process.env.DASH_DB!);
  try {
    return f(db);
  } finally {
    db.close();
  }
}
const devKey = () =>
  withDb(
    (db) =>
      issueApiKey(db, {
        label: "数据接口 dev",
        tier: "realtime",
        ownerUserId: ensureDevUser(db, "data-dev", 1000).id,
      }).key,
  );
function paidKey(
  o: {
    expired?: boolean;
    tier?: "realtime" | "delayed";
    scopes?: string[];
  } = {},
): string {
  return withDb((db) => {
    const user = upsertUserByTgChat(db, { chatId: `chat-${++seq}` }, NOW);
    grantPlan(db, { id: user.id, plan: "paid", days: 30 }, NOW);
    if (o.expired) {
      db.prepare("UPDATE users SET plan_until = ? WHERE id = ?").run(
        NOW - 10,
        user.id,
      );
    }
    return issueApiKey(db, {
      label: `paid-${seq}`,
      tier: o.tier ?? "realtime",
      busTypes: o.scopes ?? null,
      ownerUserId: user.id,
    }).key;
  });
}

const get = (path: string, headers: Record<string, string> = {}) =>
  new Request(`http://localhost${path}`, { headers });
const keyHeaders = (key?: string): Record<string, string> =>
  key ? { "x-feed-token": key } : {};

interface RouteCase {
  name: string;
  call: (query?: string, headers?: Record<string, string>) => Promise<Response>;
}
const ROUTES: RouteCase[] = [
  {
    name: "/api/data/markets",
    call: (q = "", h) => markets(get(`/api/data/markets${q}`, h)),
  },
  {
    name: "/api/data/markets/{conditionId}/history",
    call: (q = "", h) =>
      history(get(`/api/data/markets/${CID}/history${q}`, h), {
        params: Promise.resolve({ conditionId: CID }),
      }),
  },
  {
    name: "/api/data/site",
    call: (q = "", h) => site(get(`/api/data/site${q}`, h)),
  },
  {
    name: "/api/data/categories",
    call: (q = "", h) => categories(get(`/api/data/categories${q}`, h)),
  },
  {
    name: "/api/data/whales",
    call: (q = "", h) => whales(get(`/api/data/whales${q}`, h)),
  },
  {
    name: "/api/data/index/{id}",
    call: (q = "", h) => callIndex("smart-buy-share", q, h),
  },
  {
    name: "/api/data/rewards",
    call: (q = "", h) => rewards(get(`/api/data/rewards${q}`, h)),
  },
  {
    name: "/api/data/rewards/{conditionId}/history",
    call: (q = "", h) =>
      rewardHistory(get(`/api/data/rewards/${CID}/history${q}`, h), {
        params: Promise.resolve({ conditionId: CID }),
      }),
  },
  {
    name: "/api/data/perps/liquidations",
    call: (q = "", h) => perpsLiq(get(`/api/data/perps/liquidations${q}`, h)),
  },
  {
    name: "/api/data/perps/liquidations/history",
    call: (q = "", h) =>
      perpsLiqHistory(get(`/api/data/perps/liquidations/history${q}`, h)),
  },
];
function callIndex(
  id: string,
  q = "",
  h: Record<string, string> = {},
): Promise<Response> {
  return indexRoute(get(`/api/data/index/${id}${q}`, h), {
    params: Promise.resolve({ id }),
  });
}
const route = (name: string) => ROUTES.find((r) => r.name === name)!;
const HISTORY = route("/api/data/markets/{conditionId}/history");

async function read(r: RouteCase, res: Response) {
  const body = (await res.json()) as Record<string, any>;
  expect(contractErrors(r.name, res.status, body), r.name).toEqual([]);
  return body;
}

function allKeys(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) for (const x of v) allKeys(x, out);
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      out.add(k);
      allKeys(x, out);
    }
  }
  return out;
}

describe("数据接口的门(公开部署)", () => {
  // 放在最前面:这时一把 key 都还没发,也没配 env 令牌(信号 feed 是关着的)。
  it("一把 key 都没发时带了 token:401,不是信号 feed 的 403", async () => {
    for (const r of ROUTES) {
      const res = await r.call("", keyHeaders("wlk_nope"));
      expect(res.status, r.name).toBe(401);
      expect(await read(r, res)).toEqual({ error: DATA_BAD_KEY_ERROR });
    }
  });

  for (const r of ROUTES) {
    describe(r.name, () => {
      it("不带 key:免费档 200;private 缓存 60 秒,按 key 的两个头 Vary;不漏原始评分", async () => {
        const res = await r.call();
        expect(res.status).toBe(200);
        expect(res.headers.get("cache-control")).toBe("private, max-age=60");
        expect(res.headers.get("vary")).toBe(
          "Accept-Encoding, Authorization, X-Feed-Token",
        );
        const body = await read(r, res);
        expect(body.plan).toBe("free");
        expect(body.notice).toBe(VIEW_NOTICE);
        expect(typeof body.updatedAt).toBe("number");
        expect(allKeys(body).has("score")).toBe(false);
      });

      it("带错 key:401,响应体只有 {error},不悄悄降成免费档", async () => {
        const res = await r.call("", { authorization: "Bearer wlk_wrong" });
        expect(res.status).toBe(401);
        expect(Object.keys(await read(r, res))).toEqual(["error"]);
      });

      it("dev 的 key、env 令牌都是 dev 档", async () => {
        const res = await r.call("", keyHeaders(devKey()));
        expect(res.status).toBe(200);
        expect((await read(r, res)).plan).toBe("dev");
        process.env.SIGNAL_FEED_TOKEN = "env-feed-token";
        try {
          const viaEnv = await r.call("", {
            authorization: "Bearer env-feed-token",
          });
          expect((await read(r, viaEnv)).plan).toBe("dev");
        } finally {
          delete process.env.SIGNAL_FEED_TOKEN;
        }
      });

      it("ETag 对得上回 304", async () => {
        const first = await r.call();
        const etag = first.headers.get("etag")!;
        expect(etag).toMatch(/^W\/"/);
        const again = await r.call("", { "if-none-match": etag });
        expect(again.status).toBe(304);
        expect(again.headers.get("vary")).toContain("X-Feed-Token");
      });
    });
  }

  it("付费会员的 key:小时线 90 天;要 5 分钟快照 403,写明要 dev", async () => {
    const key = paidKey();
    const res = await HISTORY.call("?interval=1h&days=365", keyHeaders(key));
    expect(res.status).toBe(200);
    const body = await read(HISTORY, res);
    expect(body).toMatchObject({
      plan: "paid",
      interval: "1h",
      days: 90,
      maxDays: 90,
      status: "ok",
    });
    // 种下的 72 根都在 90 天里;最早那一根前面没有一根可减,成交是 null(不是 0)。
    expect(body.points.length).toBe(72);
    expect(body.points[0].volume).toBeNull();
    expect(body.points[1].volume).not.toBeNull();
    expect(body.points.at(-1).flow.whale.net).toBe(4000 + 2500 - 1000 - 500);
    const five = await HISTORY.call("?interval=5m", keyHeaders(key));
    expect(five.status).toBe(403);
    expect((await read(HISTORY, five)).error).toBe(
      "interval 5m needs a dev key (this caller is on the paid plan)",
    );
  });

  it("不带 key:要小时线 403(写明要 paid),天数截到 7", async () => {
    const res = await HISTORY.call("?interval=1h");
    expect(res.status).toBe(403);
    expect((await read(HISTORY, res)).error).toContain("needs a paid key");
    const days = await read(HISTORY, await HISTORY.call("?days=30"));
    expect(days).toMatchObject({ interval: "1d", days: 7, maxDays: 7 });
  });

  it("dev 的 key:5 分钟快照最多 14 天", async () => {
    const res = await HISTORY.call(
      "?interval=5m&days=30",
      keyHeaders(devKey()),
    );
    const body = await read(HISTORY, res);
    expect(body).toMatchObject({ interval: "5m", days: 14, maxDays: 14 });
    expect(body.points).toHaveLength(4);
  });

  it("delayed 的 key、只授予了 strategy 范围的 key:照样按主人的会员档给", async () => {
    const res = await HISTORY.call(
      "?interval=1h",
      keyHeaders(paidKey({ tier: "delayed", scopes: ["strategy"] })),
    );
    expect(res.status).toBe(200);
    expect((await read(HISTORY, res)).plan).toBe("paid");
  });

  it("主人的会员到期了:401(不是悄悄给免费档)", async () => {
    const res = await HISTORY.call("", keyHeaders(paidKey({ expired: true })));
    expect(res.status).toBe(401);
    expect(await read(HISTORY, res)).toEqual({ error: DATA_BAD_KEY_ERROR });
  });

  it("参数不对一律 400,不静默回落", async () => {
    const cases: [RouteCase, string][] = [
      [route("/api/data/markets"), "?limit=0"],
      [route("/api/data/markets"), "?limit=1001"],
      [route("/api/data/markets"), "?category=%20"],
      [HISTORY, "?interval=1w"],
      [HISTORY, "?days=0"],
      [route("/api/data/site"), "?interval=5m"],
      [route("/api/data/categories"), "?interval=1h"],
      [route("/api/data/whales"), "?limit=abc"],
      [route("/api/data/index/{id}"), "?interval=1h"],
      [route("/api/data/index/{id}"), "?days=-1"],
      [route("/api/data/rewards"), "?limit=0"],
      [route("/api/data/rewards"), "?minRatePerDay=-1"],
      [route("/api/data/rewards"), "?minRatePerDay=2000000"],
      [route("/api/data/rewards/{conditionId}/history"), "?interval=1h"],
      [route("/api/data/rewards/{conditionId}/history"), "?days=0"],
      [route("/api/data/perps/liquidations"), "?side=up"],
      [route("/api/data/perps/liquidations"), "?instrument=btc%20usd"],
      [route("/api/data/perps/liquidations"), "?minUsd=1e12"],
      [route("/api/data/perps/liquidations"), "?days=0"],
      [route("/api/data/perps/liquidations"), "?limit=1001"],
      [route("/api/data/perps/liquidations"), "?before=abc"],
      [route("/api/data/perps/liquidations/history"), "?interval=5m"],
      [route("/api/data/perps/liquidations/history"), "?instrument=%20"],
    ];
    for (const [r, q] of cases) {
      const res = await r.call(q, keyHeaders(devKey()));
      expect(res.status, `${r.name}${q}`).toBe(400);
      await read(r, res);
    }
    const cats = await route("/api/data/categories").call("?interval=1h");
    expect((await cats.json()).error).toBe(
      "interval must be one of 1d (1h needs a category: all categories come as daily points only)",
    );
    const bad = await history(get("/api/data/markets/0xnope/history"), {
      params: Promise.resolve({ conditionId: "0xnope" }),
    });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "invalid conditionId" });
  });

  it("品类给了 category 才有小时线", async () => {
    const r = route("/api/data/categories");
    const res = await r.call(
      "?interval=1h&category=sports",
      keyHeaders(paidKey()),
    );
    expect(res.status).toBe(200);
    const body = await read(r, res);
    expect(body.category).toBe("sports");
    expect(
      body.categories.map((c: { category: string }) => c.category),
    ).toEqual(["Sports"]);
    expect(body.categories[0].points).toHaveLength(6);
  });

  it("不带 key 按 IP 每分钟 30 次,超了 429 + Retry-After;带 key 的另有一个桶", async () => {
    const r = route("/api/data/markets");
    const ip = { "x-forwarded-for": "203.0.113.9" };
    for (let i = 0; i < 30; i++)
      expect((await r.call("", ip)).status).toBe(200);
    const res = await r.call("", ip);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
    await read(r, res);
    // 别的 IP、带 key 的照常。
    expect(
      (await r.call("", { "x-forwarded-for": "203.0.113.10" })).status,
    ).toBe(200);
    expect((await r.call("", { ...ip, ...keyHeaders(devKey()) })).status).toBe(
      200,
    );
  });

  describe("每日指数(T17)", () => {
    const R = () => route("/api/data/index/{id}");

    it("不带 key:7 天日线,一天一项,缺的那天是 null(不是 0);最后一天是最晚能定稿的那天", async () => {
      const body = await read(R(), await R().call("?days=30"));
      const last = lastFreezableDay(
        INDEX_BY_ID.get("smart_buy_share_v1")!,
        NOW,
      );
      expect(body).toMatchObject({
        plan: "free",
        interval: "1d",
        days: 7,
        maxDays: 7,
        scope: "site",
        category: null,
        frozenThrough: last,
      });
      expect(body.window.to).toBe(last);
      expect(body.points).toHaveLength(7);
      expect(body.points.at(-1)).toMatchObject({ day: last, value: 0.5 });
      expect(body.points.at(-4).value).toBeNull();
      expect(body.points.at(-4).parts).toBeNull();
      expect(body.points.at(-2).parts).toEqual({
        buy: 51,
        total: 100,
        hours: 24,
      });
      expect(body.index).toMatchObject({
        slug: "smart-buy-share",
        indexId: "smart_buy_share_v1",
        version: 1,
        unit: "share",
        freezesAtUtc: "00:20",
      });
    });

    it("付费 key 90 天;品类不分大小写,对不上的品类每天 null", async () => {
      const key = keyHeaders(paidKey());
      const body = await read(R(), await R().call("?days=365", key));
      expect(body).toMatchObject({ plan: "paid", days: 90 });
      expect(body.points).toHaveLength(90);
      expect(body.points.filter((p: any) => p.value != null)).toHaveLength(19);
      expect(body.recordedSince).toBe(
        body.points.find((p: any) => p.value != null).day,
      );
      const cat = await read(R(), await R().call("?category=sports", key));
      expect(cat).toMatchObject({ scope: "cat:Sports", category: "sports" });
      expect(cat.points.at(-1).value).toBe(0.4);
      const none = await read(R(), await R().call("?category=Golf", key));
      expect(none.scope).toBe("cat:Golf");
      expect(none.points.every((p: any) => p.value == null)).toBe(true);
    });

    it("不认识的短名 404;没有品类值的指数给 category 回 400", async () => {
      const nope = await callIndex("nope");
      expect(nope.status).toBe(404);
      expect(await nope.json()).toEqual({ error: "unknown index: nope" });
      const bad = await callIndex("whale-net-inflow", "?category=Sports");
      expect(bad.status).toBe(400);
    });

    it("新钱包押冷门数:开关关着 404,打开了照常", async () => {
      expect((await callIndex("fresh-longshot-bets")).status).toBe(404);
      withDb((db) => setIndexFreshPublic(db, true));
      try {
        const res = await callIndex("fresh-longshot-bets");
        expect(res.status).toBe(200);
        expect((await res.json()).index.unit).toBe("count");
      } finally {
        withDb((db) => setIndexFreshPublic(db, false));
      }
    });
  });

  describe("流动性奖励与永续爆仓(Z10)", () => {
    const RW = () => route("/api/data/rewards");
    const RH = () => route("/api/data/rewards/{conditionId}/history");
    const PL = () => route("/api/data/perps/liquidations");
    const PH = () => route("/api/data/perps/liquidations/history");

    it("奖励列表各档一样;历史日线按档给天数,只到昨天", async () => {
      const list = await read(RW(), await RW().call());
      expect(list).toMatchObject({
        limit: 100,
        markets: 1,
        matched: 1,
        totalRatePerDay: 42.5,
        stale: false,
      });
      expect(list.rows[0]).toMatchObject({
        conditionId: CID,
        ratePerDay: 42.5,
        maxSpreadCents: 4.5,
      });
      const free = await read(RH(), await RH().call("?days=30"));
      expect(free).toMatchObject({ interval: "1d", days: 7, maxDays: 7 });
      expect(free.recordedSince).toBe(rewardDayOf(NOW) - 3 * 86_400);
      expect(free.points.map((p: any) => p.ratePerDay)).toEqual([
        42.5, 42.5, 42.5,
      ]);
      expect(free.window.to).toBe(rewardDayOf(NOW));
      const paid = await read(
        RH(),
        await RH().call("?days=365", keyHeaders(paidKey())),
      );
      expect(paid).toMatchObject({ plan: "paid", days: 90, maxDays: 90 });
      const dev = await read(
        RH(),
        await RH().call("?days=3650", keyHeaders(devKey())),
      );
      expect(dev).toMatchObject({ plan: "dev", days: 400, maxDays: 400 });
      const bad = await rewardHistory(get("/api/data/rewards/0xnope/history"), {
        params: Promise.resolve({ conditionId: "0xnope" }),
      });
      expect(bad.status).toBe(400);
    });

    it("爆仓明细:不带 key 7 天,付费和 dev 90 天;next 往回翻", async () => {
      const free = await read(PL(), await PL().call("?days=30"));
      expect(free).toMatchObject({
        plan: "free",
        days: 7,
        maxDays: 7,
        lowerBound: true,
        instrument: null,
      });
      expect(free.rows.map((r: any) => r.tradeId)).toEqual([1001, 1002, 1003]);
      expect(free.rows[0]).toMatchObject({
        instrument: "btc-usd",
        display: "BTC",
        liquidated: "long",
        takerSide: "sell",
        notional: 100_000,
      });
      for (const key of [paidKey(), devKey()]) {
        const body = await read(
          PL(),
          await PL().call("?days=365", keyHeaders(key)),
        );
        expect(body).toMatchObject({ days: 90, maxDays: 90 });
      }
      const p1 = await read(
        PL(),
        await PL().call("?limit=2&instrument=BTC-USD"),
      );
      expect(p1.instrument).toBe("btc-usd");
      expect(p1.rows).toHaveLength(2);
      const p2 = await read(
        PL(),
        await PL().call(`?limit=2&before=${encodeURIComponent(p1.next)}`),
      );
      expect(p2.rows.map((r: any) => r.tradeId)).toEqual([1003]);
      expect(p2.next).toBeNull();
      const short = await read(PL(), await PL().call("?side=short"));
      expect(short.rows).toEqual([]);
    });

    it("爆仓汇总:免费档没有小时线(403);付费 90 天,dev 400 天;不给品种是全站", async () => {
      const hourly = await PH().call("?interval=1h");
      expect(hourly.status).toBe(403);
      expect((await read(PH(), hourly)).error).toContain("needs a paid key");
      const site = await read(PH(), await PH().call());
      expect(site).toMatchObject({
        interval: "1d",
        days: 7,
        instrument: null,
        lowerBound: true,
      });
      expect(
        site.points.reduce((s: number, p: any) => s + (p.liqLongUsd ?? 0), 0),
      ).toBe(300_000);
      const paid = await read(
        PH(),
        await PH().call(
          "?interval=1h&days=365&instrument=btc-usd",
          keyHeaders(paidKey()),
        ),
      );
      expect(paid).toMatchObject({ days: 90, maxDays: 90 });
      expect(paid.instrument).toEqual({
        instrumentId: 6,
        slug: "btc-usd",
        display: "BTC",
      });
      const dev = await read(
        PH(),
        await PH().call("?interval=1h&days=3650", keyHeaders(devKey())),
      );
      expect(dev).toMatchObject({ days: 400, maxDays: 400 });
    });

    it("不认识的品种 404", async () => {
      for (const r of [PL(), PH()]) {
        const res = await r.call("?instrument=doge-usd");
        expect(res.status, r.name).toBe(404);
        expect(await read(r, res)).toEqual({
          error: "unknown instrument: doge-usd",
        });
      }
    });
  });

  it("带 key 按 key 每分钟 120 次,各条端点共用", async () => {
    const key = keyHeaders(devKey());
    for (let i = 0; i < 120; i++) {
      const r = ROUTES[i % ROUTES.length];
      expect((await r.call("", key)).status, r.name).toBe(200);
    }
    const res = await route("/api/data/whales").call("", key);
    expect(res.status).toBe(429);
    expect(
      (await route("/api/data/whales").call("", keyHeaders(devKey()))).status,
    ).toBe(200);
  });
});
