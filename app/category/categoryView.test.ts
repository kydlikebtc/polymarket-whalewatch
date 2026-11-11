import { describe, expect, it } from "vitest";
import type { CategorySettled, CategoryStat } from "../../lib/categoryBoard";
import {
  DEFAULT_SITE_FILTER,
  FILTER_CAT_OTHER,
  type SiteFilter,
} from "../../lib/siteFilterRules";
import { scopedHref } from "../home/overviewView";
import {
  CATEGORY_PAGE_DIMS,
  categoryScope,
  changeOf,
  hasSubs,
  overviewQuery,
  pageFilter,
  settledCost,
  settledCoverage,
  shareOf,
  SUBS_IN_ROW,
  subRows,
  switchItems,
  topSubs,
} from "./categoryView";

const stat = (over: Partial<CategoryStat> = {}): CategoryStat => ({
  key: "Sports",
  slug: "sports",
  markets: 10,
  events: 4,
  shown: 8,
  vol24: 1_000,
  vol24Ref: 800,
  oi: 5_000,
  oiRef: 4_000,
  breadth: { up: 3, down: 2, flat: 1 },
  whale: { usd: 20_000, fills: 5 },
  smart: { usd: 9_000, wallets: 3, markets: 2 },
  subs: [],
  top: null,
  ...over,
});

const settled = (over: Partial<CategorySettled> = {}): CategorySettled => ({
  conditionId: "0x01",
  title: "Will it?",
  eventSlug: null,
  eventTitle: null,
  closedAt: 1_000,
  winner: "Yes",
  vol: 200_000,
  holders: 12,
  capped: false,
  cost: 3_000,
  costComplete: true,
  ...over,
});

const filter = (over: Partial<SiteFilter> = {}): SiteFilter => ({
  ...DEFAULT_SITE_FILTER,
  ...over,
});

describe("changeOf / shareOf", () => {
  it("任何一边没有读数、参照或合计不是正数:null", () => {
    expect(changeOf(120, 100)).toBeCloseTo(0.2);
    expect(changeOf(80, 100)).toBeCloseTo(-0.2);
    expect(changeOf(null, 100)).toBeNull();
    expect(changeOf(100, null)).toBeNull();
    expect(changeOf(100, 0)).toBeNull();
    expect(shareOf(25, 100)).toBeCloseTo(0.25);
    expect(shareOf(null, 100)).toBeNull();
    expect(shareOf(25, 0)).toBeNull();
    expect(shareOf(25, null)).toBeNull();
  });
});

describe("品类页的筛选和链接", () => {
  it("这一页只读时间窗和最小金额", () => {
    expect([...CATEGORY_PAGE_DIMS]).toEqual(["win", "min"]);
  });

  it("链接带这个品类,加上不是默认值的时间窗和最小金额;「只看自选」从不带", () => {
    const def = categoryScope("Sports", filter({ cat: "Crypto", watch: true }));
    expect(scopedHref("/markets", def)).toBe("/markets?cat=Sports");
    const set = categoryScope("Pop Culture", filter({ win: "4h", min: 10_000 }));
    expect(scopedHref("/calendar", set)).toBe(
      "/calendar?cat=Pop+Culture&win=4h&min=10000",
    );
    expect(scopedHref("/markets", set, [["sort", "surge"]])).toBe(
      "/markets?cat=Pop+Culture&win=4h&min=10000&sort=surge",
    );
    expect(scopedHref("/markets", null)).toBe("/markets");
    expect(scopedHref("/markets", null, [["sort", "surge"]])).toBe(
      "/markets?sort=surge",
    );
  });

  it("首页接口的参数和链接是同一组;上游没给品类的那一组叫 other", () => {
    expect(overviewQuery("Sports", filter())).toBe("?cat=Sports");
    expect(overviewQuery(FILTER_CAT_OTHER, filter({ win: "1h" }))).toBe(
      "?cat=other&win=1h",
    );
  });

  it("手上那一份对不对得上,看的是这个品类、关掉自选的那组筛选", () => {
    expect(pageFilter("Sports", filter({ cat: null, watch: true, win: "7d" }))).toEqual({
      cat: "Sports",
      win: "7d",
      min: 2_000,
      watch: false,
    });
  });
});

