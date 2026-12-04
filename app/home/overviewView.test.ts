import { describe, expect, it } from "vitest";
import type { BoardRow, MarketsBoard } from "../../lib/marketsBoard";
import type { Overview } from "../../lib/overview";
import {
  FEED_KINDS,
  FEED_LIMIT,
  FEED_WIDE_LIMIT,
} from "../../lib/overviewRules";
import { DEFAULT_SITE_FILTER, FILTER_WINDOWS } from "../../lib/siteFilterRules";
import type { FeedItem, WhaleFeed } from "../../lib/whaleFeed";
import {
  categoryRows,
  FEED_SOURCE,
  feedAction,
  feedHref,
  feedMatches,
  feedTone,
  HEAT_CAP,
  HEAT_MAX_PCT,
  HEAT_MIN_PCT,
  heatCells,
  heatTone,
  listsMatch,
  listsOfBoard,
  listsOfOverview,
  sameLocalDay,
  shortWallet,
  watchedFeedItems,
} from "./overviewView";

const item = (over: Partial<FeedItem>): FeedItem => ({
  key: "k",
  kind: "trade",
  ts: 0,
  usd: 10_000,
  wallet: null,
  name: null,
  status: null,
  title: "Market?",
  outcome: null,
  conditionId: null,
  eventSlug: null,
  side: null,
  price: null,
  smart: false,
  move: null,
  wallets: null,
  cohort: false,
  tierUsd: null,
  ...over,
});

const row = (over: Partial<BoardRow>): BoardRow =>
  ({
    conditionId: "0xabc",
    slug: "slug",
    title: "Title?",
    category: null,
    vol24: 1000,
    vol1w: null,
    volTotal: null,
    ch5m: null,
    ch30m: null,
    ch1h: null,
    ch4h: null,
    ch24h: 0.02,
    ch7d: null,
    price: 0.4,
    shortWindow: false,
    sports: false,
    endTs: null,
    startTs: null,
    umaStatus: null,
    ...over,
  }) as BoardRow;

const NOW = 1_800_000_000;

const board = (rows: BoardRow[], over: Partial<MarketsBoard> = {}) =>
  ({
    nowSec: NOW,
    asOf: NOW - 60,
    stale: false,
    flowWindowHours: 24,
    flowMinUsd: 2000,
    flowHours: 24,
    priceRefs: { "5m": NOW - 360, "30m": NOW - 1860, "4h": null },
    quietSpan: null,
    sparkSlots: 42,
    rows,
    ...over,
  }) as MarketsBoard;

