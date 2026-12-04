import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONDITIONS } from "../alertConditions";
import { runAlertCycle } from "../alertEngine";
import { openDb, type DB } from "../db";
import { FEED_KINDS } from "../overviewRules";
import { dedupKey } from "../trades";
import type { Trade } from "../types";
import { readWhaleFeed, type FeedItem } from "../whaleFeed";
import { WhaleStreamHub, type StreamSink } from "../whaleStream";
import { DEFAULT_ORDER_ENGINE, setOrderEngineConfig } from "./config";
import { OrderEngine } from "./engine";
import { groupTrades, ORDER_ROW_FILLS, readFeedOrders } from "./feedOrders";
import { CASE_EXPECTED, DEC03_ENGINE_FEED } from "./fixtures/cases";
import { fakeWallet } from "./fixtures/dec03";
import {
  FEED_VIEW_NOW,
  FEED_VIEW_QUERIES,
  SCAN_VIEW_QUERIES,
  SCAN_VIEW_TRADES,
  feedViewTrade,
  seedFeedViewDb,
} from "./fixtures/feedView";
import { sessionize } from "./sessionize";

// 「按成交、按订单」两种视图（拆单聚合 S18，P16）的验收：
//   1. 两个接口不带 view 时，种子库上的响应和改动之前录下的逐字节相同；
//   2. 按订单时案例 A 是一行：$259,307、4 笔、42 秒，展开是 4 笔；
//   3. 最小金额比的是合计；
//   4. 引擎上线之前的老行现切，和 sessionize() 的输出一致，合计是下限；
//   5. view 认不出来答 400（地址栏和本机那一半在 app/filters/feedViewStore.test.ts）；
//   6. 实时流的 item 事件和改动之前录下的相同。

vi.mock("../polymarket", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../polymarket")>();
  return {
    ...actual,
    getTradesWindowDeep: async () => ({
      trades: SCAN_VIEW_TRADES,
      truncated: false,
      effectiveSinceSec: undefined,
    }),
  };
});