describe("二级品类", () => {
  const subs = [
    { name: "NBA", markets: 4, vol24: 600, vol24Ref: 300 },
    { name: "", markets: 3, vol24: 250, vol24Ref: null },
    { name: "NFL", markets: 2, vol24: 100, vol24Ref: 100 },
    { name: "EPL", markets: 1, vol24: 50, vol24Ref: 0 },
  ];

  it("每一行:占这个品类的比例、和 24 小时前比", () => {
    const rows = subRows(stat({ subs }));
    expect(rows.map((r) => r.name)).toEqual(["NBA", "", "NFL", "EPL"]);
    expect(rows[0].share).toBeCloseTo(0.6);
    expect(rows[0].change).toBeCloseTo(1);
    expect(rows[1].change).toBeNull();
    expect(rows[2].change).toBe(0);
    expect(rows[3].change).toBeNull();
    expect(subRows(stat({ subs, vol24: null }))[0].share).toBeNull();
  });

  it("至少分成两组才摆一块;没给二级的那一组也算一组", () => {
    expect(hasSubs(stat({ subs: [] }))).toBe(false);
    expect(hasSubs(stat({ subs: subs.slice(0, 1) }))).toBe(false);
    expect(hasSubs(stat({ subs: subs.slice(0, 2) }))).toBe(true);
  });

  it("品类表一行底下只列有名字的,成交最大的几个", () => {
    expect(SUBS_IN_ROW).toBe(3);
    expect(topSubs(stat({ subs }))).toEqual(["NBA", "NFL", "EPL"]);
    expect(topSubs(stat({ subs }), 1)).toEqual(["NBA"]);
    expect(topSubs(stat({ subs: [subs[1]] }))).toEqual([]);
  });
});

describe("switchItems", () => {
  const rows = [
    { key: "Sports", slug: "sports" },
    { key: "Crypto", slug: "crypto" },
  ];

  it("标出现在这一个;不在表里的放在最后", () => {
    expect(switchItems(rows, rows[1])).toEqual([
      { key: "Sports", slug: "sports", current: false },
      { key: "Crypto", slug: "crypto", current: true },
    ]);
    expect(switchItems(rows, { key: "Weather", slug: "weather" })).toEqual([
      { key: "Sports", slug: "sports", current: false },
      { key: "Crypto", slug: "crypto", current: false },
      { key: "Weather", slug: "weather", current: true },
    ]);
    expect(switchItems(rows, null).every((r) => !r.current)).toBe(true);
    expect(switchItems([], null)).toEqual([]);
  });
});

describe("近期结算", () => {
  it("成本那一格:整边都查到了是准数,名单满了或有人查不到是下限,没读到是不明", () => {
    expect(settledCost(settled())).toEqual({ kind: "exact", usd: 3_000 });
    expect(settledCost(settled({ capped: true, costComplete: false }))).toEqual({
      kind: "atLeast",
      usd: 3_000,
    });
    expect(settledCost(settled({ costComplete: false }))).toEqual({
      kind: "atLeast",
      usd: 3_000,
    });
    expect(settledCost(settled({ cost: null }))).toEqual({ kind: "none" });
    expect(settledCost(settled({ holders: null, cost: null }))).toEqual({
      kind: "none",
    });
  });

  it("记录晚于窗口开头才说「从哪天开始」;缺的那几段截到窗口里", () => {
    expect(settledCoverage(null, [], 1_000)).toEqual({
      startsLate: null,
      gaps: [],
    });
    expect(settledCoverage(500, [], 1_000).startsLate).toBeNull();
    expect(settledCoverage(1_000, [], 1_000).startsLate).toBeNull();
    expect(settledCoverage(1_500, [], 1_000).startsLate).toBe(1_500);
    expect(
      settledCoverage(
        500,
        [
          { from: 100, to: 900 },
          { from: 800, to: 1_200 },
          { from: 2_000, to: 2_600 },
        ],
        1_000,
      ).gaps,
    ).toEqual([
      { from: 1_000, to: 1_200 },
      { from: 2_000, to: 2_600 },
    ]);
  });
});