describe("跟着筛选走的几张榜", () => {
  const rows = [
    row({ conditionId: "0x1", category: "Politics", vol24: 9000 }),
    row({ conditionId: "0x2", category: "Sports", vol24: 8000, ch24h: -0.3 }),
    row({ conditionId: "0x3", category: "Sports", vol24: 7000, ch24h: 0.1 }),
    row({ conditionId: "0x4", category: null, vol24: 6000, ch24h: 0.001 }),
    // 成交太小:自选了也不上榜(和总表默认藏起来的是同一批)。
    row({ conditionId: "0x5", category: "Sports", vol24: 500, ch24h: 0.5 }),
  ];

  it("服务端排好的那一份:原样拿来,记成「没按自选筛」", () => {
    const o = {
      asOf: NOW - 60,
      stale: false,
      cat: "Sports",
      markets: 3,
      movers: { "24h": [] },
      priceRefs: { "5m": null, "30m": null, "4h": null },
      quietSpan: null,
      surge: [],
      calendar: { events: 0, items: [] },
      ending: { markets: 0, events: 0 },
      top: rows.slice(1, 3),
      flowWindowHours: 4,
      flowMinUsd: 10_000,
      flowHours: 3,
      sparkSlots: 42,
      // 首页别的块要的东西不进这一份。
      kpi: { anything: 1 },
      categories: { refAt: null, rows: [] },
    } as unknown as Overview;
    const l = listsOfOverview(o);
    expect(l).toEqual({
      asOf: NOW - 60,
      stale: false,
      cat: "Sports",
      watch: false,
      markets: 3,
      movers: o.movers,
      priceRefs: o.priceRefs,
      quietSpan: null,
      surge: [],
      calendar: o.calendar,
      ending: { markets: 0, events: 0 },
      top: o.top,
      flowWindowHours: 4,
      flowMinUsd: 10_000,
      flowHours: 3,
      sparkSlots: 42,
    });
  });

  it("「只看自选」:在浏览器里从整张表排,只留自选的、够大的", () => {
    const l = listsOfBoard(
      board(rows),
      null,
      new Set(["0x2", "0x3", "0x4", "0x5", "0xnot-in-table"]),
    );
    expect(l.watch).toBe(true);
    expect(l.cat).toBeNull();
    expect(l.markets).toBe(3);
    expect(l.top.map((r) => r.conditionId)).toEqual(["0x2", "0x3", "0x4"]);
    // 24 小时的异动榜:变得最多的在前,±0.5¢ 以内的不上榜。
    expect(l.movers["24h"]?.map((m) => m.conditionId)).toEqual(["0x2", "0x3"]);
    // 4 小时前那一轮没拍到:这个窗口没有数,不是「没有异动」。
    expect(l.movers["4h"]).toBeNull();
    expect(l.priceRefs["4h"]).toBeNull();
    expect(l.flowWindowHours).toBe(24);
    expect(l.flowMinUsd).toBe(2000);
    expect(l.sparkSlots).toBe(42);
  });

  it("「只看自选」再加品类:两样都要对上", () => {
    const watch = new Set(["0x1", "0x2", "0x4"]);
    expect(
      listsOfBoard(board(rows), "Sports", watch).top.map((r) => r.conditionId),
    ).toEqual(["0x2"]);
    expect(
      listsOfBoard(board(rows), "other", watch).top.map((r) => r.conditionId),
    ).toEqual(["0x4"]);
    const none = listsOfBoard(board(rows), "Crypto", watch);
    expect(none.markets).toBe(0);
    expect(none.top).toEqual([]);
    expect(none.cat).toBe("Crypto");
  });

  it("还没有自选:榜是空的,不是全部市场", () => {
    const l = listsOfBoard(board(rows), null, new Set());
    expect(l.markets).toBe(0);
    expect(l.top).toEqual([]);
    expect(l.movers["24h"]).toBeNull();
  });

  it("手上这一份是不是现在这组筛选的", () => {
    const l = listsOfBoard(board(rows), "Sports", new Set(["0x2"]));
    const f = { ...DEFAULT_SITE_FILTER, cat: "Sports", watch: true };
    expect(listsMatch(l, f)).toBe(true);
    expect(listsMatch(l, { ...f, watch: false })).toBe(false);
    expect(listsMatch(l, { ...f, cat: null })).toBe(false);
    expect(listsMatch(l, { ...f, cat: "Politics" })).toBe(false);
    // 大单净流看多久、多少钱起,是这一份数据自己带着的:换了还没回来就是对不上。
    expect(listsMatch(l, { ...f, win: "4h" })).toBe(false);
    expect(listsMatch(l, { ...f, min: 10_000 })).toBe(false);
    const wide = listsOfBoard(
      board(rows, { flowWindowHours: 168, flowMinUsd: 50_000 }),
      "Sports",
      new Set(["0x2"]),
    );
    expect(listsMatch(wide, { ...f, win: "7d", min: 50_000 })).toBe(true);
  });
});

describe("categoryRows", () => {
  it("占比按全部品类的 24h 成交算;变化和 24 小时前那个整点比", () => {
    expect(
      categoryRows([
        {
          category: "Politics",
          markets: 3,
          vol24: 600,
          oi: 90,
          vol24Ref: 400,
          week: { from: 40, points: [500, 600] },
        },
        {
          category: "Sports",
          markets: 2,
          vol24: 300,
          oi: null,
          vol24Ref: 400,
          week: null,
        },
        {
          category: "",
          markets: 1,
          vol24: 100,
          oi: null,
          vol24Ref: null,
          week: null,
        },
      ]),
    ).toEqual([
      {
        key: "Politics",
        markets: 3,
        vol24: 600,
        oi: 90,
        share: 0.6,
        change: 0.5,
        week: { from: 40, points: [500, 600] },
      },
      {
        key: "Sports",
        markets: 2,
        vol24: 300,
        oi: null,
        share: 0.3,
        change: -0.25,
        week: null,
      },
      {
        key: "",
        markets: 1,
        vol24: 100,
        oi: null,
        share: 0.1,
        change: null,
        week: null,
      },
    ]);
  });

  it("没有成交读数就没有占比和变化;参照是 0 不除", () => {
    expect(
      categoryRows([
        {
          category: "A",
          markets: 1,
          vol24: null,
          oi: null,
          vol24Ref: 50,
          week: null,
        },
        {
          category: "B",
          markets: 1,
          vol24: 0,
          oi: null,
          vol24Ref: 0,
          week: null,
        },
      ]),
    ).toEqual([
      {
        key: "A",
        markets: 1,
        vol24: null,
        oi: null,
        share: null,
        change: null,
        week: null,
      },
      {
        key: "B",
        markets: 1,
        vol24: 0,
        oi: null,
        share: null,
        change: null,
        week: null,
      },
    ]);
    expect(categoryRows([])).toEqual([]);
  });
});