const NOW = FEED_VIEW_NOW;
const dir = mkdtempSync(join(tmpdir(), "feed-view-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const golden = JSON.parse(
  readFileSync(join(__dirname, "fixtures/feedFillView.golden.json"), "utf8"),
) as { whaleFeed: Record<string, string>; scan: Record<string, string> };

const wallet = (n: number): string => `0xfeed${String(n).padStart(36, "0")}`;
const tx = (n: number): string => `0xfeed${String(n).padStart(60, "0")}`;

type Route = { GET: (req: Request) => Promise<Response> };

/** 接口的一次请求：状态码和正文，和录基准时的写法一样。 */
async function call(route: Route, path: string): Promise<string> {
  const res = await route.GET(new Request(`http://localhost${path}`));
  return `${res.status} ${await res.text()}`;
}

async function json(
  route: Route,
  path: string,
): Promise<{ status: number; body: any }> {
  const res = await route.GET(new Request(`http://localhost${path}`));
  return { status: res.status, body: await res.json() };
}

describe("两个接口（种子库，此刻 2026-12-03 12:00 UTC）", () => {
  let whale: Route;
  let scan: Route;

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW * 1000);
    process.env.DASH_DB = join(dir, "seed.sqlite");
    const db = openDb(process.env.DASH_DB);
    seedFeedViewDb(db);
    db.close();
    whale = await import("../../app/api/whale-feed/route");
    scan = await import("../../app/api/scan/route");
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  describe("验收 1：不带 view 时和改动之前逐字节相同", () => {
    it.each(FEED_VIEW_QUERIES)("鲸鱼动态 %j", async (q) => {
      expect(await call(whale, `/api/whale-feed${q}`)).toBe(
        golden.whaleFeed[q],
      );
    });

    it.each(SCAN_VIEW_QUERIES)("成交页 %j", async (q) => {
      expect(await call(scan, `/api/scan${q}`)).toBe(golden.scan[q]);
    });

    it("明说 view=fill 也一样", async () => {
      expect(await call(whale, "/api/whale-feed?minUsd=50000&view=fill")).toBe(
        golden.whaleFeed["?minUsd=50000"],
      );
      expect(await call(scan, "/api/scan?minUsd=5000&view=fill")).toBe(
        golden.scan["?minUsd=5000"],
      );
    });

    it("基准里有引擎合单那两笔，按成交时还是各自一行", () => {
      const feed = JSON.parse(golden.whaleFeed[""].slice(4)) as {
        items: FeedItem[];
      };
      const w3 = feed.items.filter((i) => i.wallet === wallet(3));
      expect(w3.map((i) => Math.round(i.usd))).toEqual([30_000, 11_000]);
      expect(w3.every((i) => !("order" in i))).toBe(true);
    });
  });

  describe("验收 5：view 认不出来答 400", () => {
    it.each(["orders", "", "FILL", "order,fill"])(
      "鲸鱼动态 view=%j",
      async (v) => {
        expect(await json(whale, `/api/whale-feed?view=${v}`)).toEqual({
          status: 400,
          body: { error: "bad view" },
        });
      },
    );

    it.each(["orders", "", "Order"])("成交页 view=%j", async (v) => {
      expect(await json(scan, `/api/scan?view=${v}`)).toEqual({
        status: 400,
        body: { error: "bad view" },
      });
    });

    it("别的参数错了还是原来那句", async () => {
      expect(await json(whale, "/api/whale-feed?kind=nope&view=order")).toEqual(
        {
          status: 400,
          body: { error: "bad kind, minUsd, win or wide" },
        },
      );
    });
  });

  describe("鲸鱼动态按订单", () => {
    it("一行一张合单：引擎合单用合单的合计（含抓取下限以下的、不含挂单成交），没归到合单的现切", async () => {
      const { status, body } = await json(whale, "/api/whale-feed?view=order");
      expect(status).toBe(200);
      expect(body.view).toBe("order");
      expect(body.orderRule).toEqual({ gapSec: 120, maxSpanSec: 600 });
      const trades = (body.items as FeedItem[]).filter(
        (i) => i.kind === "trade",
      );
      expect(
        trades.map((i) => [i.wallet?.slice(-1), Math.round(i.usd), i.ts - NOW]),
      ).toEqual([
        ["3", 44_000, -560],
        ["1", 53_000, -1730],
        ["2", 12_000, -3000],
        ["4", 60_000, -7200],
        ["6", 26_000, -17_700],
        ["6", 25_000, -18_000],
      ]);
      const [w3, w1, w2] = trades;
      expect(w3.key).toBe("order:1");
      expect(w3.price).toBeCloseTo(
        44_000 / (11_000 / 0.3 + 30_000 / 0.31 + 3_000 / 0.31),
        9,
      );
      expect(w3.order).toEqual({
        id: 1,
        mode: "shadow",
        fills: 3,
        firstTs: NOW - 600,
        lastTs: NOW - 560,
        atLeast: false,
        items: [
          { ts: NOW - 600, usd: 11_000, price: 0.3 },
          { ts: NOW - 590, usd: 30_000, price: 0.31 },
          { ts: NOW - 560, usd: 3_000, price: 0.31 },
        ],
        more: 0,
      });
      expect(w1.key).toBe(
        `order:s:${dedupKey(feedViewTrade({ n: 1, ago: 1800, w: 1, m: 1, side: "BUY", usd: 15_000, price: 0.41 }))}`,
      );
      expect(w1.order).toMatchObject({
        id: null,
        mode: null,
        fills: 3,
        firstTs: NOW - 1800,
        lastTs: NOW - 1730,
        atLeast: true,
        more: 0,
      });
      expect(
        w1.order?.items.map((f) => [f.ts - NOW, Math.round(f.usd), f.price]),
      ).toEqual([
        [-1800, 15_000, 0.41],
        [-1760, 20_000, 0.42],
        [-1730, 18_000, 0.42],
      ]);
      expect(w2).toMatchObject({ smart: true, side: "SELL" });
      // 别的几类不变。
      expect(
        (body.items as FeedItem[])
          .filter((i) => i.kind !== "trade")
          .map((i) => i.key),
      ).toEqual([
        "combo:combo-1",
        `group:consensus:0xc0de${"0".repeat(59)}1:0:3`,
      ]);
    });

    it("验收 3：最小金额比的是合计（三笔各不到 5 万、合计 5.3 万的在「5 万以上」里）", async () => {
      const fill = JSON.parse(golden.whaleFeed["?minUsd=50000"].slice(4)) as {
        items: FeedItem[];
      };
      expect(fill.items.map((i) => i.wallet)).toEqual([wallet(4)]);
      const { body } = await json(
        whale,
        "/api/whale-feed?minUsd=50000&view=order",
      );
      expect(
        (body.items as FeedItem[]).map((i) => [i.wallet, Math.round(i.usd)]),
      ).toEqual([
        [wallet(1), 53_000],
        [wallet(4), 60_000],
      ]);
    });

    it("时间窗和种类照旧：4 小时、只看大单", async () => {
      const { body } = await json(
        whale,
        "/api/whale-feed?kind=trade&minUsd=10000&win=4h&view=order",
      );
      expect(
        (body.items as FeedItem[]).map((i) => i.wallet?.slice(-1)),
      ).toEqual(["3", "1", "2", "4"]);
      expect(body.more).toBe(false);
    });
  });

  describe("成交页按订单", () => {
    it("底线 $10K：先按方向筛再现切，合计只算底线以上的；一行的时刻是最后一笔", async () => {
      const { status, body } = await json(scan, "/api/scan?view=order");
      expect(status).toBe(200);
      expect(body).toMatchObject({
        view: "order",
        floorUsd: 10_000,
        orderRule: { gapSec: 120, maxSpanSec: 600 },
      });
      const rows = body.trades as any[];
      expect(
        rows.map((r) => [
          r.wallet.slice(-1),
          Math.round(r.usd),
          r.ts - NOW,
          r.order.fills,
        ]),
      ).toEqual([
        ["3", 41_000, -590, 2],
        ["1", 53_000, -1730, 3],
        ["2", 12_000, -3000, 1],
        ["4", 60_000, -7200, 1],
        ["6", 26_000, -17_700, 1],
        ["6", 25_000, -18_000, 1],
      ]);
      const w1 = rows[1];
      expect(w1.txHash).toBe("");
      expect(w1.price).toBeCloseTo(
        53_000 / (15_000 / 0.41 + 20_000 / 0.42 + 18_000 / 0.42),
        6,
      );
      expect(w1.order).toMatchObject({
        key: `${wallet(1)}:tok-1:BUY:${NOW - 1800}`,
        firstTs: NOW - 1800,
        lastTs: NOW - 1730,
        more: 0,
      });
      expect(
        w1.order.items.map((f: any) => [
          f.ts - NOW,
          Math.round(f.usd),
          f.txHash,
        ]),
      ).toEqual([
        [-1800, 15_000, tx(1)],
        [-1760, 20_000, tx(2)],
        [-1730, 18_000, tx(3)],
      ]);
      // 一笔的合单：成交哈希照旧。
      expect(rows[2].txHash).toBe(tx(4));
      expect(body.stats.count).toBe(6);
      expect(Math.round(body.stats.maxTrade.usd)).toBe(60_000);
    });

    it("底线跟着最小金额走：$5K 时 $6K 那一笔算进去，$3K 那一笔不算", async () => {
      const { body } = await json(scan, "/api/scan?minUsd=5000&view=order");
      expect(body.floorUsd).toBe(5_000);
      const w1 = (body.trades as any[]).find((r) => r.wallet === wallet(1));
      expect(Math.round(w1.usd)).toBe(59_000);
      expect(w1.order.fills).toBe(4);
      expect((body.trades as any[]).some((r) => r.wallet === wallet(7))).toBe(
        false,
      );
    });

    it("验收 3：最小金额比的是合计，方向先筛", async () => {
      const { body } = await json(
        scan,
        "/api/scan?minUsd=50000&side=BUY&view=order",
      );
      expect(
        (body.trades as any[]).map((r) => [r.wallet, Math.round(r.usd)]),
      ).toEqual([
        [wallet(1), 53_000],
        [wallet(4), 60_000],
      ]);
    });
  });
});

