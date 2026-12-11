import { describe, expect, it } from "vitest";
import {
  DAY_SEC,
  type RewardRow,
  type SumRow,
  type TailRow,
} from "../../lib/yieldRules";
import {
  bestSide,
  fastestPayback,
  inRewardScope,
  paybackText,
  rewardSpread,
  DEFAULT_YIELD_QUERY,
  edgeCents,
  feeCents,
  inSumScope,
  inTailScope,
  inTailSpan,
  parseYieldQuery,
  pctText,
  yieldCategoryOptions,
  yieldKpis,
  yieldQueryEntries,
} from "./yieldView";

const tail = (over: Partial<TailRow> = {}): TailRow => ({
  side: 0,
  lead: 0.95,
  entry: 0.96,
  fee: 0,
  ret: 0.04 / 0.96,
  secs: 10 * DAY_SEC,
  apr: 1.52,
  conditionId: "0x1",
  title: "Market",
  eventSlug: "event",
  eventTitle: "Event",
  category: "Politics",
  subcategory: null,
  outcome: "Yes",
  endTs: 1_800_000_000,
  negRisk: false,
  vol24: 1000,
  liq: 5000,
  settle: null,
  book: null,
  holdingRewards: null,
  reward: null,
  ...over,
});

const sum = (over: Partial<SumRow> = {}): SumRow => ({
  eventSlug: "e",
  grp: "0xg",
  title: "Event",
  category: "Politics",
  subcategory: null,
  markets: 3,
  quoted: 3,
  inactive: 0,
  augmented: false,
  mid: 1,
  ask: 1.01,
  bid: 0.99,
  feeAsk: 0,
  feeBid: 0,
  lead: { label: "A", price: 0.6 },
  vol24: 1000,
  oi: 5000,
  endTs: null,
  readAt: 1_800_000_000,
  ...over,
});

describe("写法", () => {
  it("比例:不到 10% 留一位小数,往上取整加千分位,一万倍以上封顶", () => {
    expect(pctText(0.0416)).toBe("4.2%");
    expect(pctText(1.52)).toBe("152%");
    expect(pctText(37.21)).toBe("3,721%");
    expect(pctText(250)).toBe("≥10,000%");
    expect(pctText(-0.012)).toBe("−1.2%");
    expect(pctText(0.0001)).toBe("0.0%");
    expect(pctText(null)).toBe("—");
  });
  it("一整套的偏离写美分,带正负号;手续费写到百分之一美分", () => {
    expect(edgeCents(0.015)).toBe("+1.5¢");
    expect(edgeCents(-0.0031)).toBe("−0.3¢");
    expect(edgeCents(0.0004)).toBe("0.0¢");
    expect(edgeCents(null)).toBe("—");
    expect(feeCents(0.00192)).toBe("0.19¢");
    expect(feeCents(0.0125)).toBe("1.3¢");
    expect(feeCents(0)).toBe("0.00¢");
    expect(feeCents(null)).toBe("—");
  });
});

describe("筛选", () => {
  it("离截止:默认 1 天以上;7 天以上;全部连已过截止的也列", () => {
    expect(inTailSpan(tail({ secs: DAY_SEC }), "1d")).toBe(true);
    expect(inTailSpan(tail({ secs: DAY_SEC - 1 }), "1d")).toBe(false);
    expect(inTailSpan(tail({ secs: 3 * DAY_SEC }), "7d")).toBe(false);
    expect(inTailSpan(tail({ secs: -60 }), "all")).toBe(true);
  });
  it("自选只管尾盘表;品类两张表都管,没有品类的算「其他」", () => {
    const watch = new Set(["0x1"]);
    expect(inTailScope(tail(), { cat: null, watch })).toBe(true);
    expect(
      inTailScope(tail({ conditionId: "0x2" }), { cat: null, watch }),
    ).toBe(false);
    expect(inTailScope(tail(), { cat: "Sports", watch: null })).toBe(false);
    expect(inSumScope(sum(), { cat: "Politics", watch })).toBe(true);
    expect(
      inSumScope(sum({ category: null }), { cat: "other", watch: null }),
    ).toBe(true);
  });
  it("品类下拉:这个范围里的尾盘市场加上负风险事件的加总,按个数从多到少", () => {
    expect(
      yieldCategoryOptions(
        [
          tail(),
          tail({ category: "Sports" }),
          tail({ category: "Sports", secs: 3600 }),
        ],
        [sum({ category: "Sports" }), sum({ category: null })],
        "1d",
      ),
    ).toEqual([
      { key: "Sports", markets: 2 },
      { key: "other", markets: 1 },
      { key: "Politics", markets: 1 },
    ]);
  });
});

describe("yieldKpis", () => {
  it("尾盘市场、在结算的、年化 10% 以上的;加总的组数、每个结果报价都齐的、扣费后还有偏离的和最大的", () => {
    const k = yieldKpis(
      [
        tail({ apr: 0.05 }),
        tail({ apr: 0.1 }),
        tail({
          apr: null,
          settle: { phase: "proposed", verdict: 0, source: "resolutions" },
        }),
      ],
      [
        sum({ title: "Cheap", ask: 0.97, feeAsk: 0.004 }),
        sum({ title: "Rich", bid: 1.01, feeBid: 0.002 }),
        sum({ ask: null, feeAsk: null, quoted: 2 }),
        sum({ ask: null, bid: null, feeAsk: null, feeBid: null, quoted: 0 }),
      ],
    );
    expect(k).toEqual({
      tail: 3,
      settling: 1,
      apr10: 1,
      sets: 4,
      complete: 2,
      edged: 2,
      bestEdge: expect.closeTo(0.026, 9),
      bestTitle: "Cheap",
    });
  });
});