describe("热力图", () => {
  it("只取头 n 行里有成交的;标题缺了用 slug", () => {
    const cells = heatCells(
      [
        row({ conditionId: "0x1", vol24: 500 }),
        row({ conditionId: "0x2", vol24: 0 }),
        row({ conditionId: "0x3", vol24: null }),
        row({ conditionId: "0x4", vol24: 80, title: null, ch24h: null }),
        row({ conditionId: "0x5", vol24: 70 }),
      ],
      4,
      "24h",
    );
    expect(cells).toEqual([
      { conditionId: "0x1", title: "Title?", vol24: 500, ch: 0.02, price: 0.4 },
      { conditionId: "0x4", title: "slug", vol24: 80, ch: null, price: 0.4 },
    ]);
  });

  it("颜色看所选时间窗的价格变化;面积一直是 24h 成交", () => {
    const top = [
      row({
        conditionId: "0x1",
        vol24: 500,
        ch1h: -0.01,
        ch4h: null,
        ch24h: 0.02,
        ch7d: 0.3,
      }),
    ];
    expect(
      FILTER_WINDOWS.map((w) => {
        const [c] = heatCells(top, 5, w);
        return [w, c.ch, c.vol24];
      }),
    ).toEqual([
      ["1h", -0.01, 500],
      // 4 小时前那一轮里没有它:没有读数,不是没动。
      ["4h", null, 500],
      ["24h", 0.02, 500],
      ["7d", 0.3, 500],
    ]);
  });

  it("颜色:±0.5¢ 以内持平,变得越多越深,到封顶值为止", () => {
    const cap = HEAT_CAP["24h"];
    expect(heatTone(null, cap)).toEqual({ tone: "none", pct: 0 });
    expect(heatTone(Number.NaN, cap)).toEqual({ tone: "none", pct: 0 });
    expect(heatTone(0.005, cap)).toEqual({ tone: "flat", pct: 0 });
    expect(heatTone(-0.005, cap)).toEqual({ tone: "flat", pct: 0 });
    const small = heatTone(0.006, cap);
    expect(small.tone).toBe("up");
    expect(small.pct).toBeGreaterThanOrEqual(HEAT_MIN_PCT);
    // 深浅按平方根走:四分之一个封顶值已经到了一半深。
    expect(heatTone(-cap / 4, cap)).toEqual({
      tone: "down",
      pct: Math.round((HEAT_MIN_PCT + HEAT_MAX_PCT) / 2),
    });
    // 越多越深,一路不回头。
    const steps = [0.006, 0.01, 0.02, 0.04, 0.07, cap].map(
      (ch) => heatTone(ch, cap).pct,
    );
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
    expect(new Set(steps).size).toBe(steps.length);
    expect(heatTone(cap, cap)).toEqual({ tone: "up", pct: HEAT_MAX_PCT });
    expect(heatTone(-0.9, cap)).toEqual({ tone: "down", pct: HEAT_MAX_PCT });
  });

  it("时间窗越长封顶值越宽:同一个变化,窗口越长颜色越浅", () => {
    const caps = FILTER_WINDOWS.map((w) => HEAT_CAP[w]);
    expect(caps).toEqual([0.03, 0.05, 0.1, 0.2]);
    const pcts = FILTER_WINDOWS.map((w) => heatTone(0.03, HEAT_CAP[w]).pct);
    expect(pcts[0]).toBe(HEAT_MAX_PCT);
    expect([...pcts].sort((a, b) => b - a)).toEqual(pcts);
    expect(new Set(pcts).size).toBe(pcts.length);
    // 每个窗口都是到了自己的封顶值就最深。
    for (const w of FILTER_WINDOWS) {
      expect(heatTone(-HEAT_CAP[w], HEAT_CAP[w]).pct).toBe(HEAT_MAX_PCT);
    }
  });
});