// ------------------------------------------------------------------ 12 月 3 日整份夹具

const LAG = 5;
const STEP = 4;
const visible = (feed: readonly Trade[], nowSec: number): Trade[] =>
  feed
    .filter((t) => t.timestamp + LAG <= nowSec && t.timestamp >= nowSec - 3600)
    .sort((a, b) => b.timestamp - a.timestamp);
const FIRST = DEC03_ENGINE_FEED[0].timestamp;
const LAST = DEC03_ENGINE_FEED[DEC03_ENGINE_FEED.length - 1].timestamp;
const START = FIRST - 10;
const END = LAST + 300;
const CASE_A_FIRST = 1_796_264_212;

/** 逐笔规则从 START 跑到 END（不推送）；engine 为真时合单引擎跟着跑（影子期）。 */
async function runFixture(db: DB, engine: boolean): Promise<void> {
  const eng = engine ? new OrderEngine({ db }) : null;
  eng?.start(START, DEFAULT_ORDER_ENGINE.maxSpanSec, START);
  for (let now = START; now <= END; now += STEP) {
    const trades = visible(DEC03_ENGINE_FEED, now);
    await runAlertCycle({
      db,
      fetchTrades: async () => [...trades],
      conditions: DEFAULT_CONDITIONS,
      getAges: async () => ({}),
      minTimestamp: START,
      nowSec: now,
      onMatched: eng?.noteMatched,
    });
    await eng?.runRound({
      trades,
      conditions: DEFAULT_CONDITIONS,
      config: DEFAULT_ORDER_ENGINE,
      nowSec: now,
    });
  }
}

