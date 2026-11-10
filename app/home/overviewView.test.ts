import { describe, expect, it } from "vitest";
import type { BoardRow } from "../../lib/marketsBoard";
import { FEED_KINDS } from "../../lib/overviewRules";
import type { FeedItem } from "../../lib/whaleFeed";
import {
  categoryHref,
  categoryRows,
  FEED_SOURCE,
  feedAction,
  feedHref,
  feedTone,
  HEAT_CAP,
  HEAT_MAX_PCT,
  HEAT_MIN_PCT,
  heatCells,
  heatTone,
  sameLocalDay,
  shortWallet,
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
    vol24: 1000,
    ch24h: 0.02,
    price: 0.4,
    ...over,
  }) as BoardRow;

describe("categoryRows", () => {
  it("占比按全部品类的 24h 成交算;变化和 24 小时前那个整点比", () => {
    expect(
      categoryRows([
        { category: "Politics", markets: 3, vol24: 600, oi: 90, vol24Ref: 400 },
        { category: "Sports", markets: 2, vol24: 300, oi: null, vol24Ref: 400 },
        { category: "", markets: 1, vol24: 100, oi: null, vol24Ref: null },
      ]),
    ).toEqual([
      {
        key: "Politics",
        markets: 3,
        vol24: 600,
        oi: 90,
        share: 0.6,
        change: 0.5,
      },
      {
        key: "Sports",
        markets: 2,
        vol24: 300,
        oi: null,
        share: 0.3,
        change: -0.25,
      },
      { key: "", markets: 1, vol24: 100, oi: null, share: 0.1, change: null },
    ]);
  });

  it("没有成交读数就没有占比和变化;参照是 0 不除", () => {
    expect(
      categoryRows([
        { category: "A", markets: 1, vol24: null, oi: null, vol24Ref: 50 },
        { category: "B", markets: 1, vol24: 0, oi: null, vol24Ref: 0 },
      ]),
    ).toEqual([
      {
        key: "A",
        markets: 1,
        vol24: null,
        oi: null,
        share: null,
        change: null,
      },
      { key: "B", markets: 1, vol24: 0, oi: null, share: null, change: null },
    ]);
    expect(categoryRows([])).toEqual([]);
  });

  it("点品类去总表对应的筛选;没有品类的那一行是总表的「其他」", () => {
    expect(categoryHref("Pop Culture")).toBe("/markets?cat=Pop%20Culture");
    expect(categoryHref("")).toBe("/markets?cat=other");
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
    );
    expect(cells).toEqual([
      { conditionId: "0x1", title: "Title?", vol24: 500, ch: 0.02, price: 0.4 },
      { conditionId: "0x4", title: "slug", vol24: 80, ch: null, price: 0.4 },
    ]);
  });

  it("颜色:±0.5¢ 以内持平,变得越多越深,到 HEAT_CAP 封顶", () => {
    expect(heatTone(null)).toEqual({ tone: "none", pct: 0 });
    expect(heatTone(Number.NaN)).toEqual({ tone: "none", pct: 0 });
    expect(heatTone(0.005)).toEqual({ tone: "flat", pct: 0 });
    expect(heatTone(-0.005)).toEqual({ tone: "flat", pct: 0 });
    const small = heatTone(0.006);
    expect(small.tone).toBe("up");
    expect(small.pct).toBeGreaterThanOrEqual(HEAT_MIN_PCT);
    // 深浅按平方根走:四分之一个封顶值已经到了一半深。
    expect(heatTone(-HEAT_CAP / 4)).toEqual({
      tone: "down",
      pct: Math.round((HEAT_MIN_PCT + HEAT_MAX_PCT) / 2),
    });
    // 越多越深,一路不回头。
    const steps = [0.006, 0.01, 0.02, 0.04, 0.07, HEAT_CAP].map(
      (ch) => heatTone(ch).pct,
    );
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
    expect(new Set(steps).size).toBe(steps.length);
    expect(heatTone(HEAT_CAP)).toEqual({ tone: "up", pct: HEAT_MAX_PCT });
    expect(heatTone(-0.9)).toEqual({ tone: "down", pct: HEAT_MAX_PCT });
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