describe("鲸鱼动作流", () => {
  it("一条动作怎么说", () => {
    expect(feedAction(item({ kind: "trade", side: "BUY" }))).toBe("buy");
    expect(feedAction(item({ kind: "trade", side: "SELL" }))).toBe("sell");
    expect(feedAction(item({ kind: "trade" }))).toBe("trade");
    expect(feedAction(item({ kind: "combo", side: "SELL" }))).toBe("sell");
    expect(feedAction(item({ kind: "move", move: "exit" }))).toBe("exit");
    expect(feedAction(item({ kind: "move", move: "open" }))).toBe("open");
    expect(feedAction(item({ kind: "consensus" }))).toBe("consensus");
    expect(feedAction(item({ kind: "consensus", cohort: true }))).toBe(
      "cohort",
    );
    expect(feedAction(item({ kind: "accum" }))).toBe("accum");
    expect(feedAction(item({ kind: "win" }))).toBe("win");
  });

  it("钱进去是绿,出来是红,方向不知道是灰", () => {
    expect(
      (["buy", "open", "add", "consensus", "cohort", "accum", "win"] as const)
        .map(feedTone)
        .every((x) => x === "up"),
    ).toBe(true);
    expect((["sell", "reduce", "exit"] as const).map(feedTone)).toEqual([
      "down",
      "down",
      "down",
    ]);
    expect(feedTone("trade")).toBe("flat");
  });

  it("点了去哪:市场卡、事件页,都没有就不是链接", () => {
    expect(feedHref(item({ conditionId: "0xabc", eventSlug: "e" }))).toBe(
      "/market/0xabc",
    );
    expect(feedHref(item({ eventSlug: "who wins?" }))).toBe(
      "/event/who%20wins%3F",
    );
    expect(feedHref(item({}))).toBeNull();
  });

  it("每一种动作都有一个能看全的页面", () => {
    for (const kind of FEED_KINDS) {
      expect(FEED_SOURCE[kind]).toMatch(/^\/[a-z]+$/);
    }
  });

  it("钱包地址缩写", () => {
    expect(shortWallet("0x1234567890abcdef1234567890abcdef12345678")).toBe(
      "0x1234…5678",
    );
    expect(shortWallet("0x1234")).toBe("0x1234");
  });

  it("手上这一份动作流是不是页面现在想要的", () => {
    const feed = {
      nowSec: NOW,
      kind: "all",
      minUsd: 10_000,
      cat: "Sports",
      since: NOW - 4 * 3600,
      limit: FEED_LIMIT,
      items: [],
      more: false,
      movesAt: null,
      movesStale: false,
    } as WhaleFeed;
    const want = {
      kind: "all" as const,
      minUsd: 10_000,
      cat: "Sports",
      windowSec: 4 * 3600,
      limit: FEED_LIMIT,
      view: "fill" as const,
    };
    expect(feedMatches(feed, want)).toBe(true);
    // 按订单(拆单聚合 S18):手上是按成交的那一份,就不能当按订单的用,反过来也一样。
    expect(feedMatches(feed, { ...want, view: "order" })).toBe(false);
    const byOrder = { ...feed, view: "order" as const };
    expect(feedMatches(byOrder, { ...want, view: "order" })).toBe(true);
    expect(feedMatches(byOrder, want)).toBe(false);
    expect(feedMatches(feed, { ...want, kind: "trade" })).toBe(false);
    expect(feedMatches(feed, { ...want, minUsd: 2000 })).toBe(false);
    expect(feedMatches(feed, { ...want, cat: null })).toBe(false);
    expect(feedMatches(feed, { ...want, windowSec: 24 * 3600 })).toBe(false);
    // 「只看自选」要的是多给的那一批:手上还是平时那 60 条,就不能拿来挑。
    expect(feedMatches(feed, { ...want, limit: FEED_WIDE_LIMIT })).toBe(false);
  });

  it("「只看自选」:只留自选市场上的;说不出是哪个市场的不算", () => {
    const items = [
      item({ key: "a", conditionId: "0xAAA" }),
      item({ key: "b", conditionId: "0xbbb" }),
      item({ key: "c", conditionId: null, eventSlug: "combo-event" }),
      item({ key: "d", conditionId: "0xccc" }),
    ];
    // 自选里存的是小写的市场 id;动作流里的大小写不一定。
    expect(
      watchedFeedItems(items, new Set(["0xaaa", "0xccc"])).map((i) => i.key),
    ).toEqual(["a", "d"]);
    expect(watchedFeedItems(items, new Set())).toEqual([]);
  });
});

describe("sameLocalDay", () => {
  // 2026-11-10 23:30 UTC 和 2026-11-11 00:30 UTC
  const a = Date.UTC(2026, 10, 10, 23, 30) / 1000;
  const b = Date.UTC(2026, 10, 11, 0, 30) / 1000;
  it("按访客的时区算是不是同一天", () => {
    expect(sameLocalDay(a, b, 0)).toBe(false); // UTC:跨了一天
    expect(sameLocalDay(a, b, -480)).toBe(true); // UTC+8:都是 11 日早上
    expect(sameLocalDay(a, b, 300)).toBe(true); // UTC−5:都是 10 日傍晚
    expect(sameLocalDay(a, a + 86_400, -480)).toBe(false);
  });
});