const orderView = (db: DB) =>
  readWhaleFeed(db, END, {
    kind: "trade",
    minUsd: 2_000,
    limit: 240,
    windowSec: 86_400,
    view: "order",
  });

describe("验收 2：引擎跑过 12 月 3 日的夹具，案例 A 是一行", () => {
  it("$259,307、4 笔、42 秒，展开是 4 笔成交", async () => {
    const db = openDb(":memory:");
    await runFixture(db, true);
    const feed = orderView(db);
    const a = feed.items.filter(
      (i) =>
        i.wallet === fakeWallet(5).toLowerCase() &&
        i.order?.firstTs === CASE_A_FIRST,
    );
    expect(a).toHaveLength(1);
    const row = a[0];
    expect(Math.round(row.usd)).toBe(CASE_EXPECTED.A.usd);
    expect(row.order).toMatchObject({
      fills: CASE_EXPECTED.A.fills,
      lastTs: CASE_A_FIRST + CASE_EXPECTED.A.durationSec,
      atLeast: false,
      more: 0,
      mode: "shadow",
    });
    expect(row.order!.lastTs - row.order!.firstTs).toBe(42);
    // 按成交时间排；同一秒的两笔按去重键排，这里只比它俩的金额集合。
    const items = row.order!.items;
    expect(items.map((f) => f.ts - CASE_A_FIRST)).toEqual([0, 0, 30, 42]);
    expect(
      items
        .slice(0, 2)
        .map((f) => Math.round(f.usd))
        .sort((x, y) => x - y),
    ).toEqual([10_311, 137_621]);
    expect(items.slice(2).map((f) => Math.round(f.usd))).toEqual([
      13_053, 98_321,
    ]);
    expect(row.price).toBeCloseTo(0.57, 6);
    // 按成交时同一张合单是 4 行。
    const fills = readWhaleFeed(db, END, {
      kind: "trade",
      minUsd: 2_000,
      limit: 240,
      windowSec: 86_400,
    }).items.filter(
      (i) =>
        i.wallet === fakeWallet(5).toLowerCase() &&
        i.ts >= CASE_A_FIRST &&
        i.ts <= CASE_A_FIRST + 42,
    );
    expect(fills).toHaveLength(4);
    db.close();
  });

  it("所有归到合单的行：合计、笔数、首末时刻都是合单表里的", async () => {
    const db = openDb(":memory:");
    await runFixture(db, true);
    const rows = orderView(db).items.filter((i) => i.order?.id != null);
    expect(rows.length).toBeGreaterThan(0);
    const get = db.prepare(
      "SELECT usd, fills, first_ts AS firstTs, last_ts AS lastTs FROM orders WHERE id = ?",
    );
    for (const r of rows) {
      const o = get.get(r.order!.id) as {
        usd: number;
        fills: number;
        firstTs: number;
        lastTs: number;
      };
      expect([
        r.usd,
        r.order!.fills,
        r.order!.firstTs,
        r.order!.lastTs,
        r.ts,
      ]).toEqual([o.usd, o.fills, o.firstTs, o.lastTs, o.lastTs]);
      expect(r.order!.items.length).toBe(Math.min(o.fills, ORDER_ROW_FILLS));
    }
    db.close();
  });
});