describe("地址栏", () => {
  it("读:认得的才收,认不出来的回到默认", () => {
    expect(parseYieldQuery("")).toEqual(DEFAULT_YIELD_QUERY);
    expect(
      parseYieldQuery(
        "?end=7d&sort=ret&dir=asc&ssort=vol24&sdir=desc&rsort=payback&rdir=asc",
      ),
    ).toEqual({
      end: "7d",
      sort: { key: "ret", dir: "asc" },
      sumSort: { key: "vol24", dir: "desc" },
      rewardSort: { key: "payback", dir: "asc" },
    });
    expect(parseYieldQuery("?end=2d&sort=nope&ssort=apr&rsort=apr")).toEqual(
      DEFAULT_YIELD_QUERY,
    );
  });
  it("写:等于默认的不写,读回来是同一份", () => {
    expect(
      yieldQueryEntries({
        end: "1d",
        sort: { key: "apr", dir: "desc" },
        sumSort: { key: "best", dir: "desc" },
        rewardSort: { key: "vol24", dir: "desc" },
      }).filter(([, v]) => v != null),
    ).toEqual([]);
    const q = {
      end: "all" as const,
      sort: { key: "reward", dir: "asc" as const },
      sumSort: { key: "ask", dir: "asc" as const },
      rewardSort: { key: "spread", dir: "asc" as const },
    };
    const qs = new URLSearchParams(
      yieldQueryEntries(q).filter((e): e is [string, string] => e[1] != null),
    ).toString();
    expect(parseYieldQuery("?" + qs)).toEqual(q);
  });
});

describe("bestSide", () => {
  it("扣费后大的那一边;一边算不出就是另一边;都算不出是 null", () => {
    expect(bestSide(sum({ ask: 0.97, bid: 0.99 }))).toBe("buy");
    expect(bestSide(sum({ ask: 1.03, bid: 1.01 }))).toBe("sell");
    expect(bestSide(sum({ ask: null, feeAsk: null }))).toBe("sell");
    expect(bestSide(sum({ bid: 0.9, feeBid: null }))).toBe("buy");
    expect(
      bestSide(sum({ ask: null, bid: null, feeAsk: null, feeBid: null })),
    ).toBeNull();
  });
});

const reward = (over: Partial<RewardRow> = {}): RewardRow => ({
  conditionId: "0xr",
  title: "Election",
  eventSlug: "presidential-election-winner-2028",
  eventTitle: "Presidential Election Winner 2028",
  category: "Politics",
  subcategory: null,
  outcome0: "Yes",
  outcome1: "No",
  price: 0.3,
  bid: 0.29,
  ask: 0.31,
  sides: [null, null],
  endTs: 1_900_000_000,
  negRisk: true,
  vol24: 50_000,
  liq: 200_000,
  ...over,
});
const side = (payback: number | null) => ({
  mid: 0.5,
  buy: 0.51,
  sell: 0.49,
  fees: 0,
  apr: 0.049,
  payback,
});
const tt = (zh: string, p?: Record<string, string | number>) =>
  p ? zh.replace("{n}", String(p.n)) : zh;

describe("持仓奖励表", () => {
  it("回本天数的写法", () => {
    expect(paybackText(null, tt)).toBe("—");
    expect(paybackText(0.4, tt)).toBe("<1 天");
    expect(paybackText(77.4, tt)).toBe("77 天");
    expect(paybackText(1460, tt)).toBe("1,460 天");
    expect(paybackText(4000, tt)).toBe(">10 年");
  });
  it("最快抵掉的那一边;都算不出是 null", () => {
    expect(fastestPayback(reward({ sides: [side(300), side(80)] }))).toBe(80);
    expect(fastestPayback(reward({ sides: [null, side(120)] }))).toBe(120);
    expect(fastestPayback(reward({ sides: [side(null), null] }))).toBeNull();
  });
  it("价差缺一边是 null", () => {
    expect(rewardSpread(reward())).toBeCloseTo(0.02, 9);
    expect(rewardSpread(reward({ bid: null }))).toBeNull();
  });
  it("品类和自选都管", () => {
    const r = reward();
    expect(inRewardScope(r, { cat: null, watch: null })).toBe(true);
    expect(inRewardScope(r, { cat: "Sports", watch: null })).toBe(false);
    expect(inRewardScope(r, { cat: null, watch: new Set(["0xr"]) })).toBe(true);
    expect(inRewardScope(r, { cat: null, watch: new Set(["0x1"]) })).toBe(
      false,
    );
  });
  it("品类下拉也数奖励表的市场", () => {
    const opts = yieldCategoryOptions([], [], "1d", [
      reward(),
      reward({ conditionId: "0xs", category: "Crypto" }),
      reward({ conditionId: "0xt" }),
    ]);
    expect(opts[0]).toEqual({ key: "Politics", markets: 2 });
    expect(opts).toHaveLength(2);
  });
});