describe("验收 4：引擎上线之前的老行现切", () => {
  it("和 sessionize() 在同一批大额行上的输出一致，合计是下限", async () => {
    const db = openDb(":memory:");
    await runFixture(db, false);
    const rows = db
      .prepare(
        "SELECT payload, created_at AS ts FROM alerts WHERE type IN ('large', 'smart') ORDER BY id",
      )
      .all() as { payload: string; ts: number }[];
    expect(rows.length).toBeGreaterThan(10);
    const fills = rows.map((r) => {
      const t = JSON.parse(r.payload) as Trade;
      return {
        wallet: t.proxyWallet,
        asset: t.asset,
        side: t.side,
        ts: r.ts,
        usd: t.size * t.price,
      };
    });
    const expected = sessionize(fills, DEFAULT_ORDER_ENGINE)
      .map((s) => ({
        wallet: s.fills[0].wallet.toLowerCase(),
        firstTs: s.firstTs,
        lastTs: s.lastTs,
        fills: s.fills.length,
        usd: Math.round(s.fills.reduce((a, f) => a + f.usd, 0) * 100) / 100,
      }))
      .sort((a, b) => b.lastTs - a.lastTs || b.usd - a.usd);
    const got = orderView(db)
      .items.map((i) => ({
        wallet: i.wallet,
        firstTs: i.order!.firstTs,
        lastTs: i.order!.lastTs,
        fills: i.order!.fills,
        usd: Math.round(i.usd * 100) / 100,
      }))
      .sort((a, b) => b.lastTs - a.lastTs || b.usd - a.usd);
    expect(got).toEqual(expected);
    const items = orderView(db).items;
    expect(
      items.every((i) => i.order?.atLeast === true && i.order.id == null),
    ).toBe(true);
    // 案例 A 的 4 笔都过门槛：现切出来也是一行 4 笔。
    const a = items.find((i) => i.order?.firstTs === CASE_A_FIRST)!;
    expect(a.order!.fills).toBe(4);
    expect(Math.round(a.usd)).toBe(CASE_EXPECTED.A.usd);
    db.close();
  });

  it("间隔读合单引擎的配置：改成 20 秒，案例 A 切成两张（0、0 秒和 30、42 秒）", async () => {
    const db = openDb(":memory:");
    await runFixture(db, false);
    setOrderEngineConfig(db, { ...DEFAULT_ORDER_ENGINE, gapSec: 20 }, END);
    const feed = orderView(db);
    expect(feed.orderRule).toEqual({ gapSec: 20, maxSpanSec: 600 });
    const a = feed.items.filter(
      (i) =>
        i.wallet === fakeWallet(5).toLowerCase() &&
        i.order!.firstTs >= CASE_A_FIRST &&
        i.order!.firstTs <= CASE_A_FIRST + 42,
    );
    expect(
      a.map((i) => [i.order!.firstTs - CASE_A_FIRST, i.order!.fills]),
    ).toEqual([
      [30, 2],
      [0, 2],
    ]);
    db.close();
  });
});

describe("品类页：按订单时按品类筛", () => {
  /** 案例 A 的市场（Knicks vs. Bucks）记成 Crypto，夹具里别的市场都记成 Sports。 */
  const CASE_A_CID = "0x7544c9c8";
  function categorize(db: DB): void {
    const ins = db.prepare(
      `INSERT INTO market_latest (condition_id, rank, seen_at, title, category)
       VALUES (?, ?, ?, ?, ?)`,
    );
    const cids = [...new Set(DEC03_ENGINE_FEED.map((t) => t.conditionId))];
    cids.forEach((c, i) =>
      ins.run(c, i + 1, END - 60, c, c === CASE_A_CID ? "Crypto" : "Sports"),
    );
  }
  const pick = (db: DB, cat: string) =>
    readWhaleFeed(db, END, {
      kind: "trade",
      minUsd: 2_000,
      limit: 240,
      windowSec: 86_400,
      view: "order",
      cat,
    });

  for (const engine of [true, false]) {
    it(`${engine ? "归到合单的行" : "现切的行"}：只留这个品类的市场，一行和不筛时一样`, async () => {
      const db = openDb(":memory:");
      await runFixture(db, engine);
      categorize(db);
      const all = orderView(db);
      expect(all.more).toBe(false);
      const crypto = pick(db, "Crypto");
      expect(crypto.items.length).toBeGreaterThan(0);
      expect(crypto.items.every((i) => (i.order?.id != null) === engine)).toBe(
        true,
      );
      expect(crypto.items).toEqual(
        all.items.filter((i) => i.conditionId === CASE_A_CID),
      );
      expect(pick(db, "Sports").items).toEqual(
        all.items.filter((i) => i.conditionId !== CASE_A_CID),
      );
      db.close();
    });
  }

  it("品类那一段认的是提醒行的载荷：合单表哪天也有了 payload 这一列，照样能筛", async () => {
    const db = openDb(":memory:");
    await runFixture(db, true);
    categorize(db);
    db.exec("ALTER TABLE order_fills ADD COLUMN payload TEXT");
    expect(pick(db, "Crypto").items.map((i) => i.conditionId)).toEqual(
      orderView(db)
        .items.filter((i) => i.conditionId === CASE_A_CID)
        .map((i) => i.conditionId),
    );
    db.close();
  });
});

describe("readFeedOrders 的边角", () => {
  it("翻满上限时 capped 为真，接口的 more 跟着为真", () => {
    const db = openDb(":memory:");
    const ins = db.prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)",
    );
    db.transaction(() => {
      for (let i = 0; i < 20_001; i++) {
        const t = feedViewTrade({
          n: 1000 + i,
          ago: 10 + (i % 3000),
          w: 100 + i,
          m: 1,
          side: "BUY",
          usd: 12_000,
          price: 0.5,
        });
        ins.run(`k${i}`, JSON.stringify(t), t.timestamp);
      }
    })();
    const r = readFeedOrders(db, {
      since: NOW - 86_400,
      minUsd: 0,
      take: 61,
      cat: { sql: "", args: [] },
      rule: { gapSec: 120, maxSpanSec: 600 },
    });
    expect(r.capped).toBe(true);
    expect(r.rows).toHaveLength(61);
    expect(readWhaleFeed(db, NOW, { kind: "trade", view: "order" }).more).toBe(
      true,
    );
    db.close();
  });

  it("一张合单超过 30 笔：只带前 30 笔，另有的给个数", () => {
    const trades: Trade[] = [];
    for (let i = 0; i < 35; i++) {
      trades.push(
        feedViewTrade({
          n: 500 + i,
          ago: 400 - i * 5,
          w: 9,
          m: 9,
          side: "BUY",
          usd: 10_000,
          price: 0.5,
        }),
      );
    }
    const db = openDb(":memory:");
    const ins = db.prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)",
    );
    for (const t of trades)
      ins.run(dedupKey(t), JSON.stringify(t), t.timestamp);
    const row = readWhaleFeed(db, NOW, { kind: "trade", view: "order" })
      .items[0];
    expect(row.order).toMatchObject({ fills: 35, more: 5, atLeast: true });
    expect(row.order!.items).toHaveLength(ORDER_ROW_FILLS);
    expect(row.order!.items[0].ts).toBe(NOW - 400);
    db.close();
  });

  it("groupTrades：同一钱包同一结果同一方向，间隔和最长时长按给的规则", () => {
    const t = (n: number, ago: number, side: "BUY" | "SELL" = "BUY", w = 1) =>
      feedViewTrade({ n, ago, w, m: 1, side, usd: 10_000, price: 0.5 });
    const got = groupTrades(
      [
        t(1, 1000),
        t(2, 950),
        t(3, 900, "SELL"),
        t(4, 700),
        t(5, 690, "BUY", 2),
      ],
      { gapSec: 120, maxSpanSec: 600 },
    );
    expect(
      got.map((o) => [
        o.key.split(":").slice(1).join(":"),
        o.fills.length,
        o.usd,
      ]),
    ).toEqual([
      [`tok-1:BUY:${NOW - 1000}`, 2, 20_000],
      [`tok-1:SELL:${NOW - 900}`, 1, 10_000],
      [`tok-1:BUY:${NOW - 700}`, 1, 10_000],
      [`tok-1:BUY:${NOW - 690}`, 1, 10_000],
    ]);
  });
});

describe("验收 6：实时流的 item 事件和改动之前相同", () => {
  it("种子库上补发和新推的逐条相同（没有 order 这一项，金额是单笔的）", () => {
    const path = join(dir, "stream.sqlite");
    const db0 = openDb(path);
    seedFeedViewDb(db0);
    db0.close();
    let clock = NOW;
    const hub = new WhaleStreamHub({
      openDb: () => openDb(path),
      now: () => clock,
      autoPoll: false,
      newRun: () => "run00001",
      log: () => {},
    });
    const frames: string[] = [];
    const dec = new TextDecoder();
    const sink: StreamSink = {
      write(chunk: Uint8Array) {
        frames.push(dec.decode(chunk));
        return true;
      },
      close() {},
      abort() {},
    };
    hub.attach(
      {
        subject: "apikey:1",
        keyId: null,
        busTypes: null,
        kinds: [...FEED_KINDS],
        minUsd: 2_000,
        cat: null,
        since: NOW - 3600,
        lastEventId: null,
      },
      sink,
    );
    const db1 = openDb(path);
    const t = feedViewTrade({
      n: 13,
      ago: -5,
      w: 3,
      m: 3,
      side: "BUY",
      usd: 21_000,
      price: 0.32,
    });
    db1
      .prepare(
        "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)",
      )
      .run(dedupKey(t), JSON.stringify(t), t.timestamp);
    db1.close();
    clock = NOW + 10;
    hub.tick();
    const items = frames
      .filter((f) => f.includes("event: item"))
      .map((f) => {
        const lines = f.trimEnd().split("\n");
        const field = (k: string) =>
          lines.find((l) => l.startsWith(`${k}: `))?.slice(k.length + 2) ??
          null;
        return { id: field("id"), data: field("data") };
      });
    const want = JSON.parse(
      readFileSync(join(__dirname, "fixtures/feedStream.golden.json"), "utf8"),
    ) as { id: string; data: string }[];
    expect(items).toEqual(want);
    expect(items.some((i) => i.data!.includes('"order"'))).toBe(false);
  });
});
